/** Outbound internet hook (EC2: NAT/IGW routes): a reason a machine can't reach the internet, or null. */
import type { SimState } from '../state';

type EgressGate = (m: SimState) => string | null;
const egressGates: EgressGate[] = [];

export function registerEgressGate(g: EgressGate): void {
  if (!egressGates.includes(g)) egressGates.push(g);
}

/** Why the machine can't reach the internet (package mirrors, ...), or null when it can. */
export function internetBlocked(m: SimState): string | null {
  for (const g of egressGates) {
    const r = g(m);
    if (r) return r;
  }
  return null;
}
