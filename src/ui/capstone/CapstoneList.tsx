import { capstonesOf } from '../../content/catalog';
import { navigate } from '../router';
import { useProgress, useRoadmap } from '../state';

/** The capstone projects of the active roadmap, with how far the learner got. */
export function CapstoneList() {
  const { roadmap } = useRoadmap();
  const records = useProgress((p) => p.capstones);
  const projects = capstonesOf(roadmap.id);
  return (
    <div className="exam-list">
      <h1>🚢 Capstone projects</h1>
      <p className="muted">
        Longer scenarios on one machine that keeps its state from stage to stage, the way real work does. A project is saved in this browser
        after every command, so you can stop and continue later. They are open at any time; the stages assume the matching lessons.
      </p>
      {!projects.length && <p className="roadmap-empty">The {roadmap.title} roadmap has no capstone projects yet.</p>}
      <ul className="exam-cards">
        {projects.map((c) => {
          const done = Math.min(records[c.id]?.stagesDone ?? 0, c.stages.length);
          return (
            <li key={c.id} className="exam-card wide">
              <h2>{c.title}</h2>
              <p className="muted">{c.summary}</p>
              <ol className="stage-list">
                {c.stages.map((s, i) => (
                  <li key={s.id} className={i < done ? 'done' : ''}>
                    <span aria-hidden>{i < done ? '✓' : i + 1}</span> {s.title}
                  </li>
                ))}
              </ol>
              <p className="muted">
                {done === c.stages.length ? 'Completed' : done ? `${done}/${c.stages.length} stages done` : 'Not started'} ·{' '}
                {c.stages.reduce((sum, s) => sum + s.xp, 0)} XP in total
              </p>
              <button className="primary" onClick={() => navigate({ view: 'projects', projectId: c.id })}>
                {done === c.stages.length ? 'Open again' : done ? 'Continue' : 'Start'}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
