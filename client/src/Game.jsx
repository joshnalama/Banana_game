import { useState } from 'react';
import ModePicker from './ModePicker.jsx';
import PuzzleArena from './components/PuzzleArena.jsx';
import MatchIntro from './components/MatchIntro.jsx';
import MinionCenterpiece from './components/MinionCenterpiece.jsx';

export default function Game({ user, onScore, onRequireAuth, onOpenDuel }) {
  const [activeMode, setActiveMode] = useState(null);
  const [inCountdown, setInCountdown] = useState(false);

  const handlePickMode = (modeId) => {
    if (!user) {
      onRequireAuth?.();
      return;
    }
    setActiveMode(modeId);
    setInCountdown(true);
  };

  if (activeMode) {
    if (inCountdown) {
      return (
        <MatchIntro
          onComplete={() => setInCountdown(false)}
          title="I'M READY!"
        />
      );
    }

    return (
      <PuzzleArena
        modeKey={activeMode}
        onExit={() => setActiveMode(null)}
        onScoreUpdate={onScore}
        userAvatar={user?.avatar || '🧽'}
      />
    );
  }

  return (
    <div className="single-player-hub">
      {/* Hero Interactive SpongeBob Centerpiece */}
      <MinionCenterpiece streak={user?.streak || 0} />

      {/* Quick 1v1 Multiplayer Duel Callout Banner */}
      <div className="duel-callout-banner">
        <div className="duel-callout-text">
          <span className="duel-callout-pill">LIVE SSE MULTIPLAYER</span>
          <h3>Challenge a Friend in Bikini Bottom 1v1 Duel!</h3>
          <p>Create a 3, 5, or 7-minute arena room and race head-to-head in real time.</p>
        </div>
        <button className="duel-callout-btn" onClick={onOpenDuel}>
          ⚔️ Enter 1v1 Arena →
        </button>
      </div>

      {/* Mode Picker Selection Cards */}
      <ModePicker onPick={handlePickMode} />
    </div>
  );
}
