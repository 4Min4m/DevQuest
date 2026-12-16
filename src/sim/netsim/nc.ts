/** `nc -z`: is a TCP (or UDP) port open? The usual "can I reach the database from here?" check. */
import { findMachine, reach, worldOf } from '../machines';
import type { CommandDef } from '../shell/types';
import type { SimState } from '../state';
import { listeners } from './commands';
import { isLocalIp, remoteFor, resolveHost } from './resolve';

const SERVICE_NAMES: Record<number, string> = { 22: 'ssh', 25: 'smtp', 53: 'domain', 80: 'http', 443: 'https', 3306: 'mysql', 5432: 'postgresql', 6379: 'redis', 8080: 'http-alt', 9092: 'XmlIpcRegSvc' };

type Verdict = 'ok' | 'timeout' | 'refused';

/** Where `host:port` leads from this machine. */
export function probe(state: SimState, host: string, port: number, proto: 'tcp' | 'udp'): { ip: string; verdict: Verdict } | null {
  const world = state.machines ? state : worldOf(state);
  // Managed machines share the lab network's DNS (as psql and nginx on them do).
  const ip = host === state.hostname ? '127.0.1.1' : resolveHost(state, host) ?? (world ? resolveHost(world, host) : null);
  if (!ip) return null;
  if (isLocalIp(state, ip)) {
    const open = listeners(state).some((l) => l.proto === proto && l.port === port && (l.addr === '0.0.0.0' || l.addr === ip || (ip.startsWith('127.') && l.addr.startsWith('127.'))));
    return { ip, verdict: open ? 'ok' : 'refused' };
  }
  const m = world ? findMachine(world, ip) : undefined;
  if (m && world) return { ip, verdict: reach(world, m, ip, port, state.machine?.ip, proto) };
  const remote = remoteFor(world ?? state, ip);
  if (!remote || !remote.up) return { ip, verdict: 'timeout' };
  return { ip, verdict: remote.services[port] ? 'ok' : 'refused' };
}

export const nc: CommandDef = {
  name: 'nc',
  summary: 'netcat: check whether a port is open (nc -zv host port)',
  run(ctx) {
    const flags = new Set<string>();
    const rest: string[] = [];
    for (let i = 0; i < ctx.args.length; i++) {
      const a = ctx.args[i];
      if (a === '-w' || a === '-W' || a === '-i') {
        i++;
        continue;
      }
      if (/^-[a-zA-Z0-9]+$/.test(a)) for (const f of a.slice(1)) flags.add(f);
      else rest.push(a);
    }
    if (flags.has('l')) {
      ctx.err('opsipelago: nc -l (listening) is not simulated; run a real service instead (python3 -m http.server, systemctl start ...)\n');
      return 1;
    }
    if (!flags.has('z')) {
      ctx.err('opsipelago: nc without -z (sending data) is not simulated; use nc -zv host port to check a port, or curl for HTTP\n');
      return 1;
    }
    const [host, portsArg] = rest;
    if (!host || !portsArg) {
      ctx.err('usage: nc [-46CDdFhklNnrStUuvZz] [-I length] [-i interval] [-M ttl]\n\t  [-m minttl] [-O length] [-P proxy_username] [-p source_port]\n\t  [-q seconds] [-s sourceaddr] [-T keyword] [-V rtable] [-W recvlimit]\n\t  [-w timeout] [-X proxy_protocol] [-x proxy_address[:port]]\n\t  [destination] [port]\n');
      return 1;
    }
    const range = /^(\d+)(?:-(\d+))?$/.exec(portsArg);
    if (!range) {
      ctx.err(`nc: port range not valid\n`);
      return 1;
    }
    const from = Number(range[1]);
    const to = Number(range[2] ?? range[1]);
    const proto = flags.has('u') ? 'udp' : 'tcp';
    const verbose = flags.has('v');
    let code = 1;
    for (let port = from; port <= to && port - from < 1024; port++) {
      const r = probe(ctx.state, host, port, proto);
      if (!r) {
        ctx.err(`nc: getaddrinfo for host "${host}" port ${port}: ${flags.has('n') ? 'Name or service not known' : 'Temporary failure in name resolution'}\n`);
        return 1;
      }
      const label = host === r.ip ? host : `${host} (${r.ip})`;
      if (r.verdict === 'ok') {
        code = 0;
        if (verbose) ctx.err(`Connection to ${label} ${port} port [${proto}/${SERVICE_NAMES[port] ?? '*'}] succeeded!\n`);
      } else if (verbose) {
        ctx.err(r.verdict === 'timeout' ? `nc: connect to ${label} port ${port} (${proto}) timed out: Operation now in progress\n` : `nc: connect to ${label} port ${port} (${proto}) failed: Connection refused\n`);
      }
    }
    return code;
  },
};
