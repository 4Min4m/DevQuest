/**
 * `ip` (iproute2): addresses, links and routes. In the simple network model the old read-only views
 * stay as they were; the first change turns the host's network into a routed one (see routing.ts).
 */
import type { CommandContext, CommandDef } from '../shell/types';
import type { NetState, Route } from './types';
import { inSubnet, intToIp, ipToInt, isRouted, linksOf, liveAddresses, lookup, networkOf, parseCidr, routeTable } from './routing';

class IpError extends Error {
  constructor(
    message: string,
    public code = 2,
  ) {
    super(message);
  }
}

const hex = (n: number) => (n & 255).toString(16).padStart(2, '0');
const macFor = (name: string) => `02:42:0a:00:${hex([...name].reduce((s, c) => s + c.charCodeAt(0), 0))}:${hex(name.length * 7)}`;

/** Make the host's network routed (links explicit, the default route kept) before changing it. */
export function ensureRouted(net: NetState): NetState & { routes: Route[] } {
  if (!net.links) net.links = linksOf(net).map((l) => ({ ...l, mac: l.mac ?? macFor(l.name) }));
  if (!net.routes) {
    const eth = net.interfaces.find((i) => i.name !== 'lo');
    net.routes = eth && net.gateway ? [{ to: 'default', via: net.gateway, dev: eth.name, proto: 'dhcp', metric: 100 }] : [];
  }
  return net as NetState & { routes: Route[] };
}

const broadcast = (ip: string, prefix: number) => intToIp((ipToInt(ip) | (prefix === 32 ? 0 : (~0 >>> prefix))) >>> 0);

function flags(net: NetState, name: string): { flags: string; state: string; qdisc: string } {
  if (name === 'lo') return { flags: 'LOOPBACK,UP,LOWER_UP', state: 'UNKNOWN', qdisc: 'noqueue' };
  const up = linksOf(net).find((l) => l.name === name)?.up;
  return up ? { flags: 'BROADCAST,MULTICAST,UP,LOWER_UP', state: 'UP', qdisc: 'mq' } : { flags: 'BROADCAST,MULTICAST', state: 'DOWN', qdisc: 'noop' };
}

function showAddr(ctx: CommandContext, net: NetState, brief: boolean, only?: string): void {
  const links = linksOf(net);
  if (only && !links.some((l) => l.name === only)) throw new IpError(`Device "${only}" does not exist.`, 1);
  links.forEach((l, i) => {
    if (only && l.name !== only) return;
    const f = flags(net, l.name);
    const addrs = net.interfaces.filter((a) => a.name === l.name);
    if (brief) {
      ctx.out(`${l.name.padEnd(17)}${f.state.padEnd(15)}${addrs.map((a) => `${a.ip}/${a.prefix} `).join('')}\n`);
      return;
    }
    const lo = l.name === 'lo';
    ctx.out(`${i + 1}: ${l.name}: <${f.flags}> mtu ${lo ? 65536 : 1500} qdisc ${f.qdisc} state ${f.state} group default qlen 1000\n`);
    ctx.out(`    link/${lo ? 'loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00' : `ether ${l.mac} brd ff:ff:ff:ff:ff:ff`}\n`);
    for (const a of addrs) {
      const brd = lo || a.prefix >= 31 ? '' : ` brd ${broadcast(a.ip, a.prefix)}`;
      ctx.out(`    inet ${a.ip}/${a.prefix}${brd} scope ${lo ? 'host' : 'global'} ${a.name}\n       valid_lft forever preferred_lft forever\n`);
    }
  });
}

