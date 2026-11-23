/**
 * Falco on a node: loads its rules when the service starts, watches what containers on that node do
 * (their command's activity, repeated on its loop interval, and `kubectl exec`), and writes an alert
 * for every event a rule matches: to the journal (journalctl -u falco) and, if enabled, a file.
 */
import { parse as parseYaml } from 'yaml';
import type { SimState } from '../state';
import { appStart } from '../systemd/hooks';
import { Vfs } from '../vfs/vfs';
import { compile, evaluate, evtTime, FalcoLoadError, formatOutput, loadRules, normPriority, PRIORITIES, type FalcoEvent, type RuleSet } from './rules';
import { FALCO_VERSION } from './defaults';
import type { J, KObj, KubeState } from '../kube/types';
import { suffix } from '../kube/cluster';

export interface FalcoRuntime {
  rules: RuleSet;
  minPriority: string;
  fileOutput?: string;
  stdout: boolean;
  pid: number;
  /** Activity of running containers is reported up to this time. */
  cursor: number;
}

const root = (m: SimState) => new Vfs(m.fs, { name: 'root', groups: ['root'] });

/** Read falco.yaml and the rules files, like `falco` does at start. */
export function loadFalco(m: SimState): { ok: FalcoRuntime; log: string[] } | { error: string[] } {
  const vfs = root(m);
  let cfg: J = {};
  try {
    cfg = parseYaml(vfs.readFile('/etc/falco/falco.yaml')) ?? {};
  } catch (e) {
    return { error: [`Error: /etc/falco/falco.yaml: ${(e as Error).message.split('\n')[0]}`] };
  }
  const files: string[] = [];
  for (const f of (cfg.rules_files ?? cfg.rules_file ?? ['/etc/falco/falco_rules.yaml', '/etc/falco/falco_rules.local.yaml', '/etc/falco/rules.d']) as string[]) {
    if (!vfs.exists(f)) continue;
    if (vfs.isDir(f)) files.push(...vfs.readdir(f).filter((n) => /\.ya?ml$/.test(n)).sort().map((n) => `${f}/${n}`));
    else files.push(f);
  }
  const rules: RuleSet = { lists: {}, macros: {}, rules: [] };
  const log = [`Falco version: ${FALCO_VERSION} (x86_64)`, 'Falco initialized with configuration files:', '   /etc/falco/falco.yaml | schema validation: ok', 'System info: Linux version 6.8.0-45-generic (buildd@lcy02-amd64-075) #45-Ubuntu SMP PREEMPT_DYNAMIC'];
  for (const f of files) {
    log.push(`Loading rules from:`, `   ${f} | schema validation: ok`);
    try {
      loadRules(rules, f, vfs.readFile(f));
    } catch (e) {
      if (!(e instanceof FalcoLoadError)) throw e;
      return { error: [`Error: ${f}: Invalid`, '1 Errors:', `In rules content: (${f}:0:0)`, ...(e.item ? [`    ${e.item}: (${f}:1:2)`] : []), '------', e.detail] };
    }
  }
  for (const r of rules.rules) {
    if (r.enabled === false) continue;
    try {
      compile(r.condition, rules);
    } catch (e) {
      const f = files[files.length - 1];
      return { error: [`Error: ${f}: Invalid`, '1 Errors:', `In rules content: (${f}:0:0)`, `    rule '${r.rule}': (${f}:1:2)`, `    condition expression: ("${r.condition.replace(/\s+/g, ' ').trim()}":1:1)`, '------', `LOAD_ERR_COMPILE_CONDITION (Error compiling condition): ${(e as Error).message}`] };
    }
  }
  const minPriority = normPriority(String(cfg.priority ?? 'debug'));
  const fo = cfg.file_output ?? {};
  const fileOutput = fo.enabled ? (String(fo.filename ?? './events.txt').startsWith('/') ? String(fo.filename) : `/${String(fo.filename ?? 'events.txt').replace(/^\.\//, '')}`) : undefined;
  log.push(`The chosen syscall buffer dimension is: 8388608 bytes (8 MBs)`, 'Starting health webserver with threadiness 2, listening on 0.0.0.0:8765', 'Loaded event sources: syscall', 'Enabled event sources: syscall', "Opening 'syscall' source with modern BPF probe.", 'One ring buffer every \'2\' CPUs.');
  return { ok: { rules, minPriority, fileOutput, stdout: cfg.stdout_output?.enabled !== false, pid: 0, cursor: m.clock }, log };
}

appStart.falco = (m) => {
  const r = loadFalco(m);
  if ('error' in r) {
    delete m.falco;
    return { error: r.error };
  }
  m.falco = r.ok;
  for (const line of r.log) m.systemd?.journal.push({ time: m.clock, ident: 'falco', pid: m.nextPid - 1, unit: 'falco.service', message: line, priority: 6 });
  return { ports: [8765] };
};

const running = (m: SimState) => !!m.falco && m.systemd?.units['falco.service']?.active === 'active';

