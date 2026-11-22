import { examPool, examsOf } from '../../game/exams';
import { navigate } from '../router';
import { ExamHistory } from './ExamHistory';
import { useProgress, useRoadmap } from '../state';

/** The practice exams of the active roadmap, with the learner's record on each. */
export function ExamList() {
  const { roadmap, lessons } = useRoadmap();
  const records = useProgress((p) => p.exams);
  const exams = examsOf(roadmap.id);
  return (
    <div className="exam-list">
      <h1>🎓 Practice exams</h1>
      <p className="muted">
        Timed and scored like the hands-on certifications: no hints, no feedback until you finish, partial credit per task, and a report of
        your weak areas. They are unofficial practice, drawn from this roadmap's missions, and open at any time.
      </p>
      {!exams.length && <p className="roadmap-empty">The {roadmap.title} roadmap has no practice exams yet.</p>}
      <ul className="exam-cards">
        {exams.map((e) => {
          const r = records[e.id];
          const available = examPool(e, lessons).length;
          return (
            <li key={e.id} className="exam-card">
              <div className="today-label">Modelled on {e.modelledOn}</div>
              <h2>{e.title}</h2>
              <p className="muted">{e.description}</p>
              <p>
                <strong>{Math.min(e.tasks, available)} tasks</strong> · <strong>{e.minutes} minutes</strong> · pass at <strong>{e.passPercent}%</strong>
              </p>
              <p className="muted">
                {r ? `Best ${r.best}% · last ${r.last}% · ${r.passes}/${r.attempts} passed` : 'Not attempted yet'}
              </p>
              <ExamHistory record={r} passPercent={e.passPercent} />
              <button className="primary" disabled={!available} onClick={() => navigate({ view: 'exams', examId: e.id })}>
                {r ? 'Take it again' : 'Open'}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
