import type { ReactNode } from 'react';
import { CONSOLES, consoleFooter, consoleTitle } from '../config/consoles';

/** The mandatory SIMULATED badge (design: components.md §4–5). */
export function SimulatedBadge() {
  return <span className="sim-badge">Simulated</span>;
}

/** "<name> Console (simulated <product>)" and the badge; `fallback` for something without a console label. */
export function ConsoleTitle({ id, fallback }: { id?: string; fallback?: string }) {
  const label = id ? CONSOLES[id] : undefined;
  const text = label ? consoleTitle(label) : fallback;
  if (!text) return null;
  return (
    <div className="sim-console-title">
      <span>{text}</span>
      <SimulatedBadge />
    </div>
  );
}

/** "Simulation for learning. Not affiliated with <owner>." */
export function ConsoleFooter({ id }: { id: string }) {
  const label = CONSOLES[id];
  return label ? <p className="sim-console-footer">{consoleFooter(label)}</p> : null;
}

/** A simulated console with its title above and its footer below. `id` is the web-app or view id. */
export function SimulatedConsole({ id, children }: { id: string; children: ReactNode }) {
  const label = CONSOLES[id];
  return (
    <section className="sim-console" aria-label={label ? consoleTitle(label) : undefined}>
      <ConsoleTitle id={id} />
      {children}
      <ConsoleFooter id={id} />
    </section>
  );
}
