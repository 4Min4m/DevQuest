import { ReactNode, useId } from 'react';
import { CONSOLES, consoleFooter, consoleTitle } from '../../config/consoles';
import { Button } from './Button';
import { cx } from './cx';
import { SimBadge } from './Terminal';

/**
 * components.md §5: the simulated console panel's own visual language (never a vendor's look). The title always
 * comes from config/consoles.ts ("Cluster Console (simulated Kubernetes)"); its controls run the equivalent
 * command, which the terminal echoes. Where it sits (400 px column, drawer, tab) is the mission layout's business.
 */
export function ConsolePanel({ id, tabs, children, className }: { id: string; tabs?: ReactNode; children: ReactNode; className?: string }) {
  const label = CONSOLES[id];
  if (!label) throw new Error(`no console label for "${id}" (add it to src/config/consoles.ts)`);
  const title = consoleTitle(label);
  return (
    <section className={cx('dq-console', className)} aria-label={title}>
      {tabs}
      <div className="dq-console__title">
        {/* The panel's heading, so its resource cards (h3) sit under it in the outline. */}
        <h2 className="dq-console__name">{title}</h2>
        <SimBadge on="page" />
      </div>
      {children}
      <p className="dq-console__footer">{consoleFooter(label)}</p>
    </section>
  );
}

export type ResourceStatus = 'ready' | 'pending' | 'failed';

/** A resource (deployment/web) with its status chip on the right. */
export function ResourceCard({ title, status, statusText, children }: { title: string; status: ResourceStatus; statusText: string; children?: ReactNode }) {
  return (
    <article className="dq-resource">
      <header className="dq-resource__head">
        <h3 className="dq-resource__title">{title}</h3>
        <span className={`dq-chip dq-chip--${status}`}>{statusText}</span>
      </header>
      {children}
    </article>
  );
}

export type PodState = 'Running' | 'Pending' | 'Terminating' | 'empty';

/** One pod, or an empty replica slot. The state is in the text too, not only the colour. */
export function PodTile({ name, state }: { name?: string; state: PodState }) {
  return (
    <div className={`dq-pod dq-pod--${state.toLowerCase()}`} role="listitem">
      {state === 'empty' ? (
        'empty slot'
      ) : (
        <>
          <span className="dq-pod__name">{name}</span>
          <span className="dq-pod__state">{state}</span>
        </>
      )}
    </div>
  );
}

export function PodGrid({ pods, label = 'Pods' }: { pods: { name?: string; state: PodState }[]; label?: string }) {
  return (
    <div className="dq-pods" role="list" aria-label={label}>
      {pods.map((p, i) => (
        <PodTile key={p.name ?? `slot-${i}`} {...p} />
      ))}
    </div>
  );
}

/** "Replicas − 2 +": each click runs the command (`kubectl scale ...`), shown in the terminal. */
export function ReplicaControl({ value, min = 0, max = 10, onChange, note = 'clicks run kubectl too' }: { value: number; min?: number; max?: number; onChange: (n: number) => void; note?: string }) {
  const labelId = useId();
  return (
    <div className="dq-replicas">
      <span className="dq-replicas__label" id={labelId}>
        Replicas
      </span>
      <Button variant="ghost" size="sm" aria-label="Decrease replicas" disabled={value <= min} onClick={() => onChange(value - 1)}>
        −
      </Button>
      <output className="dq-replicas__value" aria-labelledby={labelId} aria-live="polite">
        {value}
      </output>
      <Button variant="ghost" size="sm" aria-label="Increase replicas" disabled={value >= max} onClick={() => onChange(value + 1)}>
        +
      </Button>
      {note && <span className="dq-replicas__note">{note}</span>}
    </div>
  );
}

export const MAX_EVENTS = 3;
/** The events the list shows: the newest three, oldest first (newest last). */
export const visibleEvents = <T,>(events: T[], max = MAX_EVENTS): T[] => events.slice(-max);

export function EventList({ events }: { events: { time: string; text: string }[] }) {
  const shown = visibleEvents(events);
  return (
    <section className="dq-events" aria-label="Events">
      <h4 className="dq-events__title">Events</h4>
      {shown.length ? (
        <ol className="dq-events__list">
          {shown.map((e, i) => (
            <li key={`${e.time}-${i}`}>
              <time>{e.time}</time> · {e.text}
            </li>
          ))}
        </ol>
      ) : (
        <p className="dq-events__none">No events yet.</p>
      )}
    </section>
  );
}
