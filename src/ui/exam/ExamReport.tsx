import type { BadgeDef } from '../../game/badges';
import type { ExamDef, ExamResult } from '../../game/exams';
import { formatClock } from '../../game/interview';
import type { Roadmap } from '../../game/roadmaps';
import type { LessonMeta } from '../../game/types';
import { navigate } from '../router';
import { useProgress } from '../state';
import { ExamHistory } from './ExamHistory';

interface Props {
  def: ExamDef;
  result: ExamResult;
  xp: number;
  badges: BadgeDef[];
  roadmap: Roadmap;
  lessons: LessonMeta[];
  onRetry: () => void;
}

/** The score report: overall result, each task, each domain, and where to practise. */
export function ExamReport({ def, result, xp, badges, roadmap, lessons, onRetry }: Props) {
  const branchTitle = (id: string) => roadmap.branches.find((b) => b.id === id)?.title ?? id;
  const lessonOf = (branch: string) => lessons.find((l) => l.branch === branch);
  const record = useProgress((p) => p.exams[def.id]);
  return (
    <div className="exam-report">
      <h1>{result.passed ? '🎓 Passed' : '📋 Not passed this time'}</h1>
      <p className="exam-score">
        <strong>{result.percent}%</strong>
        <span className="muted">
          {' '}
          — pass mark {def.passPercent}% · time used {formatClock(result.elapsedMs)} of {def.minutes}:00
        </span>
      </p>
      <ExamHistory record={record} passPercent={def.passPercent} />
      {xp > 0 && <p className="reward-total">+{xp} XP</p>}
      {badges.map((b) => (
        <p key={b.id}>
          {b.icon} <strong>Badge unlocked: {b.title}</strong>
        </p>
      ))}

      <h2 className="section-title">Tasks</h2>
      <table className="weak-table">
        <thead>
          <tr>
            <th>Task</th>
            <th>Domain</th>
            <th>Requirements met</th>
            <th>Score</th>
          </tr>
        </thead>
        <tbody>
          {result.tasks.map((t) => (
            <tr key={t.missionId}>
              <td>{t.title}</td>
              <td>{branchTitle(t.branch)}</td>
              <td>
                {t.passed}/{t.total}
                {t.guardsBroken > 0 && ' · broke something it had to keep (half credit)'}
              </td>
              <td>{Math.round(t.fraction * 100)}%</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className="section-title">Domains</h2>
      <table className="weak-table">
        <thead>
          <tr>
            <th>Domain</th>
            <th>Score</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {result.domains.map((d) => (
            <tr key={d.branch}>
              <td>{branchTitle(d.branch)}</td>
              <td>{d.percent}%</td>
              <td>{d.percent >= def.passPercent ? '✓ at or above the pass mark' : '✕ below the pass mark'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {result.weak.length > 0 && (
        <>
          <h2 className="section-title">Practise next</h2>
          <ul className="due-list">
            {result.weak.map((branch) => {
              const lesson = lessonOf(branch);
              return (
                <li key={branch}>
                  <button disabled={!lesson} onClick={() => lesson && navigate({ view: 'lesson', lessonId: lesson.id, mission: 0 })}>
                    {branchTitle(branch)}
                    {lesson && <span className="muted"> · open the lesson "{lesson.title}"</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <div className="actions">
        <button className="primary" onClick={onRetry}>
          Take it again (new tasks)
        </button>
        <button onClick={() => navigate({ view: 'exams' })}>All exams</button>
      </div>
    </div>
  );
}