const PRIO_NAMES: Record<string, string> = { EMERGENCY: 'Emergency', ALERT: 'Alert', CRITICAL: 'Critical', ERROR: 'Error', WARNING: 'Warning', NOTICE: 'Notice', INFORMATIONAL: 'Informational', DEBUG: 'Debug' };
const SYSLOG: Record<string, number> = { EMERGENCY: 0, ALERT: 1, CRITICAL: 2, ERROR: 3, WARNING: 4, NOTICE: 5, INFORMATIONAL: 6, DEBUG: 7 };

/** Run the rules over events seen on machine `m` and write the alerts. */
export function observe(m: SimState, events: FalcoEvent[]): void {
  if (!running(m) || !events.length) return;
  const f = m.falco!;
  const compiled = f.rules.rules.filter((r) => r.enabled !== false && PRIORITIES.indexOf(r.priority) <= PRIORITIES.indexOf(f.minPriority)).map((r) => ({ r, c: compile(r.condition, f.rules) }));
  const lines: string[] = [];
  for (const ev of [...events].sort((a, b) => a.time - b.time)) {
    for (const { r, c } of compiled) {
      if (!evaluate(c, ev)) continue;
      const line = `${evtTime(ev.time)}: ${PRIO_NAMES[r.priority]} ${formatOutput(r.output, ev)}`;
      if (f.stdout) m.systemd?.journal.push({ time: ev.time, ident: 'falco', pid: m.systemd.units['falco.service']?.mainPid ?? 0, unit: 'falco.service', message: line, priority: SYSLOG[r.priority] });
      lines.push(line);
    }
  }
  if (f.fileOutput && lines.length) {
    const vfs = root(m);
    try {
      const before = vfs.exists(f.fileOutput) ? vfs.readFile(f.fileOutput) : '';
      vfs.writeFile(f.fileOutput, before + lines.map((l) => l + '\n').join(''));
    } catch {
      /* directory missing: Falco logs an error and goes on */
    }
  }
}

// ------------------------------------------------------------------ what containers do

const READERS = new Set(['cat', 'head', 'tail', 'less', 'more', 'grep', 'egrep', 'od', 'base64', 'xxd', 'strings', 'md5sum', 'sha256sum', 'wc', 'awk', 'sed', 'cp']);
const KEYWORDS = new Set(['while', 'do', 'done', 'if', 'then', 'else', 'fi', 'until', '!']);
const BUILTINS = new Set(['true', 'false', ':', 'echo', 'printf', 'sleep', '[', 'test', 'exit', 'export', 'cd', 'set', 'read', 'local', 'for']);
const BIN_DIR: Record<string, string> = { sh: '/bin', bash: '/bin', cat: '/bin', ls: '/bin', nc: '/bin', ncat: '/usr/bin', apt: '/usr/bin', 'apt-get': '/usr/bin', apk: '/sbin', dpkg: '/usr/bin' };

interface Step {
  proc: string;
  cmdline: string;
  args: string;
  reads: string[];
  writes: string[];
}

