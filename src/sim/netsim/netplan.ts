/**
 * netplan: the persistent network configuration of Ubuntu (/etc/netplan/*.yaml). `netplan apply` makes
 * the running network match the files (addresses, routes, link state); `netplan get` shows the merged
 * configuration. What `ip` changes is lost at the next boot; what netplan applies is not.
 */
import { parse as parseYaml, stringify } from 'yaml';
import type { CommandContext, CommandDef } from '../shell/types';
import { ensureRouted } from './ipcmd';
import { parseCidr } from './routing';
import type { NetState, Route } from './types';

const DIR = '/etc/netplan';

interface Ethernet {
  dhcp4?: boolean;
  addresses?: string[];
  routes?: { to: string; via?: string; metric?: number }[];
  'gateway4'?: string;
  nameservers?: { addresses?: string[]; search?: string[] };
}

/** The netplan file describing a host's current configuration (for new machines). */
export function netplanYaml(net: NetState): string {
  const ethernets: Record<string, Ethernet> = {};
  for (const l of net.links ?? []) {
    if (l.name === 'lo') continue;
    const addrs = net.interfaces.filter((a) => a.name === l.name).map((a) => `${a.ip}/${a.prefix}`);
    const routes = (net.routes ?? []).filter((r) => r.dev === l.name).map((r) => ({ to: r.to, ...(r.via ? { via: r.via } : {}) }));
    ethernets[l.name] = { dhcp4: false, ...(addrs.length ? { addresses: addrs } : {}), ...(routes.length ? { routes } : {}) };
  }
  return stringify({ network: { version: 2, ethernets } });
}

function mergedConfig(ctx: CommandContext): { ethernets: Record<string, Ethernet>; error?: string; warnings: string[] } {
  const ethernets: Record<string, Ethernet> = {};
  const warnings: string[] = [];
  let files: string[] = [];
  try {
    files = ctx.vfs.readdir(DIR).filter((f) => f.endsWith('.yaml')).sort();
  } catch {
    files = [];
  }
  for (const f of files) {
    const path = `${DIR}/${f}`;
    let text: string;
    try {
      text = ctx.vfs.readFile(path);
    } catch {
      return { ethernets, warnings, error: `Permission denied: '${path}'` };
    }
    try {
      const node = ctx.vfs.lstat(path);
      if (node.mode & 0o077) warnings.push(`\n** (generate:2190): WARNING **: 09:00:00.000: Permissions for ${path} are too open. Netplan configuration should NOT be accessible by others.\n`);
    } catch {
      /* ignore */
    }
    let doc: { network?: { ethernets?: Record<string, Ethernet> } };
    try {
      doc = parseYaml(text) ?? {};
    } catch (e) {
      const m = /at line (\d+), column (\d+)/.exec((e as Error).message);
      return { ethernets, warnings, error: `${path}:${m ? `${m[1]}:${m[2]}` : '1:1'}: Invalid YAML: ${(e as Error).message.split('\n')[0].replace(/ at line \d+, column \d+:?$/, '')}` };
    }
    if (doc && typeof doc === 'object' && !('network' in doc)) return { ethernets, warnings, error: `${path}:1:1: Error in network definition: unknown key '${Object.keys(doc)[0]}'` };
    for (const [name, cfg] of Object.entries(doc.network?.ethernets ?? {})) {
      for (const a of cfg?.addresses ?? []) {
        if (!parseCidr(String(a)) || !String(a).includes('/')) return { ethernets, warnings, error: `${path}:1:1: Error in network definition: invalid IP family '-1'\n${'           '}${a}` };
      }
      for (const r of cfg?.routes ?? []) {
        if (r.to !== 'default' && !parseCidr(String(r.to))) return { ethernets, warnings, error: `${path}:1:1: Error in network definition: invalid IP family '-1'\n${'           '}to: ${r.to}` };
      }
      if (cfg?.gateway4) warnings.push(`\n** (generate:2190): WARNING **: 09:00:00.000: \`gateway4\` has been deprecated, use default routes instead.\nSee the 'Default routes' section of the documentation for more details.\n`);
      ethernets[name] = { ...(ethernets[name] ?? {}), ...cfg };
    }
  }
  return { ethernets, warnings };
}

export const netplan: CommandDef = {
  name: 'netplan',
  summary: 'apply or show the persistent network configuration (/etc/netplan/*.yaml)',
  run(ctx) {
    const [sub] = ctx.args;
    if (!sub || sub === 'help' || sub === '--help') {
      ctx.out('usage: netplan [-h] [--debug]  ...\n\nNetwork configuration in YAML\n\nAvailable commands:\n    help      Show this help message\n    apply     Apply current netplan config to running system\n    generate  Generate backend specific configuration files from /etc/netplan/*.yaml\n    get       Get a setting by specifying a nested key like "ethernets.eth0.addresses", or "all"\n');
      return 0;
    }
    const { ethernets, error, warnings } = mergedConfig(ctx);
    for (const w of warnings) ctx.note(w);
    if (error) {
      ctx.err(error + '\n');
      return 1;
    }
    if (sub === 'get') {
      ctx.out(stringify({ network: { version: 2, ethernets } }));
      return 0;
    }
    if (sub === 'try') {
      ctx.err('opsipelago: netplan try is not simulated (it waits for a key press); use netplan apply\n');
      return 1;
    }
    if (sub !== 'apply' && sub !== 'generate') {
      ctx.err(`netplan: error: argument : invalid choice: '${sub}' (choose from 'help', 'apply', 'generate', 'get', 'info', 'ip', 'set', 'try', 'status')\n`);
      return 2;
    }
    if (ctx.state.user !== 'root') {
      ctx.err(`PermissionError: [Errno 13] Permission denied: '/run/netplan'\n`);
      return 1;
    }
    if (sub === 'generate') return 0;
    const net = ctx.state.net;
    if (!net) return 0;
    const routed = ensureRouted(net);
    for (const [name, cfg] of Object.entries(ethernets)) {
      const link = routed.links!.find((l) => l.name === name);
      if (!link) {
        ctx.note(`WARNING: ${name}: interface not found, skipping\n`);
        continue;
      }
      link.up = true;
      if (cfg.addresses) {
        routed.interfaces = routed.interfaces.filter((a) => a.name !== name);
        for (const a of cfg.addresses) {
          const c = parseCidr(String(a))!;
          routed.interfaces.push({ name, ip: c.ip, prefix: c.prefix, mac: link.mac });
        }
      }
      routed.routes = routed.routes.filter((r) => r.dev !== name);
      const routes: Route[] = (cfg.routes ?? []).map((r) => ({ to: r.to === '0.0.0.0/0' ? 'default' : String(r.to), ...(r.via ? { via: String(r.via) } : {}), dev: name, proto: 'static', ...(r.metric !== undefined ? { metric: Number(r.metric) } : {}) }));
      if (cfg.gateway4) routes.push({ to: 'default', via: cfg.gateway4, dev: name, proto: 'static' });
      routed.routes.push(...routes);
    }
    return 0;
  },
};
