import { APP_NAME } from '../config/site';
import { activeStreak, levelInfo } from '../game/progress';
import { navigate, Route } from './router';
import { isRoadmapId, ROADMAPS } from '../game/roadmaps';
import { useStore } from 'zustand';
import { actions, progressStore, useProgress, useRoadmap } from './state';
import { nextTheme, THEME_LABEL } from './theme';

export function Header({ route }: { route: Route }) {
  const xp = useProgress((p) => p.xp);
  const streak = useProgress((p) => activeStreak(p.streak, new Date()));
  const { roadmap } = useRoadmap();
  const lvl = levelInfo(xp);
  const pct = Math.round((lvl.intoLevel / lvl.levelSize) * 100);
  return (
    <header className="app-header">
      <button className="logo" onClick={() => navigate({ view: 'tree' })}>
        ⚙ {APP_NAME}
      </button>
      <select
        className="roadmap-select"
        aria-label="Roadmap"
        value={roadmap.id}
        onChange={(e) => {
          if (!isRoadmapId(e.target.value)) return;
          actions().setRoadmap(e.target.value);
          navigate({ view: 'tree' });
        }}
      >
        {ROADMAPS.map((r) => (
          <option key={r.id} value={r.id}>
            {r.icon} {r.title}
          </option>
        ))}
      </select>
      <nav className="main-nav">
        <button className={route.view === 'start' ? 'active' : ''} onClick={() => navigate({ view: 'start', roadmap: roadmap.id })}>
          Start here
        </button>
        <button className={route.view === 'tree' ? 'active' : ''} onClick={() => navigate({ view: 'tree' })}>
          Skill tree
        </button>
        <button className={route.view === 'interview' ? 'active' : ''} onClick={() => navigate({ view: 'interview' })}>
          Interview
        </button>
        <button className={route.view === 'projects' ? 'active' : ''} onClick={() => navigate({ view: 'projects' })}>
          Projects
        </button>
        <button className={route.view === 'exams' || route.view === 'exam-sim' ? 'active' : ''} onClick={() => navigate({ view: 'exams' })}>
          Exams
        </button>
        <button className={route.view === 'sandbox' ? 'active' : ''} onClick={() => navigate({ view: 'sandbox' })}>
          Sandbox
        </button>
        <button className={route.view === 'profile' ? 'active' : ''} onClick={() => navigate({ view: 'profile' })}>
          Profile
        </button>
      </nav>
      <ThemeToggle />
      <div className="player-stats">
        <span className="streak" title={streak ? `${streak}-day streak` : 'Complete a mission today to start a streak'}>
          🔥 {streak}
        </span>
        <span className="level" title={`${xp} XP total · ${lvl.toNext} XP to level ${lvl.level + 1}`}>
          <span className="level-num">Lv {lvl.level}</span>
          <span className="xp-bar" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Progress to next level">
            <span style={{ width: `${pct}%` }} />
          </span>
          <span className="xp-num">{xp} XP</span>
        </span>
      </div>
    </header>
  );
}

/** System → Dark → Light; the choice is stored and beats the device setting. */
function ThemeToggle() {
  const theme = useStore(progressStore, (s) => s.settings.theme);
  const icon = theme === 'dark' ? '☾' : theme === 'light' ? '☀' : '◐';
  return (
    <button
      className="theme-toggle"
      aria-label={`Theme: ${THEME_LABEL[theme]}. Switch to ${THEME_LABEL[nextTheme(theme)]}`}
      title={`Theme: ${THEME_LABEL[theme]}`}
      onClick={() => actions().setSetting('theme', nextTheme(theme))}
    >
      <span aria-hidden="true">{icon}</span> {THEME_LABEL[theme]}
    </button>
  );
}

