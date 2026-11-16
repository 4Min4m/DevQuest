import type { SimState } from '../sim/state';

/** A managed machine by name: its state.machines key, its hostname, or an EC2 instance's Name tag. */
export function hostState(state: SimState, host: string): SimState | undefined {
  const ms = state.machines ?? {};
  if (ms[host]) return ms[host];
  const byName = Object.values(ms).find((m) => m.hostname === host);
  if (byName) return byName;
  const inst = state.aws?.instances.find((i) => i.tags.Name === host && i.state !== 'terminated');
  return inst ? ms[inst.machine] : undefined;
}
