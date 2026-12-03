import { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { eventBus } from '../services/eventBus.js';

export default function MatchIntro({
  onComplete,
  title = "I'M READY!",
  allowSkip = true,
  externalCount = null,
}) {
  const [count, setCount] = useState(3);
  const displayCount = externalCount !== null ? externalCount : count;

  useEffect(() => {
    if (externalCount !== null) {
      eventBus.emit('audio:play', { sound: externalCount > 0 ? 'countdown_tick' : 'countdown_go' });
      return;
    }

    eventBus.emit('audio:play', { sound: 'countdown_tick' });

    const timer = setInterval(() => {
      setCount((prev) => {
        if (prev === 1) {
          eventBus.emit('audio:play', { sound: 'countdown_go' });
          return 0;
        }
        if (prev <= 0) {
          clearInterval(timer);
          onComplete?.();
          return 0;
        }
        eventBus.emit('audio:play', { sound: 'countdown_tick' });
        return prev - 1;
      });
    }, 850);

    const handleKeyDown = (e) => {
      if (allowSkip && e.code === 'Space') {
        e.preventDefault();
        clearInterval(timer);
        eventBus.emit('audio:play', { sound: 'countdown_go' });
        onComplete?.();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onComplete, allowSkip, externalCount]);

  return (
    <div
      className="match-intro-overlay"
      onClick={() => { if (allowSkip) onComplete?.(); }}
      style={{ cursor: allowSkip ? 'pointer' : 'default' }}
    >
      {/* Bubble Particle Field */}
      <div className="countdown-bubble-field">
        {Array.from({ length: 18 }, (_, i) => (
          <span
            key={i}
            className="countdown-bubble"
            style={{
              left: `${(i * 17) % 100}%`,
              animationDelay: `${(i * 0.18) % 2}s`,
              transform: `scale(${0.6 + (i % 4) * 0.25})`,
            }}
          />
        ))}
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={displayCount}
          className="countdown-number-box"
          initial={{ scale: 0.2, opacity: 0, rotate: -20 }}
          animate={{ scale: 1, opacity: 1, rotate: 0 }}
          exit={{ scale: 1.8, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 450, damping: 18 }}
        >
          {displayCount > 0 ? (
            <span className="count-number">{displayCount}</span>
          ) : (
            <span className="count-solve">{title}</span>
          )}
        </motion.div>
      </AnimatePresence>

      <div className="countdown-bypass-hint">
        {allowSkip ? (
          <>Press <kbd>SPACE</kbd> or Click anywhere to skip</>
        ) : (
          <>Synchronizing Bikini Bottom Duel Arena…</>
        )}
      </div>
    </div>
  );
}
