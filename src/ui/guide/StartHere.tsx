import { useEffect, useMemo, useState } from 'react';
import { guideCatalog } from '../../content/guideCatalog';
import { loadGuide } from '../../content/load';
import { Guide, GuidePath, pathView, StepView } from '../../game/guide';
import { nextMissionIndex } from '../../game/progress';
import { Markdown } from '../Markdown';
import { navigate } from '../router';
import { useProgress, useRoadmap } from '../state';

const PATH_KEY = 'devquest.guide.path';

function rememberedPath(roadmap: string): string | null {
  try {
    return localStorage.getItem(`${PATH_KEY}.${roadmap}`);
  } catch {
    return null;
  }
}

function rememberPath(roadmap: string, id: string): void {
  try {
    localStorage.setItem(`${PATH_KEY}.${roadmap}`, id);
  } catch {
    // Private windows may refuse storage; the choice is only a convenience.
  }
}

const STATUS_ICON: Record<StepView['status'], string> = { done: '✓', 'in-progress': '▶', available: '○', locked: '🔒' };
const KIND_LABEL: Record<StepView['kind'], string> = { lesson: 'Lesson', capstone: 'Project', exam: 'Practice exam', examSim: 'Exam simulator' };

/** The "Start here" page: how lessons work, learning paths per goal and what to read per track. */
export function StartHere() {
  const { roadmap } = useRoadmap();
  const [guide, setGuide] = useState<Guide | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setGuide(undefined);
    loadGuide(roadmap.id).then((g) => live && setGuide(g));
    return () => {
      live = false;
    };
  }, [roadmap.id]);
  if (guide === undefined) return <div className="loading-screen">Loading the guide…</div>;
  if (guide === null)
    return (
      <div className="exam-list start-here">
        <h1>🧭 Start here</h1>
        <p className="roadmap-empty">The {roadmap.title} roadmap has no guide yet. Open the skill tree to see its curriculum.</p>
      </div>
    );
  return <GuidePage guide={guide} />;
}

function GuidePage({ guide }: { guide: Guide }) {
  const { roadmap } = useRoadmap();
  const [pathId, setPathId] = useState(() => {
    const saved = rememberedPath(roadmap.id);
    return guide.paths.some((p) => p.id === saved) ? saved! : guide.paths[0].id;
  });
  const path = guide.paths.find((p) => p.id === pathId) ?? guide.paths[0];
  const choose = (id: string) => {
    setPathId(id);
    rememberPath(roadmap.id, id);
  };
  return (
    <div className="exam-list start-here">
      <h1>🧭 {guide.title}</h1>
      <Markdown text={guide.intro} />
      <details className="guide-how" open>
        <summary>How a lesson works</summary>
        <Markdown text={guide.howItWorks} />
      </details>

      <h2 className="section-title">Choose a learning path</h2>
      <div className="path-picker" role="tablist" aria-label="Learning paths">
        {guide.paths.map((p) => (
          <button key={p.id} role="tab" aria-selected={p.id === path.id} className={p.id === path.id ? 'active' : ''} onClick={() => choose(p.id)}>
            <span aria-hidden>{p.icon}</span> {p.title}
          </button>
        ))}
      </div>
      <PathPanel path={path} />

      <h2 className="section-title">Before each track</h2>
      <p className="muted">The ideas to have in mind first, and free official documentation to read alongside. Links open in a new tab.</p>
      <ul className="exam-cards reading-cards">
        {guide.reading.map((r) => (
          <li key={r.track} className="exam-card wide">
            <h3>{roadmap.tracks.find((t) => t.id === r.track)?.title ?? r.track}</h3>
            <Markdown text={r.before} />
            {r.notes?.length ? <p className="muted">In your notes: {r.notes.join(', ')}</p> : null}
            <ul className="reading-links">
              {r.links.map((l) => (
                <li key={l.url}>
                  <a href={l.url} target="_blank" rel="noopener noreferrer">
                    {l.title} ↗
                  </a>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PathPanel({ path }: { path: GuidePath }) {
  const progress = useProgress();
  const { roadmap } = useRoadmap();
  const cat = useMemo(() => guideCatalog(roadmap.id), [roadmap.id]);
  const view = pathView(path, progress, cat);
  const open = (s: StepView) => {
    if (s.kind === 'lesson') {
      const lesson = cat.lessons.find((l) => l.id === s.id);
      if (lesson) navigate({ view: 'lesson', lessonId: s.id, mission: nextMissionIndex(progress, lesson) });
    } else if (s.kind === 'capstone') navigate({ view: 'projects', projectId: s.id });
    else if (s.kind === 'exam') navigate({ view: 'exams', examId: s.id });
    else navigate({ view: 'exam-sim', id: s.id });
  };
  const next = view.next >= 0 ? view.steps[view.next] : null;
  const pct = Math.round((view.done / view.steps.length) * 100);
  return (
    <section className="path-panel" role="tabpanel" aria-label={path.title}>
      <p>
        <strong>{path.goal}</strong>
      </p>
      <Markdown text={path.summary} />
      <div className="path-progress">
        <span className="lesson-progress" aria-hidden>
          <span style={{ width: `${pct}%` }} />
        </span>
        <span className="muted">
          {view.done}/{view.steps.length} steps done
        </span>
        {next ? (
          <button className="primary" disabled={next.status === 'locked'} onClick={() => open(next)}>
            {view.done ? 'Continue' : 'Start'}: {next.title}
          </button>
        ) : (
          <span className="today-done">✓ Path complete</span>
        )}
      </div>
      <ol className="path-steps">
        {view.steps.map((s, i) => (
          <li key={`${s.kind}:${s.id}`} className={`path-step ${s.status}${i === view.next ? ' next' : ''}`}>
            <button disabled={s.status === 'locked'} onClick={() => open(s)}>
              <span className="path-step-icon" aria-hidden>
                {STATUS_ICON[s.status]}
              </span>
              <span className="path-step-body">
                <span className="path-step-title">{s.title}</span>
                <span className="muted path-step-meta">
                  {KIND_LABEL[s.kind]} · {s.status === 'locked' ? 'finish the steps above to unlock' : s.detail}
                </span>
                {s.note && <span className="path-step-note">{s.note}</span>}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
