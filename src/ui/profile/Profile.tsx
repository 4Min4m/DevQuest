import { ROADMAPS } from '../../game/roadmaps';
import { useEffect, useRef, useState } from 'react';
import { BADGES } from '../../game/badges';
import { formatClock } from '../../game/interview';
import { useStore } from 'zustand';
import { activeStreak, levelInfo } from '../../game/progress';
import { weakAreas } from '../../game/recommend';
import { totalReviews } from '../../game/review';
import { actions, progressStore, useProgress, useRoadmap } from '../state';
import { downloadProgress } from './download';

/** The profile; `badge` (from `/achievements/<id>`) is scrolled into view and highlighted. */
export function Profile({ badge }: { badge?: string } = {}) {
  const progress = useProgress();
  const { roadmap, lessons } = useRoadmap();
  // A badge of another role's lessons: show that role, so the badge is in the list.
  const badgeRoadmap = BADGES.find((b) => b.id === badge)?.roadmap;
  useEffect(() => {
    if (badgeRoadmap && badgeRoadmap !== roadmap.id) actions().setRoadmap(badgeRoadmap);
  }, [badgeRoadmap, roadmap.id]);
  useEffect(() => {
    if (badge) document.getElementById(`badge-${badge}`)?.scrollIntoView({ block: 'center' });
  }, [badge, roadmap.id]);
  const weak = weakAreas(progress, lessons).slice(0, 5);
  // Borrowed lessons keep their home branch: fall back to the branch titles of every roadmap.
  const branchTitle = (id: string) => (roadmap.branches.find((b) => b.id === id) ?? ROADMAPS.flatMap((r) => r.branches).find((b) => b.id === id))?.title ?? id;
  const badges = BADGES.filter((b) => !b.roadmap || b.roadmap === roadmap.id);
  const fileInput = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const lvl = levelInfo(progress.xp);
  const allMissions = lessons.flatMap((l) => l.missions);
  const records = Object.values(progress.missions);
  const done = allMissions.filter((m) => m.id in progress.missions).length;

  const lastExport = useStore(progressStore, (s) => s.backup.lastExport);
  const download = () => {
    downloadProgress();
    setMessage({ kind: 'ok', text: 'Progress exported.' });
  };

  const upload = async (file: File) => {
    try {
      actions().importJson(await file.text());
      setMessage({ kind: 'ok', text: 'Progress imported.' });
    } catch (e) {
      setMessage({ kind: 'error', text: (e as Error).message });
    }
  };

  return (
    <div className="profile">
      <h1>Profile</h1>
      <p className="muted">
        <span aria-hidden>{roadmap.icon}</span> {roadmap.title} roadmap — your level, XP and streak are shared by every roadmap: a lesson
        finished in one counts wherever it appears.
      </p>
      <div className="stat-grid">
        <div className="stat">
          <span className="stat-value">{lvl.level}</span>
          <span className="stat-label">Level</span>
        </div>
        <div className="stat">
          <span className="stat-value">{progress.xp}</span>
          <span className="stat-label">Total XP</span>
        </div>
        <div className="stat">
          <span className="stat-value">🔥 {activeStreak(progress.streak, new Date())}</span>
          <span className="stat-label">Day streak (best {progress.streak.best})</span>
        </div>
        <div className="stat">
          <span className="stat-value">
            {done}/{allMissions.length}
          </span>
          <span className="stat-label">Missions done</span>
        </div>
        <div className="stat">
          <span className="stat-value">{records.filter((r) => r.noHints).length}</span>
          <span className="stat-label">Solved without hints</span>
        </div>
        <div className="stat">
          <span className="stat-value">{records.filter((r) => r.onPar).length}</span>
          <span className="stat-label">Solved on par</span>
        </div>
        <div className="stat">
          <span className="stat-value">{totalReviews(progress)}</span>
          <span className="stat-label">Recall challenges done</span>
        </div>
        <div className="stat">
          <span className="stat-value">
            {progress.interviews.passed}/{progress.interviews.attempts}
          </span>
          <span className="stat-label">
            Interviews passed{progress.interviews.bestMs !== null ? ` (best ${formatClock(progress.interviews.bestMs)})` : ''}
          </span>
        </div>
      </div>

      <section id="achievements">
        <h2 className="section-title">
          Badges <span className="muted">{badges.filter((b) => b.id in progress.badges).length}/{badges.length}</span>
        </h2>
        <ul className="badge-grid">
          {badges.map((b) => {
            const at = progress.badges[b.id];
            return (
              <li key={b.id} id={`badge-${b.id}`} className={`${at ? 'earned' : 'locked'}${b.id === badge ? ' focused' : ''}`} aria-current={b.id === badge ? 'true' : undefined} title={at ? `Earned ${at.slice(0, 10)}` : 'Not earned yet'}>
                <span className="badge-icon" aria-hidden>
                  {at ? b.icon : '🔒'}
                </span>
                <span className="badge-title">{b.title}</span>
                <span className="badge-desc">{b.description}</span>
              </li>
            );
          })}
        </ul>
      </section>

      <section>
        <h2 className="section-title">Where to practise</h2>
        {weak.length ? (
          <table className="weak-table">
            <thead>
              <tr>
                <th>Branch</th>
                <th>Missions</th>
                <th>Hints</th>
                <th>Failed checks</th>
                <th>Lost hearts</th>
                <th>Failed recalls</th>
              </tr>
            </thead>
            <tbody>
              {weak.map((w) => (
                <tr key={w.branch}>
                  <td>{branchTitle(w.branch)}</td>
                  <td>{w.missions}</td>
                  <td>{w.totals.hints}</td>
                  <td>{w.totals.failedChecks}</td>
                  <td>{w.totals.mistakes}</td>
                  <td>{w.totals.failedReviews}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="muted">Nothing stands out yet. Branches where you needed hints, failed checks or lost hearts will be listed here, weakest first.</p>
        )}
        <p className="muted">Clean recall challenges take a mission off this list. The skill tree's "Practise again" card links to the missions behind it.</p>
      </section>

      <section className="data-section">
        <h2>Your data</h2>
        <p className="muted">
          Progress is saved in this browser only. Export it to back it up or move it to another device; importing a file replaces
          the progress here, and resetting clears every roadmap.{' '}
          {lastExport ? `Last exported ${new Date(lastExport).toLocaleDateString()}.` : 'Not exported yet.'}
        </p>
        <div className="actions">
          <button className="primary" onClick={download}>
            Export progress
          </button>
          <button onClick={() => fileInput.current?.click()}>Import progress…</button>
          <button
            className="danger"
            onClick={() => {
              if (window.confirm('Reset all your progress, in every roadmap? This cannot be undone (export first if unsure).')) {
                actions().reset();
                setMessage({ kind: 'ok', text: 'Progress reset.' });
              }
            }}
          >
            Reset progress
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          hidden
          aria-label="Progress file to import"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
            e.target.value = '';
          }}
        />
        {message && (
          <p className={`notice ${message.kind === 'ok' ? 'success' : 'error'}`} role="status">
            {message.text}
          </p>
        )}
      </section>
    </div>
  );
}
