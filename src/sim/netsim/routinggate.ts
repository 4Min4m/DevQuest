/** Routed networks decide whether a connection to a machine gets there and back (see routing.ts). */
import { registerMachineGate, worldOf } from '../machines';
import type { SimState } from '../state';
import { hostWithIp, isRouted, pathBetween } from './routing';

registerMachineGate((state, m, _port, _via, from, _proto, ip) => {
  const world = worldOf(state) ?? state;
  if (!isRouted(world.net) && !isRouted(m.net)) return null;
  const src: SimState | undefined = from ? hostWithIp(world, from) : state;
  if (!src) return null;
  const dst = ip ?? m.machine?.ip;
  if (!dst) return null;
  return pathBetween(world, src, dst) === 'ok' ? null : 'timeout';
});
