/**
 * iptables (filter table): chains INPUT/FORWARD/OUTPUT with policies and rules, matched in order.
 * The INPUT chain of a managed machine decides what reaches it: ACCEPT lets a connection in, DROP makes
 * it time out, REJECT makes it fail at once ("connection refused"). The usual commands: -A -I -D -R -F
 * -P -L (-n -v --line-numbers) -S, plus iptables-save and iptables-restore.
 */
import { registerMachineGate } from '../machines';
import type { CommandContext, CommandDef } from '../shell/types';
import type { SimState } from '../state';

type Chain = 'INPUT' | 'FORWARD' | 'OUTPUT';
type Target = 'ACCEPT' | 'DROP' | 'REJECT' | 'LOG' | 'RETURN';

export interface IptRule {
  chain: Chain;
  target: Target;
  proto?: 'tcp' | 'udp' | 'icmp' | 'all';
  source?: string;
  dport?: number;
  /** `-i lo`, `-i eth0` */
  iface?: string;
  /** `-m conntrack --ctstate ESTABLISHED,RELATED` */
  ctstate?: string[];
  comment?: string;
  packets: number;
}

export interface Iptables {
  policy: Record<Chain, 'ACCEPT' | 'DROP'>;
  rules: IptRule[];
}

declare module '../state' {
  interface SimState {
    iptables?: Iptables;
  }
}

const CHAINS: Chain[] = ['INPUT', 'FORWARD', 'OUTPUT'];
const SERVICES: Record<number, string> = { 22: 'ssh', 53: 'domain', 80: 'http', 443: 'https', 3306: 'mysql', 5432: 'postgresql', 6379: 'redis', 8080: 'http-alt', 9090: 'websm', 9100: 'jetdirect' };
const VERSION = 'iptables v1.8.10 (nf_tables)';

const fresh = (): Iptables => ({ policy: { INPUT: 'ACCEPT', FORWARD: 'ACCEPT', OUTPUT: 'ACCEPT' }, rules: [] });
const tableOf = (state: SimState): Iptables => (state.iptables ??= fresh());

function inCidr(ip: string, cidr: string): boolean {
  const [base, bits = '32'] = cidr.split('/');
  const n = (x: string) => x.split('.').reduce((a, o) => a * 256 + Number(o), 0);
  const size = 2 ** (32 - Number(bits));
  return Math.floor(n(ip) / size) === Math.floor(n(base) / size);
}

/** The verdict of the INPUT chain for a new TCP connection (or UDP packet) from `from` to `port` arriving on eth0. */
export function inputVerdict(t: Iptables | undefined, port: number, from: string, proto: 'tcp' | 'udp' = 'tcp'): 'ACCEPT' | 'DROP' | 'REJECT' {
  if (!t) return 'ACCEPT';
  for (const r of t.rules) {
    if (r.chain !== 'INPUT') continue;
    if (r.proto && r.proto !== proto && r.proto !== 'all') continue;
    if (r.dport !== undefined && r.dport !== port) continue;
    if (r.source && !inCidr(from, r.source)) continue;
    if (r.iface && r.iface !== 'eth0') continue;
    // A new connection is never ESTABLISHED/RELATED; `--ctstate NEW` matches it.
    if (r.ctstate && !r.ctstate.includes('NEW')) continue;
    if (r.target === 'LOG' || r.target === 'RETURN') continue;
    r.packets++;
    return r.target;
  }
  return t.policy.INPUT;
}

registerMachineGate((state, m, port, _via, source, proto) => {
  const from = source ?? state.net?.interfaces.find((i) => i.name !== 'lo')?.ip ?? '10.0.1.15';
  const v = inputVerdict(m.iptables, port, from, proto);
  return v === 'DROP' ? 'timeout' : v === 'REJECT' ? 'refused' : null;
});

class Usage extends Error {}

