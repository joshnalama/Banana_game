import { useState, useEffect, useRef, useCallback } from 'react';
import { motion } from 'framer-motion';
import { api } from '../services/api.js';
import { eventBus } from '../services/eventBus.js';
import Numpad from './Numpad.jsx';
import MatchIntro from './MatchIntro.jsx';
import FloatingPoints from './FloatingPoints.jsx';

export default function MultiplayerArena({ user, onExit, initialRoomCode = '', onRefreshUser }) {
  const [room, setRoom] = useState(null);
  const [roomCodeInput, setRoomCodeInput] = useState(initialRoomCode);
  const [selectedDuration, setSelectedDuration] = useState(180); // 3, 5, or 7 mins (180, 300, 420)
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [countdownNum, setCountdownNum] = useState(null);
  const [timeLeft, setTimeLeft] = useState(0);
  const [copiedType, setCopiedType] = useState(''); // 'code' | 'link' | ''
  const [wrongDigits, setWrongDigits] = useState([]);
  const [shake, setShake] = useState(false);
  const [floatingTrigger, setFloatingTrigger] = useState(0);
  const [lastGain, setLastGain] = useState(0);
  const [lastCombo, setLastCombo] = useState(1);
  const sseRef = useRef(null);

  useEffect(() => {
    if (initialRoomCode && !room) {
      setRoomCodeInput(initialRoomCode.toUpperCase());
    }
  }, [initialRoomCode, room]);

  // Auto-connect SSE stream when room is active
  useEffect(() => {
    if (!room?.code) return;

    const sseUrl = `/api/rooms/${room.code}/stream`;
    const sse = new EventSource(sseUrl, { withCredentials: true });
    sseRef.current = sse;

    sse.onerror = (e) => {
      console.warn('SSE stream notice:', e);
    };

    sse.addEventListener('room_state', (e) => {
      const data = JSON.parse(e.data);
      setRoom(data);
      const isHost = data.host.id === user?.id;
      const mine = isHost ? data.host : data.guest;
      if (mine?.wrongDigits) setWrongDigits(mine.wrongDigits);
    });

    sse.addEventListener('player_joined', (e) => {
      const data = JSON.parse(e.data);
      setRoom(data.room);
      eventBus.emit('audio:play', { sound: 'fanfare' });
    });

    sse.addEventListener('countdown_start', (e) => {
      const data = JSON.parse(e.data);
      setCountdownNum(data.count ?? 3);
    });

    sse.addEventListener('countdown_tick', (e) => {
      const data = JSON.parse(e.data);
      setCountdownNum(data.count);
    });

    sse.addEventListener('match_start', (e) => {
      const data = JSON.parse(e.data);
      setRoom(data.room);
      setCountdownNum(null);
      setWrongDigits([]);
      eventBus.emit('audio:play', { sound: 'countdown_go' });
    });

    sse.addEventListener('player_scored', (e) => {
      const data = JSON.parse(e.data);
      setRoom((prev) => {
        if (!prev) return prev;
        const updated = { ...prev };
        if (updated[data.role]) {
          updated[data.role] = {
            ...updated[data.role],
            score: data.totalScore,
            streak: data.streak,
            solved: data.solved,
            wrongDigits: [],
            ...(data.newPuzzle ? {
              puzzleImage: data.newPuzzle.image,
              puzzleId: data.newPuzzle.puzzleId,
            } : {}),
          };
        }
        return updated;
      });

      if (data.userId === user?.id) {
        setWrongDigits([]);
        setLastGain(data.points || 100);
        setLastCombo(data.streak || 1);
        setFloatingTrigger((c) => c + 1);
        eventBus.emit('audio:play', { sound: 'correct', param: data.streak });
      } else {
        eventBus.emit('audio:play', { sound: 'bubble' });
      }
    });

    sse.addEventListener('player_missed', (e) => {
      const data = JSON.parse(e.data);
      setRoom((prev) => {
        if (!prev || !prev[data.role]) return prev;
        return {
          ...prev,
          [data.role]: {
            ...prev[data.role],
            streak: 0,
            wrong: data.wrong,
          },
        };
      });
      if (data.userId === user?.id) {
        setWrongDigits(data.wrongDigits || ((prev) => [...prev, data.digit]));
        setShake(true);
        setTimeout(() => setShake(false), 500);
        eventBus.emit('audio:play', { sound: 'wrong' });
      }
    });

    sse.addEventListener('match_forfeit', (e) => {
      const data = JSON.parse(e.data);
      setRoom(data.room);
      setCountdownNum(null);
      eventBus.emit('audio:play', { sound: 'fanfare' });
      onRefreshUser?.();
    });

    sse.addEventListener('match_finished', (e) => {
      const data = JSON.parse(e.data);
      setRoom(data.room);
      setCountdownNum(null);
      eventBus.emit('audio:play', { sound: 'fanfare' });
      onRefreshUser?.();
    });

    return () => {
      sse.close();
    };
  }, [room?.code, user?.id, onRefreshUser]);

  // Match timer loop
  useEffect(() => {
    if (room?.status !== 'active' || !room.endsAt) return;
    const updateClock = () => {
      const remain = Math.max(0, Math.round((room.endsAt - Date.now()) / 1000));
      setTimeLeft(remain);
      return remain;
    };
    updateClock();
    const interval = setInterval(() => {
      if (updateClock() <= 0) clearInterval(interval);
    }, 1000);
    return () => clearInterval(interval);
  }, [room?.status, room?.endsAt]);

  // Create duel room
  const handleCreateRoom = async () => {
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await api('/api/rooms/create', {
        method: 'POST',
        body: { duration: selectedDuration },
      });
      setRoom(res.room);
      eventBus.emit('audio:play', { sound: 'bubble' });
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  // Join duel room
  const handleJoinRoom = async (codeToJoin) => {
    const code = (codeToJoin || roomCodeInput).trim().toUpperCase();
    if (!code) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const res = await api(`/api/rooms/${code}/join`, { method: 'POST' });
      setRoom(res.room);
      eventBus.emit('audio:play', { sound: 'bubble' });
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setBusy(false);
    }
  };

  // Toggle ready status
  const handleToggleReady = async () => {
    if (!room) return;
    const isHost = room.host.id === user.id;
    const currentReady = isHost ? room.host.ready : room.guest?.ready;
    try {
      await api(`/api/rooms/${room.code}/ready`, {
        method: 'POST',
        body: { ready: !currentReady },
      });
      eventBus.emit('audio:play', { sound: 'click' });
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  // Submit Answer in duel
  const handleNumpadSubmit = useCallback(async (digit) => {
    if (!room || room.status !== 'active') return;
    try {
      await api(`/api/rooms/${room.code}/answer`, {
        method: 'POST',
        body: { digit },
      });
    } catch (err) {
      setErrorMsg(err.message);
    }
  }, [room]);

  // Forfeit duel
  const handleForfeit = async () => {
    if (!room) return;
    try {
      await api(`/api/rooms/${room.code}/forfeit`, { method: 'POST' });
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleLeaveArena = async () => {
    if (room && (room.status === 'active' || room.status === 'countdown')) {
      await api(`/api/rooms/${room.code}/forfeit`, { method: 'POST' }).catch(() => {});
    }
    sseRef.current?.close();
    setRoom(null);
    onExit();
  };

  const copyShare = (type) => {
    if (!room?.code) return;
    const text = type === 'link'
      ? `${window.location.origin}/?room=${room.code}`
      : room.code;
    navigator.clipboard?.writeText(text);
    setCopiedType(type);
    setTimeout(() => setCopiedType(''), 2000);
    eventBus.emit('audio:play', { sound: 'bubble' });
  };

  // Lobby view if not in a room
  if (!room) {
    return (
      <div className="multiplayer-lobby-container">
        <div className="lobby-header">
          <button className="hud-exit-btn" onClick={onExit}>
            ← Back to Menu
          </button>
          <h2>⚓ 1v1 BIKINI BOTTOM MULTIPLAYER DUEL</h2>
          <p>Challenge another fry cook in real-time split-screen duel via Server-Sent Events (SSE)!</p>
        </div>

        {errorMsg && <div className="arena-error-box">{errorMsg}</div>}

        <div className="lobby-cards-grid">
          {/* Create Room Card */}
          <div className="lobby-action-card">
            <span className="lobby-card-icon">🍍</span>
            <h3>Host a Duel Arena</h3>
            <p>Create a private arena and share the room code or URL with your opponent.</p>

            <div className="duration-selector">
              <span>Match Duration:</span>
              <div className="duration-buttons">
                {[
                  { sec: 180, label: '3 Mins' },
                  { sec: 300, label: '5 Mins' },
                  { sec: 420, label: '7 Mins' },
                ].map((d) => (
                  <button
                    key={d.sec}
                    className={`duration-btn ${selectedDuration === d.sec ? 'active' : ''}`}
                    onClick={() => setSelectedDuration(d.sec)}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              className="action-btn-primary"
              disabled={busy}
              onClick={handleCreateRoom}
            >
              {busy ? 'Preparing Arena…' : 'Create Arena Room 🚀'}
            </button>
          </div>

          {/* Join Room Card */}
          <div className="lobby-action-card">
            <span className="lobby-card-icon">🪼</span>
            <h3>Join Existing Arena</h3>
            <p>Enter the 6-character room code from your fellow duelist.</p>

            <div className="join-code-input-row">
              <input
                type="text"
                placeholder="CODE (e.g. KRABBY)"
                maxLength={6}
                value={roomCodeInput}
                onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                className="room-code-input"
              />
              <button
                className="action-btn-primary"
                disabled={busy || !roomCodeInput.trim()}
                onClick={() => handleJoinRoom()}
              >
                Join Duel
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isHost = room.host.id === user.id;
  const myData = isHost ? room.host : room.guest;
  const opponentData = isHost ? room.guest : room.host;

  const myScore = myData?.score || 0;
  const oppScore = opponentData?.score || 0;
  const maxRaceScore = Math.max(500, myScore, oppScore);
  const formatClock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  return (
    <div className="multiplayer-arena-container">
      {countdownNum !== null && (
        <MatchIntro
          externalCount={countdownNum}
          allowSkip={false}
          title="DUEL BEGINS!"
        />
      )}

      {/* Room Header Banner */}
      <div className="duel-header-bar">
        <div className="duel-room-badge">
          <span>ARENA: </span>
          <b className="room-code-text" onClick={() => copyShare('code')} title="Click to copy code">
            {room.code}
          </b>
          <button className="copy-code-btn" onClick={() => copyShare('code')}>
            {copiedType === 'code' ? '✓ Code' : '📋 Code'}
          </button>
          <button className="copy-code-btn" onClick={() => copyShare('link')}>
            {copiedType === 'link' ? '✓ Link' : '🔗 Invite URL'}
          </button>
        </div>

        <div className="duel-status-pill">
          {room.status === 'waiting' && '⏳ WAITING FOR DUELIST'}
          {room.status === 'countdown' && '🚨 GET READY!'}
          {room.status === 'active' && `⚔️ LIVE DUEL · ${formatClock(timeLeft)}`}
          {room.status === 'finished' && '🏆 MATCH CONCLUDED'}
        </div>

        <button className="hud-exit-btn" onClick={handleLeaveArena}>
          Leave Arena
        </button>
      </div>

      {/* Live Krabby Patty Duel Race Track */}
      {(room.status === 'active' || room.status === 'finished') && (
        <div className="duel-race-track-card">
          <div className="race-lane">
            <span className="race-label">{myData?.avatar} {myData?.username}</span>
            <div className="race-bar-track">
              <div
                className="race-bar-fill my-fill"
                style={{ width: `${Math.min(100, (myScore / maxRaceScore) * 100)}%` }}
              />
            </div>
            <b className="race-pts">{myScore}</b>
          </div>
          <div className="race-lane">
            <span className="race-label">{opponentData?.avatar || '❓'} {opponentData?.username || 'Opponent'}</span>
            <div className="race-bar-track">
              <div
                className="race-bar-fill opp-fill"
                style={{ width: `${Math.min(100, (oppScore / maxRaceScore) * 100)}%` }}
              />
            </div>
            <b className="race-pts">{oppScore}</b>
          </div>
        </div>
      )}

      {errorMsg && <div className="arena-error-box">{errorMsg}</div>}

      {/* Match Result Overlay if finished */}
      {room.status === 'finished' && (
        <motion.div
          className="duel-victory-overlay"
          initial={{ scale: 0.9, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
        >
          <h2>{room.winner === user.username ? '🏆 VICTORY IS YOURS!' : room.winner === 'Tie Game!' ? '🤝 TIE GAME!' : '⚓ MATCH RECAP'}</h2>
          <p>Winner: <b style={{ color: '#fee135' }}>{room.winner}</b></p>
          <div className="duel-final-scores">
            <div>
              <span>{room.host.avatar} {room.host.username}</span>
              <b>{room.host.score} pts</b>
            </div>
            <div className="score-vs-divider">VS</div>
            <div>
              <span>{room.guest ? `${room.guest.avatar} ${room.guest.username}` : 'No Opponent'}</span>
              <b>{room.guest?.score || 0} pts</b>
            </div>
          </div>
          <button className="action-btn-primary" onClick={() => setRoom(null)}>
            Back to Multiplayer Lobby
          </button>
        </motion.div>
      )}

      {/* Split-Screen 1v1 Arena */}
      <div className="duel-split-stage">
        {/* Left Side: You */}
        <div className={`duel-player-pane my-pane ${shake ? 'shake-active' : ''}`} style={{ position: 'relative' }}>
          <div className="duel-player-header">
            <span className="player-avatar-large">{myData?.avatar || '🧽'}</span>
            <div>
              <h3>{myData?.username || 'You'} (YOU)</h3>
              <span className="player-stats-sub">
                Score: <b>{myScore}</b> · Solved: {myData?.solved || 0} · Streak: {myData?.streak || 0}x
              </span>
            </div>
          </div>

          <FloatingPoints triggerKey={floatingTrigger} points={lastGain} combo={lastCombo} />

          {room.status === 'waiting' && (
            <div className="waiting-ready-box">
              <button
                className={`ready-toggle-btn ${myData?.ready ? 'is-ready' : ''}`}
                onClick={handleToggleReady}
              >
                {myData?.ready ? '✓ READY TO DUEL!' : 'READY UP'}
              </button>
              <p className="ready-hint-sub">
                {opponentData
                  ? (opponentData.ready ? 'Opponent is ready! Click READY UP to start countdown.' : 'Waiting for opponent to ready up…')
                  : 'Invite a friend with the room code or Invite URL above.'}
              </p>
            </div>
          )}

          {room.status === 'active' && (
            <div className="duel-active-content">
              {myData?.puzzleImage && (
                <div className="duel-puzzle-box">
                  <img src={myData.puzzleImage} alt="Your Duel Puzzle" className="duel-img" />
                </div>
              )}
              <Numpad
                onDigit={handleNumpadSubmit}
                disabled={room.status !== 'active'}
                wrongDigits={wrongDigits}
              />
              <button className="forfeit-btn" onClick={handleForfeit}>
                Surrender Match
              </button>
            </div>
          )}
        </div>

        {/* Right Side: Opponent (Live SSE Telemetry) */}
        <div className="duel-player-pane opponent-pane">
          <div className="duel-player-header">
            <span className="player-avatar-large">{opponentData?.avatar || '❓'}</span>
            <div>
              <h3>{opponentData?.username || 'Waiting for Opponent…'}</h3>
              <span className="player-stats-sub">
                Score: <b>{oppScore}</b> · Solved: {opponentData?.solved || 0} · Streak: {opponentData?.streak || 0}x
              </span>
            </div>
          </div>

          {!opponentData ? (
            <div className="waiting-placeholder">
              <span className="spinning-bubble">🫧</span>
              <p>Share room code <b>{room.code}</b> or copy the Invite URL to start the duel!</p>
            </div>
          ) : room.status === 'waiting' ? (
            <div className="waiting-ready-box">
              <span className={`ready-status-badge ${opponentData.ready ? 'ready' : 'not-ready'}`}>
                {opponentData.ready ? '✓ OPPONENT IS READY' : '⏳ WAITING FOR READY'}
              </span>
            </div>
          ) : (
            <div className="opponent-telemetry-feed">
              <div className="opponent-live-badge">● LIVE SSE STREAM</div>
              <div className="opponent-score-progress">
                <span>Opponent Score</span>
                <b>{oppScore} PTS</b>
              </div>
              <div className="opponent-streak-progress">
                <span>Current Streak</span>
                <b>🔥 {opponentData.streak}x COMBO</b>
              </div>
              <div className="opponent-streak-progress">
                <span>Wrong Attempts</span>
                <b>❌ {opponentData.wrong || 0}</b>
              </div>
              <div className="opponent-avatar-status">
                <span className="reaction-emoji-big">{opponentData.avatar}</span>
                <p>Opponent is solving puzzle #{opponentData.solved + 1}…</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
