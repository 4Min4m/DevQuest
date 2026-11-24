import { Markdown } from '../Markdown';

/** The reference solution shown step by step to a stuck learner (missions, notebooks, capstone stages). */
export function Walkthrough({ steps, explain, note, stepLabel }: { steps: string[]; explain?: string; note: string; stepLabel?: string }) {
  return (
    <div className="walkthrough" aria-label="Walkthrough">
      <h3>🧭 Walkthrough</h3>
      <p className="stats">{note}</p>
      <ol>
        {steps.map((step, i) => (
          <li key={i} aria-label={stepLabel ? `${stepLabel} ${i + 1}` : undefined}>
            <pre>
              <code>{step.replace(/\n$/, '')}</code>
            </pre>
          </li>
        ))}
      </ol>
      {explain && (
        <>
          <h4>Why it works</h4>
          <Markdown text={explain} />
        </>
      )}
    </div>
  );
}