/** Parse the rule part of an iptables command line. */
function parseSpec(args: string[], chain: Chain): IptRule {
  const r: IptRule = { chain, target: 'ACCEPT', packets: 0 };
  let hasTarget = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const value = () => {
      const v = args[++i];
      if (v === undefined) throw new Usage(`${VERSION}: option "${a}" requires an argument`);
      return v;
    };
    switch (a) {
      case '-p':
      case '--protocol': {
        const p = value();
        if (!['tcp', 'udp', 'icmp', 'all'].includes(p)) throw new Usage(`${VERSION}: unknown protocol "${p}" specified`);
        r.proto = p as IptRule['proto'];
        break;
      }
      case '-s':
      case '--source': {
        const s = value();
        if (!/^\d+\.\d+\.\d+\.\d+(\/\d+)?$/.test(s)) throw new Usage(`${VERSION}: host/network \`${s}' not found`);
        r.source = s.includes('/') ? s : `${s}/32`;
        break;
      }
      case '--dport':
      case '--destination-port': {
        const v = value();
        const port = /^\d+$/.test(v) ? Number(v) : Number(Object.entries(SERVICES).find(([, n]) => n === v)?.[0]);
        if (!port || port > 65535) throw new Usage(`${VERSION}: invalid port/service \`${v}' specified`);
        if (!r.proto || r.proto === 'all') throw new Usage(`${VERSION}: unknown option "--dport"`);
        r.dport = port;
        break;
      }
      case '-i':
      case '--in-interface':
        r.iface = value();
        break;
      case '-m':
      case '--match': {
        const m = value();
        if (!['tcp', 'udp', 'conntrack', 'state', 'comment'].includes(m)) throw new Usage(`opsipelago: match "${m}" is not simulated (supported: tcp, udp, conntrack, state, comment)`);
        break;
      }
      case '--ctstate':
      case '--state':
        r.ctstate = value().split(',');
        break;
      case '--comment':
        r.comment = value();
        break;
      case '-j':
      case '--jump': {
        const t = value();
        if (!['ACCEPT', 'DROP', 'REJECT', 'LOG', 'RETURN'].includes(t)) throw new Usage(`${VERSION}: Couldn't load target \`${t}':No such file or directory`);
        r.target = t as Target;
        hasTarget = true;
        break;
      }
      case '--reject-with':
        value();
        break;
      default:
        throw new Usage(`${VERSION}: unknown option "${a}"`);
    }
  }
  if (!hasTarget) throw new Usage('opsipelago: give the rule a target with -j ACCEPT, DROP or REJECT');
  return r;
}

const same = (a: IptRule, b: IptRule) => a.chain === b.chain && a.target === b.target && a.proto === b.proto && a.source === b.source && a.dport === b.dport && a.iface === b.iface && (a.ctstate ?? []).join() === (b.ctstate ?? []).join();

/** One rule as `iptables -S` / `iptables-save` print it. */
function specText(r: IptRule): string {
  const parts = [`-A ${r.chain}`];
  if (r.source) parts.push(`-s ${r.source}`);
  if (r.iface) parts.push(`-i ${r.iface}`);
  if (r.proto) parts.push(`-p ${r.proto}`);
  if (r.ctstate) parts.push(`-m conntrack --ctstate ${r.ctstate.join(',')}`);
  if (r.dport !== undefined) parts.push(`-m ${r.proto} --dport ${r.dport}`);
  if (r.comment) parts.push(`-m comment --comment ${/\s/.test(r.comment) ? `"${r.comment}"` : r.comment}`);
  parts.push(`-j ${r.target}`);
  return parts.join(' ');
}

function list(ctx: CommandContext, t: Iptables, chains: Chain[], numeric: boolean, verbose: boolean, numbers: boolean): void {
  const out: string[] = [];
  for (const chain of chains) {
    const rules = t.rules.filter((r) => r.chain === chain);
    out.push(`Chain ${chain} (policy ${t.policy[chain]}${verbose ? ' 0 packets, 0 bytes' : ''})`);
    const head = `${numbers ? 'num  ' : ''}${verbose ? ' pkts bytes ' : ''}target     prot opt ${verbose ? 'in     out    ' : ''}source               destination         `;
    out.push(head);
    rules.forEach((r, i) => {
      const any = numeric ? '0.0.0.0/0' : 'anywhere';
      const src = r.source ? (numeric || r.source.endsWith('/32') === false ? r.source : r.source.replace(/\/32$/, '')) : any;
      const extra: string[] = [];
      if (r.ctstate) extra.push(`ctstate ${r.ctstate.join(',')}`);
      if (r.dport !== undefined) extra.push(`${r.proto} dpt:${numeric ? r.dport : SERVICES[r.dport] ?? r.dport}`);
      if (r.comment) extra.push(`/* ${r.comment} */`);
      if (r.target === 'REJECT') extra.push('reject-with icmp-port-unreachable');
      const prot = r.proto ?? 'all';
      out.push(
        `${numbers ? String(i + 1).padEnd(5) : ''}${verbose ? `${String(r.packets).padStart(5)} ${String(r.packets * 60).padStart(5)} ` : ''}${r.target.padEnd(10)} ${prot.padEnd(4)} --  ${verbose ? `${(r.iface ?? '*').padEnd(6)} *      ` : ''}${src.padEnd(20)} ${any.padEnd(20)} ${extra.join(' ')}`.trimEnd(),
      );
    });
    out.push('');
  }
  ctx.out(out.join('\n').replace(/\n$/, '') + '\n');
}