function words(s: string): string[] {
  return (s.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^["']|["']$/g, ''));
}

/** The processes a shell script starts and the files it reads and writes. */
export function scriptSteps(script: string): Step[] {
  const steps: Step[] = [];
  for (const raw of script.split(/;|&&|\|\||\||\n|\bdo\b|\bthen\b|\belse\b/)) {
    let w = words(raw.trim());
    const writes: string[] = [];
    w = w.filter((x, i) => {
      if (x === '>' || x === '>>') return false;
      if (w[i - 1] === '>' || w[i - 1] === '>>') {
        writes.push(x);
        return false;
      }
      const m = /^>>?(\/.+)$/.exec(x) ?? /^\d?>>?(\/.+)$/.exec(x);
      if (m) {
        writes.push(m[1]);
        return false;
      }
      return true;
    });
    while (w.length && KEYWORDS.has(w[0])) w.shift();
    const writeTargets = writes.filter((p) => p !== '/dev/null');
    if (!w.length || BUILTINS.has(w[0])) {
      // A builtin (echo > file): the shell itself opens the file.
      if (writeTargets.length) steps.push({ proc: 'sh', cmdline: `sh -c ${raw.trim()}`, args: `-c ${raw.trim()}`, reads: [], writes: writeTargets });
      continue;
    }
    const name = w[0].split('/').pop()!;
    const args = w.slice(1);
    const paths = args.filter((a) => a.startsWith('/'));
    const reads = READERS.has(name) ? (name === 'cp' ? paths.slice(0, -1) : paths) : [];
    if (name === 'tee' || name === 'touch') writeTargets.push(...paths);
    if (name === 'cp' && paths.length > 1) writeTargets.push(paths[paths.length - 1]);
    steps.push({ proc: name, cmdline: [name, ...args].join(' '), args: args.join(' '), reads, writes: writeTargets });
  }
  return steps;
}

/** The container ID crictl shows (Falco prints its first 12 characters). */
function containerId(ks: KubeState, pod: KObj, name: string): string {
  const runs = ks.runtime[pod.metadata.uid]?.containers[name]?.runs ?? [];
  const last = runs[runs.length - 1];
  return suffix(`${pod.metadata.uid}/${name}/${last?.startedAt ?? 0}`, 13).slice(0, 12);
}

function containerInfo(ks: KubeState, pod: KObj, c: J): NonNullable<FalcoEvent['container']> {
  const image = String(c.image ?? '');
  const at = image.lastIndexOf(':');
  const hasTag = at > image.lastIndexOf('/');
  let repo = hasTag ? image.slice(0, at) : image;
  const tag = hasTag ? image.slice(at + 1) : 'latest';
  if (!repo.includes('/')) repo = `docker.io/library/${repo}`;
  else if (!/^[^/]+[.:]/.test(repo)) repo = `docker.io/${repo}`;
  return { id: containerId(ks, pod, c.name), name: c.name, image: repo, tag, pod: pod.metadata.name, ns: pod.metadata.namespace ?? 'default' };
}

function userOf(pod: KObj, c: J): { name: string; uid: number } {
  const uid = c.securityContext?.runAsUser ?? pod.spec.securityContext?.runAsUser ?? 0;
  return { name: uid === 0 ? 'root' : '<NA>', uid };
}

function eventsOf(ks: KubeState, step: Step, time: number, pod: KObj, c: J, parent: string, tty: number, pid: number): FalcoEvent[] {
  const base = { proc: { name: step.proc, cmdline: step.cmdline, args: step.args, exepath: `${BIN_DIR[step.proc] ?? '/usr/bin'}/${step.proc}`, pname: parent, tty, pid }, user: userOf(pod, c), container: containerInfo(ks, pod, c) };
  return [
    { time, type: 'execve', ...base },
    ...step.reads.map((name): FalcoEvent => ({ time, type: 'openat', ...base, fd: { name, write: false } })),
    ...step.writes.map((name): FalcoEvent => ({ time, type: 'openat', ...base, fd: { name, write: true } })),
  ];
}

/** The script a container runs (sh -c "..." or command + args), and how often it loops. */
function containerScript(c: J): { script: string; every?: number } | undefined {
  const argv: string[] = [...(c.command ?? []), ...(c.args ?? [])].map(String);
  if (!argv.length) return undefined;
  const i = argv.findIndex((a) => a === '-c');
  const script = i >= 0 && ['sh', 'bash', '/bin/sh', '/bin/bash', 'ash'].includes(argv[0].split('/').pop()!) || (i >= 0 && /sh$/.test(argv[0])) ? argv.slice(i + 1).join(' ') : argv.join(' ');
  const loop = /\b(while|until)\b/.test(script) ? /\bsleep\s+(\d+)/.exec(script) : null;
  return { script, every: loop ? Math.max(1, Number(loop[1])) : undefined };
}

/** Controller: report what running containers did since the last tick, on nodes where Falco runs. */
export function falcoTick(host: SimState, ks: KubeState, now: number): void {
  if (ks.cluster?.flavor !== 'kubeadm') return;
  for (const node of ks.cluster.nodes) {
    const m = host.machines?.[node.name];
    if (!m || !running(m)) continue;
    const from = m.falco!.cursor;
    if (now <= from) continue;
    m.falco!.cursor = now;
    const events: FalcoEvent[] = [];
    for (const pod of Object.values(ks.objects.Pod ?? {})) {
      if (pod.spec?.nodeName !== node.name) continue;
      for (const c of pod.spec.containers ?? []) {
        const rt = ks.runtime[pod.metadata.uid]?.containers[c.name];
        const last = rt?.runs[rt.runs.length - 1];
        if (rt?.state !== 'running' || !last) continue;
        const started = last.startedAt;
        const run = containerScript(c);
        if (!run) continue;
        const steps = scriptSteps(run.script);
        const times: number[] = [];
        if (run.every) {
          const period = run.every * 1000;
          let k = Math.max(0, Math.ceil((from - started) / period));
          for (let t = started + k * period; t <= now && times.length < 20; k++, t = started + k * period) if (t > from) times.push(t);
        } else if (started > from && started <= now) times.push(started);
        for (const t of times) steps.forEach((s, i) => events.push(...eventsOf(ks, s, t + i, pod, c, i === 0 ? 'containerd-shim' : 'sh', 0, 1 + i)));
      }
    }
    observe(m, events);
  }
}

/** `kubectl exec`: the commands that ran in the container and the files they wrote. */
export function observeExec(host: SimState, ks: KubeState, pod: KObj, container: string, argvs: string[][], written: string[], tty: boolean, now: number): void {
  if (ks.cluster?.flavor !== 'kubeadm') return;
  const m = host.machines?.[pod.spec?.nodeName];
  if (!m || !running(m)) return;
  const c = (pod.spec.containers ?? []).find((x: J) => x.name === container) ?? pod.spec.containers[0];
  const events: FalcoEvent[] = [];
  argvs.forEach((argv, i) => {
    const [step] = scriptSteps(argv.map((a) => (/\s/.test(a) ? `'${a}'` : a)).join(' '));
    if (!step) return;
    if (i === argvs.length - 1) step.writes.push(...written.filter((w) => !step.writes.includes(w)));
    events.push(...eventsOf(ks, step, now + i, pod, c, i === 0 ? 'runc' : 'sh', tty ? 34816 : 0, 100 + i));
  });
  observe(m, events);
}
