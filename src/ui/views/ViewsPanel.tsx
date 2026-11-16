import { useState } from 'react';
import type { SimState } from '../../sim/state';
import { viewsFor } from '../../sim/views';
import { Chart } from './Chart';
import { Topology } from './Topology';

interface Props {
  state: SimState;
  /** Changes after every command: the views are recomputed from the state. */
  tick: number;
}

/** Buttons for the views this machine has something to show for, and the open view above the terminal. */
export function ViewsPanel({ state, tick }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const views = viewsFor(state);
  if (!views.length) return null;
  const view = views.find((v) => v.id === open);
  return (
    <div className={`views${view ? ' open' : ''}`}>
      <div className="views-bar" role="toolbar" aria-label="Views">
        <span className="muted">Views</span>
        {views.map((v) => (
          <button key={v.id} aria-pressed={open === v.id} className={open === v.id ? 'active' : ''} onClick={() => setOpen(open === v.id ? null : v.id)}>
            <span aria-hidden>{v.icon}</span> {v.title}
          </button>
        ))}
        {view && (
          <button className="views-close" onClick={() => setOpen(null)} aria-label="Close the view">
            ✕
          </button>
        )}
      </div>
      {view && (
        <div className="views-body">{view.kind === 'chart' ? <Chart view={view} state={state} tick={tick} /> : <Topology key={tick} sections={view.build(state)} />}</div>
      )}
    </div>
  );
}