export function saveText(t: Iptables, clock: number): string {
  const stamp = new Date(clock).toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, '$1 $3 $2 $5 $4');
  return `# Generated by iptables-save v1.8.10 (nf_tables) on ${stamp}\n*filter\n${CHAINS.map((c) => `:${c} ${t.policy[c]} [0:0]`).join('\n')}\n${t.rules.map(specText).join('\n')}${t.rules.length ? '\n' : ''}COMMIT\n# Completed on ${stamp}\n`;
}

const notRoot = (ctx: CommandContext, name = 'iptables'): boolean => {
  if (ctx.state.user === 'root') return false;
  ctx.err(`${name} v1.8.10 (nf_tables): Could not fetch rule set generation id: Permission denied (you must be root)\n`);
  return true;
};

export const iptables: CommandDef = {
  name: 'iptables',
  summary: 'IPv4 packet filter rules: -A/-I/-D/-R/-F/-P/-L/-S (filter table)',
  run(ctx) {
    const args = [...ctx.args];
    if (args.includes('--version') || args.includes('-V')) {
      ctx.out(`${VERSION}\n`);
      return 0;
    }
    if (notRoot(ctx)) return 4;
    const t = tableOf(ctx.state);
    try {
      let numeric = false;
      let verbose = false;
      let numbers = false;
      const rest: string[] = [];
      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if (a === '-t' || a === '--table') {
          const table = args[++i];
          if (table !== 'filter') throw new Usage(`opsipelago: only the filter table is simulated (got '${table ?? ''}'); NAT and mangle are not`);
        } else if (a === '-n' || a === '--numeric') numeric = true;
        else if (a === '-v' || a === '--verbose') verbose = true;
        else if (a === '--line-numbers') numbers = true;
        else if (/^-[nvL]+$/.test(a) && a.length > 2) {
          numeric ||= a.includes('n');
          verbose ||= a.includes('v');
          if (a.includes('L')) rest.push('-L');
        } else rest.push(a);
      }
      const [cmd, ...more] = rest;
      const chainArg = (v: string | undefined): Chain => {
        if (v === undefined) throw new Usage(`${VERSION}: option "${cmd}" requires an argument`);
        if (!CHAINS.includes(v as Chain)) throw new Usage(`${VERSION}: chain \`${v}' does not exist${v.toUpperCase() !== v ? '' : ''}\nTry \`iptables -h' or 'iptables --help' for more information.`);
        return v as Chain;
      };
      switch (cmd) {
        case undefined:
          throw new Usage(`${VERSION}: no command specified\nTry \`iptables -h' or 'iptables --help' for more information.`);
        case '-L':
        case '--list':
          list(ctx, t, more[0] ? [chainArg(more[0])] : CHAINS, numeric, verbose, numbers);
          return 0;
        case '-S':
        case '--list-rules': {
          const chains = more[0] ? [chainArg(more[0])] : CHAINS;
          ctx.out([...chains.map((c) => `-P ${c} ${t.policy[c]}`), ...t.rules.filter((r) => chains.includes(r.chain)).map(specText)].join('\n') + '\n');
          return 0;
        }
        case '-P':
        case '--policy': {
          const chain = chainArg(more[0]);
          const policy = more[1];
          if (policy !== 'ACCEPT' && policy !== 'DROP') throw new Usage(`${VERSION}: Bad policy name. Run \`dmesg' for more information.`);
          t.policy[chain] = policy;
          return 0;
        }
        case '-F':
        case '--flush': {
          const chain = more[0] ? chainArg(more[0]) : null;
          t.rules = chain ? t.rules.filter((r) => r.chain !== chain) : [];
          return 0;
        }
        case '-A':
        case '--append': {
          const chain = chainArg(more[0]);
          t.rules.push(parseSpec(more.slice(1), chain));
          return 0;
        }
        case '-I':
        case '--insert': {
          const chain = chainArg(more[0]);
          const hasNum = /^\d+$/.test(more[1] ?? '');
          const pos = hasNum ? Number(more[1]) : 1;
          const rule = parseSpec(more.slice(hasNum ? 2 : 1), chain);
          const inChain = t.rules.filter((r) => r.chain === chain);
          if (pos < 1 || pos > inChain.length + 1) throw new Usage(`${VERSION}: Index of insertion too big.`);
          const before = inChain[pos - 1];
          t.rules.splice(before ? t.rules.indexOf(before) : t.rules.length, 0, rule);
          return 0;
        }
        case '-D':
        case '--delete': {
          const chain = chainArg(more[0]);
          const inChain = t.rules.filter((r) => r.chain === chain);
          let victim: IptRule | undefined;
          if (/^\d+$/.test(more[1] ?? '') && more.length === 2) {
            victim = inChain[Number(more[1]) - 1];
            if (!victim) throw new Usage(`${VERSION}: Index of deletion too big.`);
          } else {
            const spec = parseSpec(more.slice(1), chain);
            victim = inChain.find((r) => same(r, spec));
            if (!victim) throw new Usage(`${VERSION}: Bad rule (does a matching rule exist in that chain?).`);
          }
          t.rules.splice(t.rules.indexOf(victim), 1);
          return 0;
        }
        case '-R':
        case '--replace': {
          const chain = chainArg(more[0]);
          const inChain = t.rules.filter((r) => r.chain === chain);
          const old = inChain[Number(more[1]) - 1];
          if (!old) throw new Usage(`${VERSION}: Index of replacement too big.`);
          t.rules[t.rules.indexOf(old)] = parseSpec(more.slice(2), chain);
          return 0;
        }
        case '-C':
        case '--check': {
          const chain = chainArg(more[0]);
          const spec = parseSpec(more.slice(1), chain);
          if (t.rules.some((r) => same(r, spec))) return 0;
          ctx.err(`${VERSION}: Bad rule (does a matching rule exist in that chain?).\n`);
          return 1;
        }
        case '-N':
        case '-X':
          throw new Usage('opsipelago: custom chains are not simulated; use the INPUT, FORWARD and OUTPUT chains');
        default:
          throw new Usage(`${VERSION}: unknown option "${cmd}"\nTry \`iptables -h' or 'iptables --help' for more information.`);
      }
    } catch (e) {
      if (!(e instanceof Usage)) throw e;
      ctx.err(e.message + '\n');
      return 2;
    }
  },
};

