import { generateProceduralPuzzle } from './fallbackPuzzle.js';
import { createHMACSeal } from './crypto.js';
import { validateDigit } from '../../shared/src/validation.js';

const ROOM_TTL_MS = 60 * 60 * 1000; // 1 hour max lifetime

class SSEMultiplayerManager {
  constructor() {
    this.rooms = new Map();
    this.onFinishHandlers = new Set();
  }

  onMatchFinish(handler) {
    if (typeof handler === 'function') this.onFinishHandlers.add(handler);
    return () => this.onFinishHandlers.delete(handler);
  }

  emitMatchFinish(room) {
    for (const handler of this.onFinishHandlers) {
      try {
        handler(room);
      } catch (err) {
        console.error('[SSEManager] Match finish handler error:', err);
      }
    }
  }

  cleanupStaleRooms() {
    const now = Date.now();
    for (const [code, room] of this.rooms.entries()) {
      const age = now - room.createdAt;
      if (age > ROOM_TTL_MS || (room.status === 'finished' && room.subscribers.size === 0 && age > 10 * 60 * 1000)) {
        if (room.timerId) clearTimeout(room.timerId);
        if (room.countdownId) clearInterval(room.countdownId);
        this.rooms.delete(code);
      }
    }
  }

  generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
  }

  createRoom({ hostUser, duration = 180 }) {
    this.cleanupStaleRooms();
    let code = this.generateRoomCode();
    while (this.rooms.has(code)) {
      code = this.generateRoomCode();
    }

    const allowedDurations = [180, 300, 420];
    const safeDuration = allowedDurations.includes(Number(duration)) ? Number(duration) : 180;

    const room = {
      code,
      duration: safeDuration,
      status: 'waiting', // waiting | countdown | active | finished
      createdAt: Date.now(),
      startedAt: null,
      endsAt: null,
      host: {
        id: hostUser.id,
        username: hostUser.username,
        avatar: hostUser.avatar || '🧽',
        score: 0,
        solved: 0,
        wrong: 0,
        streak: 0,
        ready: false,
        wrongDigits: [],
        currentPuzzle: null,
      },
      guest: null,
      winner: null,
      forfeitedBy: null,
      persisted: false,
      subscribers: new Map(), // userId -> res
      timerId: null,
      countdownId: null,
    };

    this.assignNewPuzzle(room, 'host');
    this.rooms.set(code, room);
    return room;
  }

  assignNewPuzzle(room, playerRole) {
    const player = room[playerRole];
    if (!player) return;
    const puzzle = generateProceduralPuzzle();
    const puzzleId = `puz_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    const seal = createHMACSeal(puzzleId, puzzle.solution);

    player.wrongDigits = [];
    player.currentPuzzle = {
      puzzleId,
      image: puzzle.image,
      solution: puzzle.solution,
      sealToken: seal,
      assignedAt: Date.now(),
    };
  }

  getPublicPlayer(p) {
    if (!p) return null;
    return {
      id: p.id,
      username: p.username,
      avatar: p.avatar,
      score: p.score,
      solved: p.solved,
      wrong: p.wrong,
      streak: p.streak,
      ready: p.ready,
      wrongDigits: p.wrongDigits || [],
      hasPuzzle: Boolean(p.currentPuzzle),
      puzzleImage: p.currentPuzzle?.image || null,
      puzzleId: p.currentPuzzle?.puzzleId || null,
      sealToken: p.currentPuzzle?.sealToken || null,
    };
  }

  getPublicRoom(room) {
    if (!room) return null;
    return {
      code: room.code,
      duration: room.duration,
      status: room.status,
      startedAt: room.startedAt,
      endsAt: room.endsAt,
      winner: room.winner,
      forfeitedBy: room.forfeitedBy,
      host: this.getPublicPlayer(room.host),
      guest: this.getPublicPlayer(room.guest),
    };
  }

  joinRoom(code, guestUser) {
    const room = this.rooms.get(String(code || '').trim().toUpperCase());
    if (!room) throw new Error('Duel arena not found. Check the room code!');
    if (room.host.id === guestUser.id) {
      return room;
    }
    if (room.guest && room.guest.id === guestUser.id) {
      return room;
    }
    if (room.status !== 'waiting') throw new Error('Match is already in progress or completed.');
    if (room.guest) {
      throw new Error('This room already has 2 duelists.');
    }

    room.guest = {
      id: guestUser.id,
      username: guestUser.username,
      avatar: guestUser.avatar || '⭐',
      score: 0,
      solved: 0,
      wrong: 0,
      streak: 0,
      ready: false,
      wrongDigits: [],
      currentPuzzle: null,
    };
    this.assignNewPuzzle(room, 'guest');

    this.broadcast(room, 'player_joined', { room: this.getPublicRoom(room) });
    return room;
  }

  subscribe(code, userId, res) {
    const room = this.rooms.get(String(code || '').trim().toUpperCase());
    if (!room) {
      res.status(404).end();
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    room.subscribers.set(userId, res);

    // Initial state push + periodic keepalive heartbeat
    res.write(`event: room_state\ndata: ${JSON.stringify(this.getPublicRoom(room))}\n\n`);
    const heartbeat = setInterval(() => {
      if (room.subscribers.get(userId) !== res) {
        clearInterval(heartbeat);
        return;
      }
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
      }
    }, 25000);

    res.on('close', () => {
      clearInterval(heartbeat);
      if (room.subscribers.get(userId) !== res) return;
      room.subscribers.delete(userId);
      // Auto-win forfeit detection only if match is active/countdown and this was the active stream
      if (room.status === 'active' || room.status === 'countdown') {
        const isHost = room.host.id === userId;
        const isGuest = room.guest && room.guest.id === userId;
        if (isHost || isGuest) {
          this.handleForfeit(room, userId, 'disconnected');
        }
      }
    });
  }

  broadcast(room, eventName, payload) {
    const data = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const [userId, res] of room.subscribers.entries()) {
      try {
        res.write(data);
      } catch {
        room.subscribers.delete(userId);
      }
    }
  }

  setReady(code, userId, readyState) {
    const room = this.rooms.get(String(code || '').trim().toUpperCase());
    if (!room) throw new Error('Room not found');
    if (room.status !== 'waiting') throw new Error('Cannot change ready state after match starts.');

    if (room.host.id === userId) room.host.ready = Boolean(readyState);
    else if (room.guest && room.guest.id === userId) room.guest.ready = Boolean(readyState);
    else throw new Error('Not a participant in this room.');

    this.broadcast(room, 'room_state', this.getPublicRoom(room));

    if (room.host.ready && room.guest && room.guest.ready && room.status === 'waiting') {
      this.startCountdown(room);
    }
  }

  startCountdown(room) {
    if (room.status !== 'waiting') return;
    room.status = 'countdown';
    let count = 3;
    this.broadcast(room, 'countdown_start', { count });

    room.countdownId = setInterval(() => {
      if (room.status !== 'countdown') {
        clearInterval(room.countdownId);
        room.countdownId = null;
        return;
      }
      count -= 1;
      if (count > 0) {
        this.broadcast(room, 'countdown_tick', { count });
      } else {
        clearInterval(room.countdownId);
        room.countdownId = null;
        this.startMatch(room);
      }
    }, 1000);
  }

  startMatch(room) {
    if (room.status === 'finished') return;
    room.status = 'active';
    room.startedAt = Date.now();
    room.endsAt = Date.now() + room.duration * 1000;

    this.broadcast(room, 'match_start', { room: this.getPublicRoom(room) });

    room.timerId = setTimeout(() => {
      this.finishMatch(room);
    }, room.duration * 1000);
  }

  submitAnswer(code, userId, digit) {
    const room = this.rooms.get(String(code || '').trim().toUpperCase());
    if (!room) throw new Error('Room not found');
    if (room.status !== 'active') throw new Error('Match is not active');
    if (!validateDigit(digit)) throw new Error('Pick a valid digit from 0 to 9.');

    const role = room.host.id === userId ? 'host' : room.guest?.id === userId ? 'guest' : null;
    if (!role) throw new Error('Not a participant in this duel');

    const player = room[role];
    const current = player.currentPuzzle;
    if (!current) throw new Error('No puzzle assigned');

    const numericDigit = Number(digit);
    const isCorrect = numericDigit === Number(current.solution);
    if (isCorrect) {
      player.streak += 1;
      player.solved += 1;
      const streakBonus = Math.min(player.streak, 5) * 15;
      const pts = 100 + streakBonus;
      player.score += pts;

      this.assignNewPuzzle(room, role);

      this.broadcast(room, 'player_scored', {
        role,
        userId,
        points: pts,
        totalScore: player.score,
        streak: player.streak,
        solved: player.solved,
        newPuzzle: {
          puzzleId: player.currentPuzzle.puzzleId,
          image: player.currentPuzzle.image,
          sealToken: player.currentPuzzle.sealToken,
        },
      });

      return { correct: true, points: pts, score: player.score, streak: player.streak };
    }

    player.streak = 0;
    player.wrong += 1;
    if (!player.wrongDigits.includes(numericDigit)) {
      player.wrongDigits.push(numericDigit);
    }

    this.broadcast(room, 'player_missed', {
      role,
      userId,
      digit: numericDigit,
      wrong: player.wrong,
      wrongDigits: player.wrongDigits,
    });
    return { correct: false, streak: 0, wrongDigits: player.wrongDigits };
  }

  handleForfeit(room, userId, reason = 'forfeit') {
    if (room.status === 'finished') return;
    if (room.timerId) { clearTimeout(room.timerId); room.timerId = null; }
    if (room.countdownId) { clearInterval(room.countdownId); room.countdownId = null; }

    room.status = 'finished';
    room.forfeitedBy = userId;

    if (room.host.id === userId) {
      room.winner = room.guest ? room.guest.username : 'Nobody';
    } else {
      room.winner = room.host.username;
    }

    this.emitMatchFinish(room);
    this.broadcast(room, 'match_forfeit', {
      winner: room.winner,
      forfeitedBy: userId,
      reason,
      room: this.getPublicRoom(room),
    });
  }

  finishMatch(room) {
    if (room.status === 'finished') return;
    if (room.timerId) { clearTimeout(room.timerId); room.timerId = null; }
    if (room.countdownId) { clearInterval(room.countdownId); room.countdownId = null; }

    room.status = 'finished';
    const hostScore = room.host.score;
    const guestScore = room.guest?.score || 0;

    if (hostScore > guestScore) {
      room.winner = room.host.username;
    } else if (guestScore > hostScore) {
      room.winner = room.guest.username;
    } else {
      room.winner = 'Tie Game!';
    }

    this.emitMatchFinish(room);
    this.broadcast(room, 'match_finished', {
      winner: room.winner,
      hostScore,
      guestScore,
      room: this.getPublicRoom(room),
    });
  }
}

export const sseManager = new SSEMultiplayerManager();
