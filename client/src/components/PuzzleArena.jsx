import { useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import confetti from 'canvas-confetti';
import { api } from '../services/api.js';
import { eventBus } from '../services/eventBus.js';
import Numpad from './Numpad.jsx';
import MinionReactionAvatar from './MinionReactionAvatar.jsx';
import FloatingPoints from './FloatingPoints.jsx';
import GameOverModal from './GameOverModal.jsx';
import { MODES } from '../../../shared/src/constants.js';

export default function PuzzleArena({ modeKey = 'classic', onExit, onScoreUpdate, userAvatar = '🧽' }) {
  const modeConfig = MODES[modeKey] || MODES.classic;

  const [round, setRound] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | playing | won | lost | error | finished
  const [hints, setHints] = useState([]);
  const [triesLeft, setTriesLeft] = useState(modeConfig.tries);
  const [wrongGuesses, setWrongGuesses] = useState([]);
  const [streak, setStreak] = useState(0);
  const [bestStreak, setBestStreak] = useState(0);
  const [totalSolved, setTotalSolved] = useState(0);
  const [puzzlesCompleted, setPuzzlesCompleted] = useState(0);
  const [solveTimes, setSolveTimes] = useState([]);
  const [sessionScore, setSessionScore] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [timeAttackRemaining, setTimeAttackRemaining] = useState(modeConfig.limit || 60);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);
  const [floatingTrigger, setFloatingTrigger] = useState(0);
  const [lastGain, setLastGain] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');
  const [zoomImage, setZoomImage] = useState(false);

  const timerRef = useRef(null);
  const nextRoundTimeoutRef = useRef(null);
  const roundStartTimeRef = useRef(Date.now());
  const roundRef = useRef(null);
  const statusRef = useRef('loading');

  useEffect(() => { roundRef.current = round; }, [round]);
  useEffect(() => { statusRef.current = status; }, [status]);

  // Load next puzzle round
  const loadNewRound = useCallback(async () => {
    if (nextRoundTimeoutRef.current) {
      clearTimeout(nextRoundTimeoutRef.current);
      nextRoundTimeoutRef.current = null;
    }
    setStatus('loading');
    setErrorMsg('');
    setHints([]);
    setWrongGuesses([]);
    setElapsedSec(0);
    roundStartTimeRef.current = Date.now();

    try {
      const data = await api('/api/game/round', {
        method: 'POST',
        body: { mode: modeKey },
      });
      setRound(data);
      setTriesLeft(data.tries);
      setStatus('playing');
      eventBus.emit('puzzle:start', { roundId: data.roundId, mode: modeKey });
    } catch (err) {
      setErrorMsg(err.message || 'Failed to load puzzle.');
      setStatus('error');
    }
  }, [modeKey]);

  useEffect(() => {
    loadNewRound();
    return () => {
      if (nextRoundTimeoutRef.current) clearTimeout(nextRoundTimeoutRef.current);
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [loadNewRound]);

  const handleTimeoutLoss = useCallback(async () => {
    const activeRound = roundRef.current;
    if (statusRef.current !== 'playing' || !activeRound) return;

    setStatus('lost');
    setStreak(0);
    setPuzzlesCompleted((prev) => prev + 1);
    eventBus.emit('audio:play', { sound: 'wrong' });
    eventBus.emit('puzzle:failed', { roundId: activeRound.roundId, reason: 'timeout' });

    try {
      const r = await api('/api/game/giveup', {
        method: 'POST',
        body: { roundId: activeRound.roundId },
      });
      setRound((prev) => (prev ? { ...prev, solution: r.solution } : prev));
    } catch {}

    if (modeKey === 'perfect10' || modeKey === 'survival') {
      nextRoundTimeoutRef.current = setTimeout(() => setStatus('finished'), 900);
    }
  }, [modeKey]);

  // Global 60s Time Attack countdown runs continuously until finished
  useEffect(() => {
    if (modeKey !== 'timeattack' || status === 'finished') return;
    if (status === 'loading' && puzzlesCompleted === 0 && !round) return;

    const blitzInterval = setInterval(() => {
      setTimeAttackRemaining((prev) => {
        if (prev <= 1) {
          clearInterval(blitzInterval);
          setStatus('finished');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(blitzInterval);
  }, [modeKey, status === 'finished', Boolean(round)]);

  // Per-puzzle timer (for Speed Rush 15s, Perfect 10 20s, and speed bonus tracking)
  useEffect(() => {
    if (status !== 'playing') return;

    timerRef.current = setInterval(() => {
      setElapsedSec((prev) => {
        const next = prev + 1;
        if (modeKey !== 'timeattack' && modeConfig.limit > 0 && next >= modeConfig.limit) {
          setTimeout(() => handleTimeoutLoss(), 0);
        }
        return next;
      });
    }, 1000);

    return () => clearInterval(timerRef.current);
  }, [status, modeKey, modeConfig.limit, handleTimeoutLoss]);

  // Submit Answer
  const handleDigitGuess = useCallback(async (digit) => {
    const activeRound = roundRef.current;
    if (busy || statusRef.current !== 'playing' || !activeRound) return;
    setBusy(true);
    setErrorMsg('');

    const latencyMs = Date.now() - roundStartTimeRef.current;
    const solveSec = Math.max(1, Math.round(latencyMs / 1000));

    try {
      const res = await api('/api/game/answer', {
        method: 'POST',
        body: { roundId: activeRound.roundId, answer: digit },
      });

      if (res.correct) {
        const nextStreak = streak + 1;
        const nextSolved = totalSolved + 1;
        setStatus('won');
        setStreak(nextStreak);
        setBestStreak((prev) => Math.max(prev, nextStreak));
        setTotalSolved(nextSolved);
        setPuzzlesCompleted((prev) => prev + 1);
        setSolveTimes((prev) => [...prev, solveSec]);
        setSessionScore((prev) => prev + (res.points || 0));
        setLastGain(res.points ?? 0);
        setFloatingTrigger((prev) => prev + 1);
        onScoreUpdate?.(res.score, res.streak ?? nextStreak);

        eventBus.emit('audio:play', { sound: 'correct', param: nextStreak });
        eventBus.emit('puzzle:solved', {
          roundId: activeRound.roundId,
          points: res.points,
          streak: nextStreak,
          latencyMs,
        });

        confetti({
          particleCount: nextStreak >= 3 ? 65 : 35,
          spread: 60,
          origin: { y: 0.65 },
          colors: ['#fee135', '#38bdf8', '#ff85a2', '#10b981'],
          disableForReducedMotion: true,
        });

        // Perfect 10 completion check
        if (modeKey === 'perfect10' && nextSolved >= 10) {
          nextRoundTimeoutRef.current = setTimeout(() => setStatus('finished'), 850);
          return;
        }

        // Advance to next puzzle after brief celebration
        nextRoundTimeoutRef.current = setTimeout(() => {
          loadNewRound();
        }, 850);
      } else if (res.expired) {
        setRound((prev) => (prev ? { ...prev, solution: res.solution } : prev));
        setStatus('lost');
        setStreak(0);
        setPuzzlesCompleted((prev) => prev + 1);
        onScoreUpdate?.(undefined, 0);
      } else {
        setWrongGuesses((prev) => (prev.includes(digit) ? prev : [...prev, digit]));
        setStreak(0);
        setShake(true);
        setTimeout(() => setShake(false), 500);
        onScoreUpdate?.(undefined, 0);

        eventBus.emit('audio:play', { sound: 'wrong' });
        eventBus.emit('puzzle:failed', { roundId: activeRound.roundId, digit });

        if (res.over) {
          setRound((prev) => (prev ? { ...prev, solution: res.solution } : prev));
          setPuzzlesCompleted((prev) => prev + 1);
          if (modeKey === 'survival' || modeKey === 'perfect10') {
            setStatus('finished');
          } else if (modeKey === 'timeattack') {
            setStatus('lost');
            nextRoundTimeoutRef.current = setTimeout(() => loadNewRound(), 1100);
          } else {
            setStatus('lost');
          }
        } else {
          setTriesLeft(res.attemptsLeft);
        }
      }
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setBusy(false);
    }
  }, [busy, streak, totalSolved, modeKey, loadNewRound, onScoreUpdate]);

  // Request Hint
  const handleRequestHint = useCallback(async () => {
    const activeRound = roundRef.current;
    if (busy || statusRef.current !== 'playing' || !activeRound) return;
    if (hints.length >= (activeRound.maxHints ?? 0)) return;
    try {
      const res = await api('/api/game/hint', {
        method: 'POST',
        body: { roundId: activeRound.roundId },
      });
      if (res.over) {
        setRound((prev) => (prev ? { ...prev, solution: res.solution } : prev));
        setStatus('lost');
        setStreak(0);
        setPuzzlesCompleted((prev) => prev + 1);
        return;
      }
      eventBus.emit('audio:play', { sound: 'bubble' });
      eventBus.emit('puzzle:hint', { roundId: activeRound.roundId, count: res.hints?.length || 0 });
      setHints(res.hints || []);
    } catch (err) {
      setErrorMsg(err.message);
    }
  }, [busy, hints.length]);

  // Give Up
  const handleGiveUp = async () => {
    if (status !== 'playing' || !round) return;
    try {
      const res = await api('/api/game/giveup', {
        method: 'POST',
        body: { roundId: round.roundId },
      });
      setRound((prev) => (prev ? { ...prev, solution: res.solution } : prev));
      setStatus('lost');
      setStreak(0);
      setPuzzlesCompleted((prev) => prev + 1);
      onScoreUpdate?.(undefined, 0);
      eventBus.emit('audio:play', { sound: 'wrong' });
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  // Keyboard shortcuts: H for hint, Enter for next puzzle when lost
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
      if ((e.key === 'h' || e.key === 'H') && statusRef.current === 'playing') {
        handleRequestHint();
      } else if (e.key === 'Enter' && statusRef.current === 'lost') {
        loadNewRound();
      } else if (e.key === 'Escape' && zoomImage) {
        setZoomImage(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleRequestHint, loadNewRound, zoomImage]);

  if (status === 'finished') {
    const avgTimeSec = solveTimes.length
      ? Math.round((solveTimes.reduce((a, b) => a + b, 0) / solveTimes.length) * 10) / 10
      : 0;

    return (
      <GameOverModal
        stats={{
          score: sessionScore,
          solved: totalSolved,
          total: Math.max(puzzlesCompleted, totalSolved, 1),
          bestCombo: bestStreak,
          avgTimeSec,
          modeTitle: modeConfig.title,
        }}
        onPlayAgain={() => {
          setSessionScore(0);
          setTotalSolved(0);
          setPuzzlesCompleted(0);
          setSolveTimes([]);
          setStreak(0);
          setBestStreak(0);
          setTimeAttackRemaining(modeConfig.limit || 60);
          loadNewRound();
        }}
        onDashboard={onExit}
      />
    );
  }

  const remainingPuzzleTime = modeConfig.limit > 0 ? Math.max(0, modeConfig.limit - elapsedSec) : 0;
  const maxHints = round?.maxHints ?? modeConfig.hints;
  const timerPct = modeKey === 'timeattack'
    ? (timeAttackRemaining / (modeConfig.limit || 60)) * 100
    : modeConfig.limit > 0
      ? (remainingPuzzleTime / modeConfig.limit) * 100
      : Math.max(0, ((20 - elapsedSec) / 20) * 100);

  return (
    <div className="puzzle-arena-container">
      {/* Top HUD */}
      <div className="arena-hud">
        <div className="hud-left-actions">
          <button className="hud-exit-btn" onClick={onExit}>
            ← Modes
          </button>
          {puzzlesCompleted > 0 && (
            <button
              className="hud-finish-btn"
              onClick={() => setStatus('finished')}
              title="End session and view grade recap"
            >
              🏁 Finish ({totalSolved})
            </button>
          )}
        </div>

        <div className="hud-center-badge">
          <span className="mode-pill-tag">
            {modeConfig.icon} {modeConfig.title}
          </span>
          {modeKey === 'perfect10' && (
            <span className="perfect10-counter">
              🍔 {totalSolved}/10
            </span>
          )}
          {modeKey === 'timeattack' ? (
            <span className={`timer-countdown ${timeAttackRemaining <= 10 ? 'urgent' : ''}`}>
              ⏱️ {timeAttackRemaining}s
            </span>
          ) : modeConfig.limit > 0 ? (
            <span className={`timer-countdown ${remainingPuzzleTime <= 5 ? 'urgent' : ''}`}>
              ⏱️ {remainingPuzzleTime}s
            </span>
          ) : null}
        </div>

        {/* Lives / Hearts */}
        <div className="hud-lives-track" aria-label={`${triesLeft} tries remaining`}>
          {Array.from({ length: modeConfig.tries }, (_, i) => (
            <span key={i} className={`hud-heart ${i < triesLeft ? 'full' : 'spent'}`}>
              ❤️
            </span>
          ))}
        </div>
      </div>

      {/* Live Timer / Speed Bonus Bar */}
      <div className="arena-progress-bar-track" aria-hidden="true">
        <div
          className={`arena-progress-bar-fill ${(modeKey === 'timeattack' ? timeAttackRemaining <= 10 : modeConfig.limit > 0 && remainingPuzzleTime <= 5) ? 'urgent' : ''}`}
          style={{ width: `${Math.max(0, Math.min(100, timerPct))}%` }}
        />
      </div>

      {/* Main Split Layout: Puzzle Card & Interaction Console */}
      <div className="arena-stage-grid">
        {/* Left Column: Puzzle Graphic & Fallback Indicator */}
        <div className={`puzzle-display-card ${shake ? 'shake-active' : ''} ${status === 'won' ? 'won-active' : ''}`}>
          {round?.isFallback ? (
            <div className="fallback-banner">
              ⚡ FAULT-TOLERANT PROCEDURAL SVG ENGINE ACTIVE
            </div>
          ) : round && (
            <div className="live-api-banner">
              🌐 LIVE MARC CONRAD BANANA API · HMAC-SHA256 SEALED
            </div>
          )}

          <div className="puzzle-image-wrapper" onClick={() => round?.image && setZoomImage(true)}>
            {status === 'loading' && (
              <div className="puzzle-shimmer-loading">
                <span className="shimmer-bubble">🫧</span>
                <span>Calculating Bikini Matrix…</span>
              </div>
            )}

            {round?.image && status !== 'loading' && (
              <img
                src={round.image}
                alt="Bikini Bottom Banana Equation"
                className="puzzle-img"
              />
            )}

            {status === 'playing' && round?.image && (
              <button className="zoom-hint-pill" onClick={(e) => { e.stopPropagation(); setZoomImage(true); }}>
                🔍 Inspect / Zoom
              </button>
            )}
          </div>

          {/* Floating Points Overlay */}
          <FloatingPoints
            triggerKey={floatingTrigger}
            points={lastGain}
            combo={streak}
            isPractice={modeKey === 'practice'}
          />

          {/* Round Lost Reveal */}
          {status === 'lost' && (
            <div className="solution-reveal-banner">
              <span>Tartar Sauce! The missing digit was:</span>
              <b className="revealed-digit">{round?.solution}</b>
              <button className="next-puzzle-action-btn" onClick={loadNewRound}>
                Next Puzzle 🍍
              </button>
            </div>
          )}

          {status === 'error' && (
            <div className="solution-reveal-banner">
              <span>{errorMsg || 'Failed to load puzzle.'}</span>
              <button className="next-puzzle-action-btn" onClick={loadNewRound}>
                Retry 🍍
              </button>
            </div>
          )}

          {errorMsg && status !== 'error' && <div className="arena-error-box">{errorMsg}</div>}
        </div>

        {/* Right Column: Console with Reactive Avatar, Numpad, and Hints */}
        <div className="puzzle-console-card">
          {/* Reaction Avatar Strip */}
          <div className="console-avatar-bar">
            <MinionReactionAvatar
              streak={streak}
              isWrong={shake}
              avatarIcon={userAvatar}
            />
            <div className="score-summary-tag">
              <span className="pts-count">{sessionScore}</span>
              <span className="pts-label">
                {modeKey === 'practice' ? `${totalSolved} SOLVED` : 'SESSION PTS'}
              </span>
            </div>
          </div>

          {/* Numpad Console */}
          <div className="console-numpad-wrapper">
            <div className="numpad-label-row">
              <span className="numpad-header-label">INPUT QUANTUM DIGIT:</span>
              <span className="kbd-legend">Keys <kbd>0–9</kbd> · <kbd>H</kbd> Hint</span>
            </div>
            <Numpad
              onDigit={handleDigitGuess}
              disabled={busy || status !== 'playing'}
              wrongDigits={wrongGuesses}
            />
          </div>

          {/* Tactical Hints Panel */}
          <div className="console-hints-panel">
            <div className="hints-header-bar">
              <span>💡 HINTS ({hints.length}/{maxHints})</span>
              {status === 'playing' && maxHints > hints.length && (
                <button className="request-hint-btn" onClick={handleRequestHint}>
                  Request Hint {modeKey === 'practice' ? '(Free)' : '(−20 pts)'}
                </button>
              )}
            </div>

            {hints.length === 0 ? (
              <p className="no-hints-text">
                {maxHints === 0
                  ? 'No hints permitted in Survival mode!'
                  : 'Use keys 0–9 or click a digit. Press H or click Request Hint for clues!'}
              </p>
            ) : (
              <ul className="hints-list">
                {hints.map((h, i) => (
                  <motion.li
                    key={i}
                    initial={{ opacity: 0, x: 10 }}
                    animate={{ opacity: 1, x: 0 }}
                    className="hint-item"
                  >
                    {h}
                  </motion.li>
                ))}
              </ul>
            )}

            {status === 'playing' && (
              <button className="give-up-btn" onClick={handleGiveUp}>
                Surrender Puzzle
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Image Inspection / Zoom Modal */}
      <AnimatePresence>
        {zoomImage && round?.image && (
          <div className="zoom-modal-backdrop" onClick={() => setZoomImage(false)}>
            <motion.div
              className="zoom-modal-content"
              initial={{ scale: 0.8 }}
              animate={{ scale: 1 }}
              exit={{ scale: 0.8 }}
              onClick={(e) => e.stopPropagation()}
            >
              <img src={round.image} alt="Zoomed Puzzle" className="zoomed-img" />
              <button className="zoom-close-btn" onClick={() => setZoomImage(false)}>
                ✕ Close Inspection
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