function showLink(ctx: CommandContext, net: NetState, brief: boolean, only?: string): void {
  const links = linksOf(net);
  if (only && !links.some((l) => l.name === only)) throw new IpError(`Device "${only}" does not exist.`, 1);
  links.forEach((l, i) => {
    if (only && l.name !== only) return;
    const f = flags(net, l.name);
    const lo = l.name === 'lo';
    if (brief) {
      ctx.out(`${l.name.padEnd(17)}${f.state.padEnd(15)}${(lo ? '00:00:00:00:00:00' : l.mac).padEnd(18)}<${f.flags}> \n`);
      return;
    }
    ctx.out(`${i + 1}: ${l.name}: <${f.flags}> mtu ${lo ? 65536 : 1500} qdisc ${f.qdisc} state ${f.state} mode DEFAULT group default qlen 1000\n`);
    ctx.out(`    link/${lo ? 'loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00' : `ether ${l.mac} brd ff:ff:ff:ff:ff:ff`}\n`);
  });
}

function routeLine(r: Route & { src?: string; kernel?: boolean }): string {
  if (r.kernel) return `${r.to} dev ${r.dev} proto kernel scope link src ${r.src}`;
  return `${r.to}${r.via ? ` via ${r.via}` : ''} dev ${r.dev}${r.proto ? ` proto ${r.proto}` : ''}${r.via ? '' : ' scope link'}${r.metric !== undefined ? ` metric ${r.metric}` : ''}`;
}

function showRoutes(ctx: CommandContext, net: NetState): void {
  if (!isRouted(net)) {
    // The simple model: the DHCP default route and the connected network.
    const eth = net.interfaces.find((i) => i.name !== 'lo');
    if (eth) ctx.out(`default via ${net.gateway} dev ${eth.name} proto dhcp src ${eth.ip} metric 100\n${networkOf(eth.ip, eth.prefix)} dev ${eth.name} proto kernel scope link src ${eth.ip} metric 100\n`);
    return;
  }
  const rank = (r: Route) => (r.to === 'default' ? -1 : ipToInt(parseCidr(r.to)!.ip));
  for (const r of [...routeTable(net)].sort((a, b) => rank(a) - rank(b) || (a.metric ?? 0) - (b.metric ?? 0))) ctx.out(routeLine(r) + '\n');
}

/** `ip route add|del|replace TO [via GW] [dev DEV] [metric N] [proto P]` */
function parseRoute(args: string[]): { to: string; via?: string; dev?: string; metric?: number; proto?: Route['proto'] } {
  const out: { to?: string; via?: string; dev?: string; metric?: number; proto?: Route['proto'] } = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === 'via') out.via = args[++i];
    else if (a === 'dev') out.dev = args[++i];
    else if (a === 'metric' || a === 'preference') out.metric = Number(args[++i]);
    else if (a === 'proto') out.proto = args[++i] as Route['proto'];
    else if (a === 'scope' || a === 'src' || a === 'table') i++;
    else if (out.to === undefined) out.to = a;
    else throw new IpError(`Error: either "to" is duplicate, or "${a}" is a garbage.`, 1);
  }
  if (!out.to) throw new IpError('Error: either "to" is duplicate, or "dev" is a garbage.', 1);
  return out as { to: string };
}

function normaliseDst(to: string): string {
  if (to === 'default' || to === '0.0.0.0/0') return 'default';
  const c = parseCidr(to);
  if (!c) throw new IpError(`Error: any valid prefix is expected rather than "${to}".`, 1);
  if (networkOf(c.ip, c.prefix) !== `${c.ip}/${c.prefix}`) throw new IpError('Error: Invalid prefix for given prefix length.');
  return c.prefix === 32 ? c.ip : `${c.ip}/${c.prefix}`;
}

