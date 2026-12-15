import type { LessonLearn } from '../../game/types';
import { Markdown } from '../Markdown';
import './learn.css';

/**
 * A lesson's "Learn" section: the idea, a worked example with the simulator's real output, a
 * cheat-sheet and common mistakes. Collapsed by default, next to the short theory.
 */
export function LearnPanel({ learn }: { learn: LessonLearn }) {
  const ex = learn.example;
  return (
    <details className="theory learn">
      <summary>📖 Learn the topic</summary>
      <p className="muted learn-contents">The idea · a worked example · cheat-sheet · common mistakes</p>

      <h3>The idea</h3>
      <Markdown text={learn.concept} />

      <h3>Worked example</h3>
      {ex.intro && <Markdown text={ex.intro} />}
      <ol className="learn-steps">
        {ex.steps.map((s, i) => (
          <li key={i}>
            <pre className="learn-term">
              <code>
                <span className="learn-prompt">$ </span>
                {s.cmd.replace(/\n+$/, '')}
                {s.output ? `\n${s.output}` : ''}
              </code>
            </pre>
            {s.note && <Markdown className="learn-note" text={s.note} />}
          </li>
        ))}
      </ol>

      <h3>Cheat-sheet</h3>
      <table className="learn-cheats">
        <tbody>
          {learn.cheatsheet.map((c) => (
            <tr key={c.cmd}>
              <td>
                <code>{c.cmd}</code>
              </td>
              <td>{c.does}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h3>Common mistakes</h3>
      <ul className="learn-mistakes">
        {learn.mistakes.map((m) => (
          <li key={m.mistake}>
            <div className="learn-mistake">
              <span aria-hidden>✗ </span>
              <Markdown text={m.mistake} />
            </div>
            <div className="learn-fix">
              <span aria-hidden>✓ </span>
              <Markdown text={m.fix} />
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
