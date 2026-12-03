import { useEffect, useState } from 'react';
import { api } from './services/api.js';
import { eventBus } from './services/eventBus.js';
import { calculateGrade } from '../../shared/src/validation.js';

export default function Profile({ user, onAvatarChange, onOpenAuth }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!user) {
      setData(null);
      setErr('');
      return;
    }
    api('/api/profile')
      .then(setData)
      .catch((e) => setErr(e.message));
  }, [user?.id, user?.score]);

  const handlePickAvatar = async (avatar) => {
    try {
      await api('/api/profile', { method: 'PATCH', body: { avatar } });
      setData((prev) => (prev ? {
        ...prev,
        profile: { ...prev.profile, avatar },
      } : prev));
      onAvatarChange(avatar);
      eventBus.emit('audio:play', { sound: 'fanfare' });
    } catch (e) {
      setErr(e.message);
    }
  };

  if (!user) {
    return (
      <div className="guest-login-required-card">
        <span style={{ fontSize: '3.5rem' }}>🧽</span>
        <h2>FRY COOK PROFILE LOCKED</h2>
        <p>Sign in or start an instant Guest session to view your rank, accuracy grade, and customize your Bikini Bottom avatar!</p>
        <button className="action-btn-primary" onClick={onOpenAuth}>
          Enter Virtual Identity Portal
        </button>
      </div>
    );
  }

  if (err) return <div className="arena-error-box">{err}</div>;
  if (!data) return <div className="card-box"><div className="skeleton-loading-tall" /></div>;

  const p = data.profile;
  const grade = calculateGrade((p.accuracy || 0) / 100);
  const totalGames = p.totalGames || (p.rounds_won + p.rounds_lost);

  const stats = [
    { label: 'Overall Score', val: `${p.score} pts`, icon: '🍍' },
    { label: 'Bikini Rank', val: `#${p.rank}`, icon: '🏅' },
    { label: 'Puzzles Solved', val: p.rounds_won, icon: '🍔' },
    { label: 'Accuracy', val: `${p.accuracy}%`, icon: '🎯' },
    { label: 'Best Combo Streak', val: `${p.best_streak}x`, icon: '🔥' },
    { label: 'Total Matches', val: totalGames, icon: '🫧' },
  ];

  return (
    <div className="profile-wrapper">
      <div className="profile-card">
        {/* Avatar Hero */}
        <div className="profile-hero-banner">
          <div className="profile-avatar-circle">{p.avatar}</div>
          <h2>{p.username}</h2>
          <div className="profile-badges-row">
            <span className="role-badge">{p.role === 'admin' ? '👑 Admin' : '⭐ Fry Cook'}</span>
            {p.is_guest ? (
              <span className="guest-badge">Guest Account</span>
            ) : (
              <span className="registered-badge">Verified Cook</span>
            )}
            <span className="grade-tier-pill" style={{ borderColor: grade.color, color: grade.color }}>
              Tier {grade.grade} · {grade.title}
            </span>
          </div>
          {p.email && !p.is_guest && <p className="profile-email-text">{p.email}</p>}
        </div>

        {/* Guest conversion banner */}
        {Boolean(p.is_guest) && (
          <div className="guest-upgrade-banner">
            <div>
              <b>You are playing on an Instant Guest session!</b>
              <p>Create a permanent account or sign in with Google to protect your score across devices.</p>
            </div>
            <button className="action-btn-primary" onClick={onOpenAuth}>
              Save Identity
            </button>
          </div>
        )}

        {/* Stats Grid */}
        <div className="profile-stats-grid">
          {stats.map((s, i) => (
            <div key={i} className="profile-stat-box">
              <span className="stat-icon-mini">{s.icon}</span>
              <b className="stat-number">{s.val}</b>
              <span className="stat-label-text">{s.label}</span>
            </div>
          ))}
        </div>

        {/* SpongeBob Avatar Customizer */}
        <div className="avatar-selection-panel">
          <h3>Choose Bikini Bottom Character</h3>
          <p className="avatar-panel-subtitle">Select your cartoon avatar for leaderboards and duels:</p>
          <div className="avatar-buttons-grid">
            {data.avatars.map((a) => (
              <button
                key={a}
                className={`avatar-choice-btn ${a === p.avatar ? 'is-active' : ''}`}
                onClick={() => handlePickAvatar(a)}
                title={`Use ${a}`}
              >
                {a}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
