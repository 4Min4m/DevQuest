/**
 * BIND (named) on a simulated machine: it loads its zones when it starts or reloads (a broken zone fails
 * the start, or keeps the old data on reload), answers `dig @server` / `nslookup NAME server` from those
 * zones only (authoritative, no recursion), and comes with named-checkconf, named-checkzone and rndc.
 */
import { findMachine, reach } from '../machines';
import { registerDnsServer } from '../netsim/resolve';
import type { DnsRecord } from '../netsim/types';
import type { CommandContext, CommandDef } from '../shell/types';
import type { SimState } from '../state';
import { appStart, reloadHooks } from '../systemd/hooks';
import { Vfs } from '../vfs/vfs';
import { NAMED_CONF, parseNamedConf, parseZone, Zone } from './zone';

declare module '../state' {
  interface SimState {
    /** The zones the running named loaded, by name. */
    namedZones?: Record<string, Zone>;
  }
}

const rootVfs = (state: SimState) => new Vfs(state.fs, { name: 'root', groups: ['root'] }, () => state.clock);

/** Load every master zone named.conf declares: the zones, or the log lines named would write. */
export function loadZones(state: SimState): { zones: Record<string, Zone> } | { errors: string[] } {
  const vfs = rootVfs(state);
  const conf = parseNamedConf(vfs);
  if (conf.errors.length) return { errors: [...conf.errors, 'loading configuration: failure', 'exiting (due to fatal error)'] };
  const zones: Record<string, Zone> = {};
  const errors: string[] = [];
  for (const z of conf.zones) {
    if (z.type !== 'master' && z.type !== 'primary') continue;
    const file = z.file as string;
    if (!vfs.exists(file)) {
      errors.push(`zone ${z.name}/IN: loading from master file ${file} failed: file not found`, `zone ${z.name}/IN: not loaded due to errors.`);
      continue;
    }
    const r = parseZone(vfs.readFile(file), z.name, file);
    if (!r.zone) {
      errors.push(...r.errors, `zone ${z.name}/IN: not loaded due to errors.`);
      continue;
    }
    zones[z.name] = r.zone;
  }
  return errors.length ? { errors } : { zones };
}

appStart.named = (state) => {
  const r = loadZones(state);
  if ('errors' in r) return { error: r.errors };
  state.namedZones = r.zones;
  return { ports: [53] };
};

function reload(state: SimState): { msg: string; prio: number }[] {
  const r = loadZones(state);
  if ('errors' in r) return r.errors.map((msg) => ({ msg, prio: 3 }));
  state.namedZones = r.zones;
  return [{ msg: 'reloading configuration succeeded', prio: 6 }, ...Object.values(r.zones).map((z) => ({ msg: `zone ${z.name}/IN: loaded serial ${z.serial}`, prio: 6 }))];
}

reloadHooks.push((state, _unit, exe) => (/\/named$/.test(exe) ? reload(state) : undefined));

const zoneOf = (zones: Record<string, Zone>, name: string): Zone | undefined =>
  Object.values(zones)
    .filter((z) => name === z.name || name.endsWith(`.${z.name}`))
    .sort((a, b) => b.name.length - a.name.length)[0];

// `dig @ns1 name`: a managed machine running named answers from its own zones.
registerDnsServer((state, server) => {
  const m = findMachine(state, server);
  if (!m?.machine) return undefined;
  // DNS queries are UDP: a firewall must allow udp/53.
  const r = reach(state, m, m.machine.ip, 53, undefined, 'udp');
  if (r !== 'ok') return { kind: r };
  const zones = m.namedZones ?? {};
  return {
    kind: 'ok',
    authoritative: (name: string) => !!zoneOf(zones, name),
    records: Object.values(zones).flatMap((z) => z.records) as DnsRecord[],
  };
});

function installed(ctx: CommandContext, name: string): boolean {
  if (ctx.state.systemd?.binaries['/usr/sbin/named']) return true;
  ctx.err(`Command '${name}' not found, but can be installed with:\nsudo apt install bind9-utils\n`);
  return false;
}

