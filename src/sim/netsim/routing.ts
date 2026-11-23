/**
 * Routed networks (opt-in: a host whose `net.routes` is set). Each host — the workstation and every
 * machine — has links, addresses and a routing table. A packet from one host to another follows the
 * longest matching route hop by hop; routers in between must have net.ipv4.ip_forward=1, and the reply
 * needs a route back. Without routing tables everything stays reachable, as in the simple model.
 */
import type { SimState } from '../state';
import { Vfs } from '../vfs/vfs';
import type { NetState, Route } from './types';

export const ipToInt = (ip: string) => ip.split('.').reduce((n, o) => (n << 8) + (Number(o) & 255), 0) >>> 0;
export const intToIp = (n: number) => [24, 16, 8, 0].map((s) => (n >>> s) & 255).join('.');
const mask = (prefix: number) => (prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0);
export const inSubnet = (ip: string, net: string, prefix: number) => ((ipToInt(ip) & mask(prefix)) >>> 0) === ((ipToInt(net) & mask(prefix)) >>> 0);
export const networkOf = (ip: string, prefix: number) => `${intToIp((ipToInt(ip) & mask(prefix)) >>> 0)}/${prefix}`;

export function parseCidr(s: string): { ip: string; prefix: number } | null {
  if (s === 'default') return { ip: '0.0.0.0', prefix: 0 };
  const m = /^(\d{1,3}(?:\.\d{1,3}){3})(?:\/(\d{1,2}))?$/.exec(s);
  if (!m || m[1].split('.').some((o) => Number(o) > 255)) return null;
  const prefix = m[2] === undefined ? 32 : Number(m[2]);
  return prefix > 32 ? null : { ip: m[1], prefix };
}

export const isRouted = (net: NetState | undefined): net is NetState & { routes: Route[] } => !!net?.routes;

/** Links of a host: explicit in routed networks, otherwise every interface (up). */
export function linksOf(net: NetState): { name: string; up: boolean; mac: string }[] {
  if (net.links) return net.links;
  return [...new Set(net.interfaces.map((i) => i.name))].map((name) => ({ name, up: true, mac: net.interfaces.find((i) => i.name === name)?.mac ?? '02:00:00:00:00:01' }));
}

export const linkUp = (net: NetState, dev: string) => linksOf(net).some((l) => l.name === dev && l.up);

/** Addresses on links that are up. */
export const liveAddresses = (net: NetState) => net.interfaces.filter((a) => a.name === 'lo' || linkUp(net, a.name));

/** The connected routes (one per address network on an up link) and the static ones. */
export function routeTable(net: NetState): (Route & { src?: string; kernel?: boolean })[] {
  const connected = liveAddresses(net)
    .filter((a) => a.name !== 'lo')
    .map((a) => ({ to: networkOf(a.ip, a.prefix), dev: a.name, kernel: true, src: a.ip }));
  const unique = connected.filter((r, i) => connected.findIndex((x) => x.to === r.to && x.dev === r.dev) === i);
  return [...unique, ...(net.routes ?? []).filter((r) => linkUp(net, r.dev))];
}

/** Longest-prefix match (lower metric wins a tie). */
export function lookup(net: NetState, dst: string): (Route & { src?: string; kernel?: boolean }) | undefined {
  let best: (Route & { src?: string; kernel?: boolean }) | undefined;
  let bestLen = -1;
  for (const r of routeTable(net)) {
    const c = parseCidr(r.to);
    if (!c || !inSubnet(dst, c.ip, c.prefix)) continue;
    if (c.prefix > bestLen || (c.prefix === bestLen && (r.metric ?? 0) < (best?.metric ?? 0))) {
      best = r;
      bestLen = c.prefix;
    }
  }
  return best;
}

/** The source address a host uses for a destination. */
export function sourceFor(net: NetState, dst: string): string | undefined {
  const r = lookup(net, dst);
  if (!r) return undefined;
  return r.src ?? liveAddresses(net).find((a) => a.name === r.dev)?.ip;
}

const hostsOf = (world: SimState): SimState[] => [world, ...Object.values(world.machines ?? {})];

const owns = (h: SimState, ip: string) => ip.startsWith('127.') || (!!h.net && liveAddresses(h.net).some((a) => a.ip === ip)) || (!h.net?.routes && h.machine?.ip === ip);

/** The sysctl value of a host (from /proc/sys), or its default. */
export function sysctlValue(h: SimState, key: string, fallback: string): string {
  try {
    return new Vfs(h.fs, { name: 'root', groups: ['root'] }).readFile(`/proc/sys/${key.replace(/\./g, '/')}`).trim();
  } catch {
    return fallback;
  }
}

/** Follow routes from `src` towards `dst`: 'ok', 'unreachable' (the source has no route) or 'timeout'. */
function forward(world: SimState, src: SimState, dst: string): 'ok' | 'unreachable' | 'timeout' {
  let host = src;
  for (let hop = 0; hop < 16; hop++) {
    if (owns(host, dst)) return 'ok';
    if (!host.net || !isRouted(host.net)) return hop === 0 ? 'ok' : 'ok';
    const r = lookup(host.net, dst);
    if (!r) return hop === 0 ? 'unreachable' : 'timeout';
    const next = r.via ?? dst;
    // The next hop must sit on the link the route leaves through.
    const out = liveAddresses(host.net).find((a) => a.name === r.dev);
    const neighbour = hostsOf(world).find((h) => h !== host && h.net && liveAddresses(h.net).some((a) => a.ip === next && (!out || inSubnet(next, out.ip, out.prefix))));
    if (!neighbour) return 'timeout';
    if (owns(neighbour, dst)) return 'ok';
    if (sysctlValue(neighbour, 'net.ipv4.ip_forward', '0') !== '1') return 'timeout';
    host = neighbour;
  }
  return 'timeout';
}

/** Can `src` (a host of `world`) talk to `dst` and hear back? */
export function pathBetween(world: SimState, src: SimState, dst: string): 'ok' | 'unreachable' | 'timeout' {
  if (!isRouted(world.net) && !isRouted(src.net)) return 'ok';
  const there = forward(world, src, dst);
  if (there !== 'ok') return there;
  const target = hostsOf(world).find((h) => owns(h, dst));
  if (!target || target === src) return 'ok';
  const back = src.net ? sourceFor(src.net, dst) : undefined;
  if (!back) return 'ok';
  return forward(world, target, back) === 'ok' ? 'ok' : 'timeout';
}

/** The host of `world` that has this address (machine, workstation), if any. */
export const hostWithIp = (world: SimState, ip: string) => hostsOf(world).find((h) => owns(h, ip));
