import type { ReactNode } from 'react';

/** An empty state (design 10, "Expedition log"): a dashed island with a caption, what is missing, one way forward. */
export function EmptyState({ cap, title, children, action }: { cap: string; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <section className="dq-state dq-state--empty">
      <div className="dq-state__island" aria-hidden="true">
        {cap}
      </div>
      <h2 className="dq-state__title">{title}</h2>
      {children && <p className="dq-state__text">{children}</p>}
      {action && <div className="dq-state__actions">{action}</div>}
    </section>
  );
}
