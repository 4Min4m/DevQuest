import type { BadgeDef } from '../../game/badges';
import type { ExamSim, ExamSimResult } from '../../game/examSim';
import { formatClock } from '../../game/interview';
import { Markdown } from '../Markdown';
import { navigate } from '../router';
import { useProgress } from '../state';
import { ExamHistory } from './ExamHistory';

interface Props {
  exam: ExamSim;
  result: ExamSimResult;
  xp: number;
  badges: BadgeDef[];
  onRetry: () => void;
}

/** The score report: overall result, each domain, and every task with its reference solution. */
export function ExamSimReport({ exam, result, xp, badges, onRetry }: Props) {
  const record = useProgress((p) => p.exams[exam.id]);
  return (
    <div className="exam-report exam-sim-report">
      <h1>{result.passed ? '🎓 Passed' : '📋 Not passed this time'}</h1>
      <p className="exam-score">
        <strong>{result.percent}%</strong>
        <span className="muted">
          {' '}
          — pass mark {exam.passPercent}% · time used {formatClock(result.elapsedMs)} of {exam.minutes}:00
        </span>
      </p>
      <ExamHistory record={record} passPercent={exam.passPercent} />
      {xp > 0 && <p className="reward-total">+{xp} XP</p>}
      {badges.map((b) => (
        <p key={b.id}>
          {b.icon} <strong>Badge unlocked: {b.title}</strong>
        </p>
      ))}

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
            <tr key={d.domain}>
              <td>{d.domain}</td>
              <td>{d.percent}%</td>
              <td>{d.percent >= exam.passPercent ? '✓ at or above the pass mark' : '✕ below the pass mark'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 className="section-title">Tasks</h2>
      <p className="muted">Open a task to see what was asked, the reference solution and why it works.</p>
      <ol className="sim-results">
        {result.tasks.map((s, i) => {
          const task = exam.tasks[i];
          const full = s.fraction === 1;
          return (
            <li key={s.id}>
              <details>
                <summary>
                  <span className={`sim-mark ${full ? 'ok' : s.fraction > 0 ? 'part' : 'none'}`}>{full ? '✓' : s.fraction > 0 ? '◐' : '✕'}</span>
                  <strong>{task.title}</strong>
                  <span className="muted">
                    {' '}
                    · {task.context ?? 'workstation'} · {s.points}/{s.weight} points · {s.passed}/{s.total} requirements
                    {s.guardsBroken > 0 && ' · broke something it had to keep (half credit)'}
                  </span>
                </summary>
                <div className="sim-result-body">
                  <Markdown text={task.prompt} />
                  <h3>Reference solution</h3>
                  <pre className="sim-solution">
                    <code>{task.solution.join('\n')}</code>
                  </pre>
                  {task.explain && (
                    <>
                      <h3>Why</h3>
                      <Markdown text={task.explain} />
                    </>
                  )}
                </div>
              </details>
            </li>
          );
        })}
      </ol>

      <div className="actions">
        <button className="primary" onClick={onRetry}>
          Take it again (a fresh environment)
        </button>
        <button onClick={() => navigate({ view: 'exams' })}>All exams</button>
      </div>
    </div>
  );
}