function changeRoute(net: NetState & { routes: Route[] }, op: string, args: string[]): void {
  const r = parseRoute(args);
  const to = normaliseDst(r.to);
  const links = linksOf(net);
  if (r.dev && !links.some((l) => l.name === r.dev)) throw new IpError(`Cannot find device "${r.dev}"`, 1);
  const same = (x: Route) => x.to === to && (r.via === undefined || x.via === r.via) && (r.dev === undefined || x.dev === r.dev) && (r.metric === undefined || (x.metric ?? 0) === r.metric);
  if (op === 'del' || op === 'delete') {
    const i = net.routes.findIndex(same);
    if (i < 0) throw new IpError('RTNETLINK answers: No such process');
    net.routes.splice(i, 1);
    return;
  }
  let dev = r.dev;
  if (r.via) {
    if (!parseCidr(r.via) || r.via.includes('/')) throw new IpError(`Error: inet address is expected rather than "${r.via}".`, 1);
    const onLink = liveAddresses(net).find((a) => a.name !== 'lo' && (!dev || a.name === dev) && inSubnet(r.via!, a.ip, a.prefix));
    if (!onLink) {
      if (dev && !links.find((l) => l.name === dev)?.up) throw new IpError('Error: Nexthop device is not up.');
      throw new IpError('Error: Nexthop has invalid gateway.');
    }
    dev = onLink.name;
  } else if (!dev) throw new IpError('Error: Device for nexthop is not up.');
  else if (!links.find((l) => l.name === dev)?.up) throw new IpError('Error: Nexthop device is not up.');
  const route: Route = { to, ...(r.via ? { via: r.via } : {}), dev: dev!, ...(r.proto ? { proto: r.proto } : {}), ...(r.metric !== undefined ? { metric: r.metric } : {}) };
  const existing = net.routes.findIndex((x) => x.to === to && (x.metric ?? 0) === (r.metric ?? 0));
  if (op === 'add' || op === 'a') {
    if (existing >= 0) throw new IpError('RTNETLINK answers: File exists');
    net.routes.push(route);
  } else if (op === 'replace' || op === 'change') {
    if (existing >= 0) net.routes[existing] = route;
    else if (op === 'change') throw new IpError('RTNETLINK answers: No such file or directory');
    else net.routes.push(route);
  } else throw new IpError(`Command "${op}" is unknown, try "ip route help".`, 1);
}

/** The kernel drops static routes that no longer have a usable next hop. */
function pruneRoutes(net: NetState & { routes: Route[] }): void {
  net.routes = net.routes.filter((r) => {
    if (!linksOf(net).find((l) => l.name === r.dev)?.up) return false;
    if (!r.via) return true;
    return liveAddresses(net).some((a) => a.name === r.dev && inSubnet(r.via!, a.ip, a.prefix));
  });
}

function changeAddr(net: NetState & { routes: Route[] }, op: string, args: string[]): void {
  if (op === 'flush') {
    const dev = args[args.indexOf('dev') + 1] ?? args[0];
    if (!linksOf(net).some((l) => l.name === dev)) throw new IpError(`Device "${dev}" does not exist.`, 1);
    net.interfaces = net.interfaces.filter((a) => a.name !== dev);
    pruneRoutes(net);
    return;
  }
  const cidr = args.find((a, i) => i === 0 || (args[i - 1] !== 'dev' && args[i - 1] !== 'label' && args[i - 1] !== 'broadcast' && args[i - 1] !== 'brd' && /\d/.test(a)));
  const dev = args[args.indexOf('dev') + 1];
  if (!cidr) throw new IpError('Not enough information: "dev" argument is required.', 1);
  const c = parseCidr(cidr);
  if (!c) throw new IpError(`Error: any valid prefix is expected rather than "${cidr}".`, 1);
  if (args.indexOf('dev') < 0 || !dev) throw new IpError('Not enough information: "dev" argument is required.', 1);
  if (!linksOf(net).some((l) => l.name === dev)) throw new IpError(`Cannot find device "${dev}"`, 1);
  const i = net.interfaces.findIndex((a) => a.name === dev && a.ip === c.ip && a.prefix === c.prefix);
  if (op === 'add' || op === 'a') {
    if (i >= 0 || net.interfaces.some((a) => a.name === dev && a.ip === c.ip)) throw new IpError('RTNETLINK answers: File exists');
    const mac = linksOf(net).find((l) => l.name === dev)?.mac;
    net.interfaces.push({ name: dev, ip: c.ip, prefix: c.prefix, ...(mac ? { mac } : {}) });
    return;
  }
  if (op === 'del' || op === 'delete') {
    if (i < 0) throw new IpError('RTNETLINK answers: Cannot assign requested address');
    net.interfaces.splice(i, 1);
    pruneRoutes(net);
    return;
  }
  throw new IpError(`Command "${op}" is unknown, try "ip address help".`, 1);
}

