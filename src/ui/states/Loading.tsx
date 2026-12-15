import type { ReactNode } from 'react';

/**
 * Loading (design 10). Nothing shows for the first 300 ms (most loads end before that); then, where a terminal is on
 * its way, its boot log types in one line every 80 ms: what is done (✓) and what is still loading (…). Only true
 * lines: the caller says what is done. Elsewhere, one quiet line. Reduced motion: the lines appear together.
 */
export function TerminalLoading({ done = [], now }: { done?: string[]; now: string }) {
  const lines: [string, boolean][] = [...done.map((d): [string, boolean] => [d, true]), [now, false]];
  return (
    <div className="dq-loading dq-loading--terminal" role="status" aria-busy="true">
      <p className="dq-loading__cap">Loading</p>
      {lines.map(([text, ok], i) => (
        <p key={text} className={ok ? 'dq-loading__line is-done' : 'dq-loading__line'} style={{ animationDelay: `${300 + i * 80}ms` }}>
          {ok ? '✓' : '…'} {text}
        </p>
      ))}
    </div>
  );
}

export function PageLoading({ children = 'Loading…' }: { children?: ReactNode }) {
  return (
    <div className="dq-loading" role="status" aria-busy="true">
      <p className="dq-loading__line">{children}</p>
    </div>
  );
}
