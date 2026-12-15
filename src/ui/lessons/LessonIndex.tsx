import { catalog } from '../../content/catalog';
import { branchLessons, lessonsOfRoadmap } from '../../game/library';
import { ROADMAPS, type Roadmap } from '../../game/roadmaps';
import type { LessonMeta } from '../../game/types';
import { routePath } from '../router';
import './lessons.css';

/** What a lesson holds, from its missions: "3 missions · boss" or "knowledge check". */
export function lessonSummary(l: LessonMeta): string {
  const n = (t: string) => l.missions.filter((m) => m.type === t).length;
  const hands = n('guided') + n('free');
  const parts = [hands ? `${hands} ${hands === 1 ? 'mission' : 'missions'}` : '', n('boss') ? (n('boss') === 1 ? 'boss fight' : `${n('boss')} boss fights`) : '', n('quiz') ? 'knowledge check' : ''];
  return parts.filter(Boolean).join(' · ');
}

/** A roadmap's stages (tracks), each with its lessons in course order; stages with no lesson are left out. */
export function stagesOf(roadmap: Roadmap, library: LessonMeta[] = catalog): { id: string; title: string; lessons: LessonMeta[] }[] {
  return roadmap.tracks
    .map((t) => {
      const seen = new Set<string>();
      const lessons = roadmap.branches
        .filter((b) => b.track === t.id)
        .flatMap((b) => branchLessons(roadmap, b, library))
        .filter((l) => !seen.has(l.id) && !!seen.add(l.id));
      return { id: t.id, title: t.title, lessons };
    })
    .filter((s) => s.lessons.length);
}

/**
 * Every lesson, by career path and stage (step 133a, brief §4.13: "the lesson index"). One static list that search
 * engines and visitors without an account can read; lessons shared by several paths appear under each.
 */
export function LessonIndex() {
  return (
    <div className="li-page">
      <p className="li-eyebrow">Lesson index</p>
      <h1 className="li-title">Every lesson</h1>
      <p className="li-lead">
        {catalog.length} lessons in {ROADMAPS.length} career paths, each a short theory and missions in a simulated terminal or web console. Many lessons
        belong to several paths and are listed under each; progress counts everywhere.
      </p>
      <nav className="li-jump" aria-label="Career paths">
        {ROADMAPS.map((r) => (
          <a key={r.id} href={`#path-${r.id}`}>
            <span aria-hidden>{r.icon}</span> {r.title}
          </a>
        ))}
      </nav>
      {ROADMAPS.map((r) => (
        <section key={r.id} id={`path-${r.id}`} className="li-path" aria-labelledby={`li-${r.id}`}>
          <h2 id={`li-${r.id}`} className="li-path__title">
            <span aria-hidden>{r.icon}</span> {r.title}
          </h2>
          <p className="li-path__lead">
            {r.description} {lessonsOfRoadmap(r, catalog).length} lessons. <a href={routePath({ view: 'start', roadmap: r.id })}>Where to start</a>
          </p>
          {stagesOf(r).map((s) => (
            <div key={s.id} className="li-stage">
              <h3 className="li-stage__title">{s.title}</h3>
              <ol className="li-lessons">
                {s.lessons.map((l) => (
                  <li key={l.id}>
                    <a href={routePath({ view: 'lesson', lessonId: l.id, mission: 0 })}>{l.title}</a>
                    <span className="li-meta">{lessonSummary(l)}</span>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