function changeLink(net: NetState & { routes: Route[] }, args: string[]): void {
  const rest = args[0] === 'dev' ? args.slice(1) : args;
  const [dev, ...opts] = rest;
  const link = net.links!.find((l) => l.name === dev);
  if (!link) throw new IpError(`Cannot find device "${dev ?? ''}"`, 1);
  if (opts.includes('up')) link.up = true;
  else if (opts.includes('down')) {
    link.up = false;
    pruneRoutes(net);
  } else throw new IpError(`opsipelago: ip link set supports up and down`, 1);
}

export const ip: CommandDef = {
  name: 'ip',
  summary: 'show and change addresses, links and routes (ip addr | link | route)',
  run(ctx) {
    const net = ctx.state.net;
    if (!net) return 1;
    const args = [...ctx.args];
    let brief = false;
    while (args[0]?.startsWith('-')) {
      const o = args.shift()!;
      if (o === '-br' || o === '-brief') brief = true;
      else if (['-4', '-c', '-color', '-d', '-s', '-o', '-oneline'].includes(o) || o.startsWith('-c')) continue;
      else {
        ctx.err(`Option "${o}" is unknown, try "ip -help".\n`);
        return 255;
      }
    }
    const [obj, verb, ...rest] = args;
    const is = (word: string | undefined, full: string) => !!word && full.startsWith(word);
    const change = (fn: (n: NetState & { routes: Route[] }) => void) => {
      if (ctx.state.user !== 'root') throw new IpError('RTNETLINK answers: Operation not permitted');
      fn(ensureRouted(net));
    };
    try {
      if (!obj) {
        ctx.err('Usage: ip [ OPTIONS ] OBJECT { COMMAND | help }\nwhere  OBJECT := { address | link | route | neigh | ... }\n');
        return 255;
      }
      if (is(obj, 'address')) {
        if (!verb || is(verb, 'show') || is(verb, 'list')) showAddr(ctx, net, brief, rest[0] === 'dev' ? rest[1] : rest[0]);
        else change((n) => changeAddr(n, verb, rest));
        return 0;
      }
      if (is(obj, 'link')) {
        if (!verb || is(verb, 'show') || is(verb, 'list')) showLink(ctx, net, brief, rest[0] === 'dev' ? rest[1] : rest[0]);
        else if (verb === 'set') change((n) => changeLink(n, rest));
        else throw new IpError(`opsipelago: ip link ${verb} is not simulated (show, set DEV up|down)`, 1);
        return 0;
      }
      if (is(obj, 'route')) {
        if (!verb || is(verb, 'show') || is(verb, 'list')) showRoutes(ctx, net);
        else if (verb === 'get') {
          const dst = rest[0];
          if (!dst || !parseCidr(dst)) throw new IpError(`Error: any valid address is expected rather than "${dst ?? ''}".`, 1);
          if (!isRouted(net)) {
            const eth = net.interfaces.find((i) => i.name !== 'lo')!;
            const local = inSubnet(dst, eth.ip, eth.prefix);
            ctx.out(`${dst} ${local ? '' : `via ${net.gateway} `}dev ${eth.name} src ${eth.ip} uid ${ctx.state.user === 'root' ? 0 : 1000} \n    cache \n`);
            return 0;
          }
          const r = lookup(net, dst);
          if (!r) throw new IpError('RTNETLINK answers: Network is unreachable');
          const src = r.src ?? liveAddresses(net).find((a) => a.name === r.dev)?.ip;
          ctx.out(`${dst} ${r.via ? `via ${r.via} ` : ''}dev ${r.dev} src ${src} uid ${ctx.state.user === 'root' ? 0 : 1000} \n    cache \n`);
        } else change((n) => changeRoute(n, verb, rest));
        return 0;
      }
      throw new IpError(`opsipelago: ip ${obj} is not simulated (address, link, route)`, 1);
    } catch (e) {
      if (!(e instanceof IpError)) throw e;
      ctx.err(e.message + '\n');
      return e.code;
    }
  },
};