export const iptablesSave: CommandDef = {
  name: 'iptables-save',
  summary: 'print the current iptables rules in a form iptables-restore reads',
  run(ctx) {
    if (notRoot(ctx, 'iptables-save')) return 1;
    ctx.out(saveText(tableOf(ctx.state), ctx.state.clock));
    return 0;
  },
};

export const iptablesRestore: CommandDef = {
  name: 'iptables-restore',
  summary: 'load iptables rules from a file or stdin (the filter table)',
  run(ctx) {
    if (notRoot(ctx, 'iptables-restore')) return 1;
    let text = ctx.stdin;
    const file = ctx.args.find((a) => !a.startsWith('-'));
    if (file) {
      try {
        text = ctx.vfs.readFile(ctx.resolve(file));
      } catch (e) {
        ctx.err(`iptables-restore: Can't open ${file}: ${(e as Error).message}\n`);
        return 1;
      }
    }
    const next = fresh();
    let line = 0;
    try {
      let inFilter = false;
      for (const raw of text.split('\n')) {
        line++;
        const l = raw.trim();
        if (!l || l.startsWith('#')) continue;
        if (l.startsWith('*')) {
          inFilter = l === '*filter';
          if (!inFilter) throw new Usage(`opsipelago: only the filter table is simulated (line ${line}: ${l})`);
        } else if (l === 'COMMIT') inFilter = false;
        else if (l.startsWith(':')) {
          const m = /^:(\w+) (ACCEPT|DROP|-)/.exec(l);
          if (!m || !CHAINS.includes(m[1] as Chain)) throw new Usage(`iptables-restore: line ${line} failed`);
          if (m[2] !== '-') next.policy[m[1] as Chain] = m[2] as 'ACCEPT' | 'DROP';
        } else {
          const words = l.match(/"[^"]*"|\S+/g)?.map((w) => w.replace(/^"(.*)"$/, '$1')) ?? [];
          if (words[0] !== '-A' || !CHAINS.includes(words[1] as Chain)) throw new Usage(`iptables-restore: line ${line} failed`);
          next.rules.push(parseSpec(words.slice(2), words[1] as Chain));
        }
      }
    } catch (e) {
      if (!(e instanceof Usage)) throw e;
      ctx.err((/line \d+ failed/.test(e.message) ? e.message : `iptables-restore: line ${line} failed`) + '\n');
      return 1;
    }
    ctx.state.iptables = next;
    return 0;
  },
};

export const iptablesCommands: CommandDef[] = [iptables, iptablesSave, iptablesRestore];
