/**
 * Switching the active cluster: plain data moves between `state.kube` and `state.kubeClusters`, so
 * the core (validators, exams) can do it without loading the Kubernetes simulator.
 */
import type { SimState } from './state';

/** Make `name` the active context of the host. False when no cluster has that context. */
export function swapContext(state: SimState, name: string): boolean {
  const host = state.context?.host ?? state;
  const ks = host.kube;
  if (ks?.currentContext === name) return true;
  const parked = host.kubeClusters?.[name];
  if (!parked) return false;
  const rest = { ...host.kubeClusters };
  delete rest[name];
  if (ks) rest[ks.currentContext] = ks;
  host.kubeClusters = rest;
  host.kube = parked;
  return true;
}

/** Run `fn` with `name` active (when it exists), then switch back. */
export function onContext<T>(state: SimState, name: string, fn: (found: boolean) => T): T {
  const host = state.context?.host ?? state;
  const before = host.kube?.currentContext;
  const found = swapContext(state, name);
  try {
    return fn(found);
  } finally {
    if (before) swapContext(state, before);
  }
}