export const namedCheckconf: CommandDef = {
  name: 'named-checkconf',
  summary: 'check named.conf syntax (-z also loads every zone)',
  run(ctx) {
    if (!installed(ctx, 'named-checkconf')) return 127;
    const file = ctx.args.find((a) => !a.startsWith('-')) ?? NAMED_CONF;
    const vfs = rootVfs(ctx.state);
    const conf = parseNamedConf(vfs, ctx.resolve(file));
    if (conf.errors.length) {
      ctx.out(conf.errors.join('\n') + '\n');
      return 1;
    }
    if (!ctx.args.includes('-z')) return 0;
    let code = 0;
    for (const z of conf.zones.filter((x) => x.type === 'master' || x.type === 'primary')) {
      const path = z.file as string;
      const r = vfs.exists(path) ? parseZone(vfs.readFile(path), z.name, path) : { errors: [`zone ${z.name}/IN: loading from master file ${path} failed: file not found`] };
      if ('zone' in r && r.zone) ctx.out(`zone ${z.name}/IN: loaded serial ${r.zone.serial}\n`);
      else {
        ctx.out([...r.errors, `zone ${z.name}/IN: not loaded due to errors.`].join('\n') + '\n');
        code = 1;
      }
    }
    return code;
  },
};

export const namedCheckzone: CommandDef = {
  name: 'named-checkzone',
  summary: 'check a zone file: named-checkzone ZONE FILE',
  run(ctx) {
    if (!installed(ctx, 'named-checkzone')) return 127;
    const [zone, file] = ctx.args.filter((a) => !a.startsWith('-'));
    if (!zone || !file) {
      ctx.err('usage: named-checkzone [-djqvD] [-c class] [-f inputformat] [-F outputformat] [-J filename] [-s (full|relative)] [-t directory] [-w directory] [-k (ignore|warn|fail)] [-n (ignore|warn|fail)] [-m (ignore|warn|fail)] [-r (ignore|warn|fail)] [-i (full|full-sibling|local|local-sibling|none)] [-M (ignore|warn|fail)] [-S (ignore|warn|fail)] [-W (ignore|warn)] [-o filename] zonename [ (filename|-) ]\n');
      return 1;
    }
    let text: string;
    try {
      text = ctx.vfs.readFile(ctx.resolve(file));
    } catch {
      ctx.out(`zone ${zone.replace(/\.$/, '')}/IN: loading from master file ${file} failed: file not found\nzone ${zone.replace(/\.$/, '')}/IN: not loaded due to errors.\n`);
      return 1;
    }
    const r = parseZone(text, zone.replace(/\.$/, ''), file);
    if (!r.zone) {
      ctx.out([...r.errors, `zone ${zone.replace(/\.$/, '').toLowerCase()}/IN: not loaded due to errors.`].join('\n') + '\n');
      return 1;
    }
    ctx.out(`zone ${r.zone.name}/IN: loaded serial ${r.zone.serial}\nOK\n`);
    return 0;
  },
};

export const rndc: CommandDef = {
  name: 'rndc',
  summary: 'control the running named: rndc reload, rndc status',
  run(ctx) {
    if (!installed(ctx, 'rndc')) return 127;
    if (ctx.state.user !== 'root') {
      ctx.err("rndc: open: /etc/bind/rndc.key: permission denied\nrndc: could not load rndc configuration\n");
      return 1;
    }
    if (ctx.state.systemd?.units['named.service']?.active !== 'active') {
      ctx.err('rndc: connect failed: 127.0.0.1#953: connection refused\n');
      return 1;
    }
    const [cmd] = ctx.args;
    if (cmd === 'reload') {
      const lines = reload(ctx.state);
      for (const l of lines) ctx.state.systemd?.journal.push({ time: ctx.state.clock, ident: 'named', pid: ctx.state.systemd.units['named.service'].mainPid ?? 1, unit: 'named.service', message: l.msg, priority: l.prio });
      if (lines.some((l) => l.prio === 3)) {
        ctx.err("rndc: 'reload' failed: failure\n");
        return 1;
      }
      ctx.out('server reload successful\n');
      return 0;
    }
    if (cmd === 'status') {
      const zones = Object.keys(ctx.state.namedZones ?? {}).length;
      ctx.out(`version: BIND 9.18.28-0ubuntu0.24.04.1-Ubuntu (Extended Support Version) <id:>\nrunning on ${ctx.state.hostname}: Linux x86_64\nnumber of zones: ${zones} (0 automatic)\nrecursive clients: 0/900/1000\nserver is up and running\n`);
      return 0;
    }
    ctx.err(`opsipelago: rndc supports 'reload' and 'status' (got '${cmd ?? ''}')\n`);
    return 1;
  },
};

export const bindCommands: CommandDef[] = [namedCheckconf, namedCheckzone, rndc];
