import { EXAM_DISCLAIMER } from '../../config/site';
import { examPool, examsOf } from '../../game/exams';
import { catalogOf, examSimsOf } from '../../content/catalog';
import { navigate } from '../router';
import { ExamHistory } from './ExamHistory';
import { useProgress, useRoadmap } from '../state';

/** The practice exams of the active roadmap, with the learner's record on each. */
export function ExamList() {
  const { roadmap } = useRoadmap();
  const records = useProgress((p) => p.exams);
  const exams = examsOf(roadmap.id);
  const sims = examSimsOf(roadmap.id);
  return (
    <div className="exam-list">
      <h1>🎓 Practice exams</h1>
      <p className="muted">
        Timed and scored like the hands-on certifications: no hints, no feedback until you finish, partial credit per task, and a report of
        your weak areas. They are exam-style practice, drawn from the missions of each exam's roadmap, and open at any time.
      </p>
      <p className="muted disclaimer">{EXAM_DISCLAIMER}</p>
      {sims.length > 0 && (
        <>
          <h2 className="section-title">🧪 Exam simulators</h2>
          <p className="muted">
            The closest thing to sitting a timed certification exam: one workstation with several clusters, nodes you can ssh to, new tasks that are not in the
            lessons, weighted scoring and the reference solution of every task at the end. Your sitting is saved, so you can reload the page.
          </p>
          <ul className="exam-cards">
            {sims.map((e) => {
              const r = records[e.id];
              return (
                <li key={e.id} className="exam-card exam-sim-card">
                  <div className="today-label">Simulator · modelled on {e.modelledOn}</div>
                  <h2>{e.title}</h2>
                  <p className="muted">{e.summary}</p>
                  <p>
                    <strong>{e.tasks} tasks</strong> · <strong>{e.minutes} minutes</strong> · pass at <strong>{e.passPercent}%</strong>
                  </p>
                  <p className="muted">{r ? `Best ${r.best}% · last ${r.last}% · ${r.passes}/${r.attempts} passed` : 'Not attempted yet'}</p>
                  <ExamHistory record={r} passPercent={e.passPercent} />
                  <button className="primary" onClick={() => navigate({ view: 'exam-sim', id: e.id })}>
                    {r ? 'Sit it again' : 'Open'}
                  </button>
                </li>
              );
            })}
          </ul>
          <h2 className="section-title">Practice exams</h2>
        </>
      )}
      {!exams.length && <p className="roadmap-empty">The {roadmap.title} roadmap has no practice exams yet.</p>}
      <ul className="exam-cards">
        {exams.map((e) => {
          const r = records[e.id];
          const available = examPool(e, catalogOf(e.roadmap)).length;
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
