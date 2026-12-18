/** The `dvc` CLI: init, add, remotes, push/pull/checkout, status, pipelines (stage add, repro), metrics and params. */
import { parse as parseYaml, stringify } from 'yaml';
import type { CommandContext, CommandDef } from '../shell/types';
import { VfsError } from '../vfs/types';
import { joinPath } from '../vfs/path';
import { parsePyYaml } from '../ml/pyyaml';
import {
  abs, atHead, cacheDir, DVC_VERSION, DvcError, findRoot, gitRoot, gitTracked, hashPath, ignore, LockStage, materialize, objectsOf, Out, paramValues,
  Project, readConfig, readDvcFiles, readLock, readStages, remoteDir, remotes, Stage, store, trackedOuts, writeConfig, writeDvcFile, writeLock,
} from './repo';

const GIT_HINT = (files: string[]) => `\nTo track the changes with git, run:\n\n\tgit add ${files.join(' ')}\n\nTo enable auto staging, run:\n\n\tdvc config core.autostage true\n`;

function project(ctx: CommandContext): Project | null {
  const root = findRoot(ctx.vfs, ctx.state.cwd);
  if (!root) {
    ctx.err("ERROR: you are not inside of a DVC repository (checked up to mount point '/')\n");
    return null;
  }
  return { root, vfs: ctx.vfs, state: ctx.state };
}

/** Stage files in git when core.autostage is on; otherwise print the hint. */
function gitHint(ctx: CommandContext, p: Project, files: string[]): void {
  if (readConfig(p).core?.autostage === 'true') {
    ctx.shell.exec(['git', 'add', ...files.map((f) => abs(p, f))]);
    return;
  }
  ctx.out(GIT_HINT(files));
}

function init(ctx: CommandContext): number {
  const cwd = ctx.state.cwd;
  if (ctx.vfs.isDir(joinPath(cwd, '.dvc')) && !ctx.args.includes('-f') && !ctx.args.includes('--force')) {
    ctx.err(`ERROR: failed to initiate DVC - '.dvc' exists. Use \`-f\` to force.\n`);
    return 1;
  }
  const noScm = ctx.args.includes('--no-scm');
  if (!noScm && gitRoot(ctx.vfs, cwd) !== cwd) {
    ctx.err(
      gitRoot(ctx.vfs, cwd)
        ? `ERROR: failed to initiate DVC - ${cwd} is not tracked by any supported SCM tool (e.g. Git). Use \`--no-scm\` if you don't want to use any SCM or \`--subdir\` if initializing inside a subdirectory of a parent SCM repository.\n`
        : `ERROR: failed to initiate DVC - ${cwd} is not tracked by any supported SCM tool (e.g. Git). Use \`--no-scm\` if you don't want to use any SCM or \`--subdir\` if initializing inside a subdirectory of a parent SCM repository.\n`,
    );
    return 1;
  }
  ctx.vfs.mkdir(joinPath(cwd, '.dvc/tmp'), { parents: true });
  ctx.vfs.writeFile(joinPath(cwd, '.dvc/config'), noScm ? '[core]\n    no_scm = True\n' : '');
  ctx.vfs.writeFile(joinPath(cwd, '.dvc/.gitignore'), '/config.local\n/tmp\n/cache\n');
  ctx.vfs.writeFile(joinPath(cwd, '.dvcignore'), '# Add patterns of files dvc should ignore, which could improve\n# the performance. Learn more at\n# https://dvc.org/doc/user-guide/dvcignore\n');
  if (!noScm) ctx.shell.exec(['git', 'add', '.dvc/config', '.dvc/.gitignore', '.dvcignore']);
  ctx.out(`Initialized DVC repository.\n\n${noScm ? '' : 'You can now commit the changes to git.\n\n'}`);
  return 0;
}

function add(ctx: CommandContext, p: Project, targets: string[]): number {
  if (!targets.length) {
    ctx.err('ERROR: the following arguments are required: targets\n');
    return 255;
  }
  const hint: string[] = [];
  for (const t of targets) {
    const path = ctx.resolve(t);
    const r = path.slice(p.root.length + 1);
    if (!path.startsWith(p.root + '/')) {
      ctx.err(`ERROR: Cached output(s) outside of DVC project: ${t}. See <https://dvc.org/doc/user-guide/pipelines/external-dependencies-and-outputs> for more info.\n`);
      return 1;
    }
    if (gitTracked(p, r)) {
      ctx.err(`ERROR: output '${r}' is already tracked by SCM (e.g. Git).\n    You can remove it from Git, then add to DVC.\n        To stop tracking from Git:\n            git rm -r --cached '${r}'\n            git commit -m "stop tracking ${r}"\n`);
      return 1;
    }
    const h = hashPath(p, path);
    if (!h) {
      ctx.err(`ERROR:  failed to add '${t}': '${t}' does not exist\n`);
      return 1;
    }
    store(ctx.vfs, cacheDir(p), h.blobs);
    hint.push(writeDvcFile(p, { path: r, ...h }));
    const gi = ignore(p, r);
    if (!hint.includes(gi)) hint.push(gi);
  }
  gitHint(ctx, p, hint);
  return 0;
}

function remote(ctx: CommandContext, p: Project, args: string[]): number {
  const [sub, ...rest] = args;
  const ini = readConfig(p);
  const flags = rest.filter((a) => a.startsWith('-'));
  const words = rest.filter((a) => !a.startsWith('-'));
  if (sub === 'add') {
    const [name, url] = words;
    if (!name || !url) {
      ctx.err('ERROR: the following arguments are required: name, url\n');
      return 255;
    }
    const key = `remote "${name}"`;
    if (ini[key] && !flags.includes('-f') && !flags.includes('--force')) {
      ctx.err(`ERROR: configuration error - config file error: remote '${name}' already exists. Use \`-f|--force\` to overwrite it.\n`);
      return 251;
    }
    ini[key] = { url };
    if (flags.includes('-d') || flags.includes('--default')) {
      (ini.core ??= {}).remote = name;
      ctx.out(`Setting '${name}' as a default remote.\n`);
    }
    writeConfig(p, ini);
    return 0;
  }
  if (sub === 'default') {
    const [name] = words;
    if (!name) {
      if (!ini.core?.remote) {
        ctx.err('ERROR: No default remote set\n');
        return 251;
      }
      ctx.out(ini.core.remote + '\n');
      return 0;
    }
    if (!ini[`remote "${name}"`]) {
      ctx.err(`ERROR: configuration error - config file error: remote '${name}' doesn't exist.\n`);
      return 251;
    }
    (ini.core ??= {}).remote = name;
    writeConfig(p, ini);
    return 0;
  }
  if (sub === 'list') {
    const def = ini.core?.remote;
    ctx.out(Object.entries(remotes(ini)).map(([n, u]) => `${n}\t${u}${n === def ? '\t(default)' : ''}\n`).join(''));
    return 0;
  }
  if (sub === 'remove') {
    const [name] = words;
    if (!ini[`remote "${name}"`]) {
      ctx.err(`ERROR: configuration error - config file error: remote '${name}' doesn't exist.\n`);
      return 251;
    }
    delete ini[`remote "${name}"`];
    if (ini.core?.remote === name) delete ini.core.remote;
    writeConfig(p, ini);
    return 0;
  }
  ctx.err(`opsipelago: dvc remote ${sub ?? ''} is not simulated (add, default, list, remove)\n`);
  return 2;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

function push(ctx: CommandContext, p: Project, args: string[]): number {
  const r = remoteDir(p, optValue(args, '-r', '--remote'));
  let n = 0;
  for (const o of trackedOuts(p)) {
    if (!o.md5) continue;
    const objs = objectsOf(ctx.vfs, cacheDir(p), o.md5);
    if (!objs) {
      ctx.err(`WARNING: Some of the cache files do not exist neither locally nor on remote. Missing cache files:\nmd5: ${o.md5}\n`);
      continue;
    }
    ctx.vfs.mkdir(r.dir, { parents: true });
    n += store(ctx.vfs, r.dir, objs);
  }
  ctx.out(n ? `${plural(n, 'file')} pushed\n` : 'Everything is up to date.\n');
  return 0;
}

function fetchOuts(ctx: CommandContext, p: Project, args: string[]): { fetched: number; missing: Out[] } {
  const r = remoteDir(p, optValue(args, '-r', '--remote'));
  let fetched = 0;
  const missing: Out[] = [];
  for (const o of trackedOuts(p)) {
    if (!o.md5 || objectsOf(ctx.vfs, cacheDir(p), o.md5)) continue;
    const objs = objectsOf(ctx.vfs, r.dir, o.md5);
    if (!objs) missing.push(o);
    else fetched += store(ctx.vfs, cacheDir(p), objs);
  }
  return { fetched, missing };
}

function missingError(ctx: CommandContext, missing: Out[], verb: string): void {
  ctx.err(`WARNING: Some of the cache files do not exist neither locally nor on remote. Missing cache files:\n${missing.map((m) => `md5: ${m.md5}\n`).join('')}`);
  ctx.err(`ERROR: failed to ${verb} - Checkout failed for following targets:\n${missing.map((m) => m.path + '\n').join('')}Is your cache up to date?\n<https://error.dvc.org/missing-files>\n`);
}

function checkout(ctx: CommandContext, p: Project, quiet = false): { lines: string[]; missing: Out[] } {
  const lines: string[] = [];
  const missing: Out[] = [];
  for (const o of trackedOuts(p)) {
    try {
      const r = materialize(p, o);
      if (r) lines.push(`${r}       ${o.path}${o.md5?.endsWith('.dir') ? '/' : ''}`);
    } catch (e) {
      if (e instanceof DvcError && e.message.startsWith('missing:')) missing.push(o);
      else throw e;
    }
  }
  if (!quiet) ctx.out(lines.map((l) => l + '\n').join(''));
  return { lines, missing };
}

function optValue(args: string[], ...names: string[]): string | undefined {
  const i = args.findIndex((a) => names.includes(a));
  return i >= 0 ? args[i + 1] : undefined;
}

// ------------------------------------------------------------------ pipelines

interface StageChange {
  command?: boolean;
  deps: string[];
  params: string[];
  outs: string[];
  fresh: boolean;
}

function stageChanges(p: Project, s: Stage, lock: LockStage | undefined): StageChange {
  const c: StageChange = { deps: [], params: [], outs: [], fresh: !lock };
  if (!lock) return c;
  if (lock.cmd !== s.cmd) c.command = true;
  for (const d of s.deps) {
    const h = hashPath(p, abs(p, d));
    const was = lock.deps?.find((x) => x.path === d);
    if (!h) c.deps.push(`deleted:            ${d}`);
    else if (!was) c.deps.push(`new:                ${d}`);
    else if (was.md5 !== h.md5) c.deps.push(`modified:           ${d}`);
  }
  const now = paramValues(p, s.params);
  const was = lock.params?.['params.yaml'] ?? {};
  for (const k of s.params) if (JSON.stringify(now[k]) !== JSON.stringify(was[k])) c.params.push(`${k in was ? 'modified' : 'new'}:           ${k}`);
  for (const o of s.outs) {
    const h = hashPath(p, abs(p, o.path));
    const locked = lock.outs?.find((x) => x.path === o.path);
    if (!h) c.outs.push(`deleted:            ${o.path}`);
    else if (locked?.md5 !== h.md5) c.outs.push(`modified:           ${o.path}`);
  }
  return c;
}

const changed = (c: StageChange) => c.fresh || c.command || c.deps.length + c.params.length + c.outs.length > 0;

/** Stages in dependency order: a stage runs after the stages whose outputs it depends on. */
function ordered(stages: Stage[]): Stage[] {
  const out: Stage[] = [];
  const visit = (s: Stage, seen: Set<string>) => {
    if (out.includes(s)) return;
    if (seen.has(s.name)) throw new DvcError(`Pipeline has a cycle involving: ${[...seen].join(', ')}.`);
    seen.add(s.name);
    for (const d of s.deps) {
      const up = stages.find((x) => x.outs.some((o) => o.path === d || d.startsWith(o.path + '/')));
      if (up) visit(up, seen);
    }
    out.push(s);
  };
  for (const s of stages) visit(s, new Set());
  return out;
}

function repro(ctx: CommandContext, p: Project, args: string[]): number {
  const force = args.includes('-f') || args.includes('--force');
  const targets = args.filter((a) => !a.startsWith('-'));
  const stages = ordered(readStages(p));
  if (!stages.length) {
    ctx.err("ERROR: failed to reproduce 'dvc.yaml': 'dvc.yaml' does not exist\n");
    return 1;
  }
  for (const t of targets) {
    if (!stages.some((s) => s.name === t)) {
      ctx.err(`ERROR: failed to reproduce '${t}': '${t}' does not exist\n`);
      return 1;
    }
  }
  const lock = readLock(p);
  let ran = 0;
  for (const s of stages) {
    if (targets.length && !targets.includes(s.name) && !stages.some((t) => targets.includes(t.name) && dependsOn(stages, t, s))) continue;
    const missingDep = s.deps.find((d) => !ctx.vfs.exists(abs(p, d)));
    if (missingDep) {
      ctx.err(`ERROR: failed to reproduce '${s.name}': dependency '${missingDep}' does not exist\n`);
      return 1;
    }
    if (!force && !changed(stageChanges(p, s, lock[s.name]))) {
      ctx.out(`Stage '${s.name}' didn't change, skipping\n`);
      continue;
    }
    ctx.out(`Running stage '${s.name}':\n> ${s.cmd}\n`);
    for (const o of s.outs) if (ctx.vfs.exists(abs(p, o.path))) ctx.vfs.remove(abs(p, o.path), { recursive: true });
    const saved = ctx.state.cwd;
    ctx.state.cwd = p.root;
    const code = ctx.shell.exec(['bash', '-c', s.cmd]);
    ctx.state.cwd = saved;
    if (code !== 0) {
      ctx.err(`ERROR: failed to reproduce '${s.name}': failed to run: ${s.cmd}, exited with ${code}\n`);
      return 1;
    }
    const outs: LockStage['outs'] = [];
    for (const o of s.outs) {
      const h = hashPath(p, abs(p, o.path));
      if (!h) {
        ctx.err(`ERROR: failed to reproduce '${s.name}': output '${o.path}' does not exist\n`);
        return 1;
      }
      if (o.cache) {
        store(ctx.vfs, cacheDir(p), h.blobs);
        ignore(p, o.path);
      }
      outs.push({ path: o.path, hash: 'md5', md5: h.md5, size: h.size, ...(h.nfiles !== undefined ? { nfiles: h.nfiles } : {}) });
    }
    const entry: LockStage = { cmd: s.cmd };
    if (s.deps.length) entry.deps = s.deps.map((d) => ({ path: d, hash: 'md5', ...pick(hashPath(p, abs(p, d))!) })) as LockStage['deps'];
    if (s.params.length) entry.params = { 'params.yaml': paramValues(p, s.params) };
    entry.outs = outs;
    lock[s.name] = entry;
    writeLock(p, lock);
    ctx.out(`Updating lock file 'dvc.lock'\n\n`);
    ran++;
  }
  if (!ran) {
    ctx.out('Data and pipelines are up to date.\n');
    return 0;
  }
  gitHint(ctx, p, ['dvc.lock']);
  ctx.out('Use `dvc push` to send your updates to remote storage.\n');
  return 0;
}

const pick = (h: { md5: string; size: number; nfiles?: number }) => ({ md5: h.md5, size: h.size, ...(h.nfiles !== undefined ? { nfiles: h.nfiles } : {}) });

function dependsOn(stages: Stage[], s: Stage, up: Stage, seen = new Set<string>()): boolean {
  if (seen.has(s.name)) return false;
  seen.add(s.name);
  return s.deps.some((d) => {
    const prod = stages.find((x) => x.outs.some((o) => o.path === d || d.startsWith(o.path + '/')));
    return !!prod && (prod === up || dependsOn(stages, prod, up, seen));
  });
}

function stageAdd(ctx: CommandContext, p: Project, args: string[]): number {
  const s: Record<string, unknown> = {};
  const lists: Record<string, string[]> = { deps: [], params: [], outs: [], metrics: [] };
  const metricsNoCache: string[] = [];
  let name: string | undefined;
  let force = false;
  let i = 0;
  for (; i < args.length; i++) {
    const a = args[i];
    if (a === '-n' || a === '--name') name = args[++i];
    else if (a === '-d' || a === '--deps') lists.deps.push(args[++i]);
    else if (a === '-p' || a === '--params') lists.params.push(...args[++i].split(','));
    else if (a === '-o' || a === '--outs') lists.outs.push(args[++i]);
    else if (a === '-m' || a === '--metrics') lists.metrics.push(args[++i]);
    else if (a === '-M' || a === '--metrics-no-cache') metricsNoCache.push(args[++i]);
    else if (a === '-f' || a === '--force') force = true;
    else if (a.startsWith('-')) {
      ctx.err(`opsipelago: dvc stage add ${a} is not simulated\n`);
      return 2;
    } else break;
  }
  const cmd = args.slice(i).join(' ');
  if (!name) {
    ctx.err('ERROR: the following arguments are required: -n/--name\n');
    return 255;
  }
  if (!cmd) {
    ctx.err('ERROR: the following arguments are required: command\n');
    return 255;
  }
  let doc: { stages?: Record<string, unknown> } = {};
  try {
    doc = (parseYaml(ctx.vfs.readFile(abs(p, 'dvc.yaml'))) ?? {}) as typeof doc;
  } catch {
    /* new file */
  }
  doc.stages ??= {};
  if (doc.stages[name] && !force) {
    ctx.err(`ERROR: Stage '${name}' already exists in 'dvc.yaml'. Use '--force' to overwrite.\n`);
    return 1;
  }
  s.cmd = cmd;
  for (const k of ['deps', 'params', 'outs'] as const) if (lists[k].length) s[k] = lists[k];
  const metrics = [...lists.metrics, ...metricsNoCache.map((m) => ({ [m]: { cache: false } }))];
  if (metrics.length) s.metrics = metrics;
  doc.stages[name] = s;
  ctx.vfs.writeFile(abs(p, 'dvc.yaml'), stringify(doc, { indentSeq: false, singleQuote: true }));
  for (const o of [...lists.outs, ...lists.metrics]) ignore(p, o);
  ctx.out(`Added stage '${name}' in 'dvc.yaml'\n`);
  gitHint(ctx, p, ['dvc.yaml', ...(lists.outs.length ? [ignoreFile(lists.outs[0])] : [])]);
  return 0;
}

const ignoreFile = (out: string) => (out.includes('/') ? out.replace(/\/[^/]+$/, '/.gitignore') : '.gitignore');

function status(ctx: CommandContext, p: Project, args: string[]): number {
  if (args.includes('-c') || args.includes('--cloud')) {
    const r = remoteDir(p, optValue(args, '-r', '--remote'));
    const lines = trackedOuts(p)
      .filter((o) => o.md5 && !objectsOf(ctx.vfs, r.dir, o.md5))
      .map((o) => `\tnew:                ${o.path}\n`);
    ctx.out(lines.length ? lines.join('') : `Cache and remote '${r.name}' are in sync.\n`);
    return 0;
  }
  let text = '';
  for (const f of readDvcFiles(p)) {
    const lines: string[] = [];
    for (const o of f.outs) {
      const h = hashPath(p, abs(p, o.path));
      if (!h) lines.push(`deleted:            ${o.path}`);
      else if (h.md5 !== o.md5) lines.push(`modified:           ${o.path}`);
    }
    if (lines.length) text += `${f.path}:\n\tchanged outs:\n${lines.map((l) => `\t\t${l}\n`).join('')}`;
  }
  const lock = readLock(p);
  for (const s of ordered(readStages(p))) {
    const c = stageChanges(p, s, lock[s.name]);
    if (!changed(c)) continue;
    text += `${s.name}:\n`;
    if (c.fresh || c.command) text += '\tchanged command\n';
    if (c.deps.length || c.params.length) {
      text += '\tchanged deps:\n' + c.deps.map((d) => `\t\t${d}\n`).join('');
      if (c.params.length) text += '\t\tparams.yaml:\n' + c.params.map((x) => `\t\t\t${x}\n`).join('');
    }
    if (c.outs.length) text += '\tchanged outs:\n' + c.outs.map((d) => `\t\t${d}\n`).join('');
  }
  ctx.out(text || 'Data and pipelines are up to date.\n');
  return 0;
}

// ------------------------------------------------------------------ metrics and params

function flatten(v: unknown, prefix = '', out: Record<string, unknown> = {}): Record<string, unknown> {
  if (v && typeof v === 'object' && !Array.isArray(v)) for (const [k, x] of Object.entries(v)) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  else if (prefix) out[prefix] = v;
  return out;
}

function metricFiles(p: Project): string[] {
  return readStages(p).flatMap((s) => s.outs.filter((o) => o.metric).map((o) => o.path));
}

function parseMetrics(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try {
    return flatten(JSON.parse(text));
  } catch {
    try {
      return flatten(parseYaml(text));
    } catch {
      return null;
    }
  }
}

function grid(rows: string[][]): string {
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => (r[i] ?? '').length)));
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(w[i]))).join('    ').trimEnd() + '\n').join('');
}

const fmt = (v: unknown) => (v === undefined || v === null ? '-' : typeof v === 'number' ? String(Math.round(v * 1e5) / 1e5) : String(v));

function metrics(ctx: CommandContext, p: Project, args: string[]): number {
  const [sub] = args;
  const files = metricFiles(p);
  if (sub === 'show') {
    const rows: string[][] = [];
    const keys = new Set<string>();
    const per = files.map((f) => {
      let t: string | null = null;
      try {
        t = ctx.vfs.readFile(abs(p, f));
      } catch {
        /* missing */
      }
      const m = parseMetrics(t) ?? {};
      Object.keys(m).forEach((k) => keys.add(k));
      return [f, m] as const;
    });
    if (!keys.size) {
      ctx.err('There are no metrics to display.\n');
      return 0;
    }
    rows.push(['Path', ...keys]);
    for (const [f, m] of per) rows.push([f, ...[...keys].map((k) => fmt(m[k]))]);
    ctx.out(grid(rows));
    return 0;
  }
  if (sub === 'diff') {
    const rows: string[][] = [['Path', 'Metric', 'HEAD', 'workspace', 'Change']];
    for (const f of files) {
      let now: string | null = null;
      try {
        now = ctx.vfs.readFile(abs(p, f));
      } catch {
        /* deleted */
      }
      const a = parseMetrics(atHead(p, f)) ?? {};
      const b = parseMetrics(now) ?? {};
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (a[k] === b[k]) continue;
        const change = typeof a[k] === 'number' && typeof b[k] === 'number' ? fmt((b[k] as number) - (a[k] as number)) : '-';
        rows.push([f, k, fmt(a[k]), fmt(b[k]), change]);
      }
    }
    if (rows.length > 1) ctx.out(grid(rows));
    return 0;
  }
  ctx.err(`opsipelago: dvc metrics ${sub ?? ''} is not simulated (show, diff)\n`);
  return 2;
}

function params(ctx: CommandContext, p: Project, args: string[]): number {
  if (args[0] !== 'diff') {
    ctx.err(`opsipelago: dvc params ${args[0] ?? ''} is not simulated (diff)\n`);
    return 2;
  }
  let now: unknown = {};
  try {
    now = parsePyYaml(ctx.vfs.readFile(abs(p, 'params.yaml')));
  } catch {
    /* none */
  }
  const head = atHead(p, 'params.yaml');
  const a = flatten(head ? parsePyYaml(head) : {});
  const b = flatten(now);
  const rows: string[][] = [['Path', 'Param', 'HEAD', 'workspace']];
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) rows.push(['params.yaml', k, fmt(a[k]), fmt(b[k])]);
  if (rows.length > 1) ctx.out(grid(rows));
  return 0;
}

function dag(ctx: CommandContext, p: Project): number {
  const stages = ordered(readStages(p));
  const dvcFiles = readDvcFiles(p).map((f) => f.path);
  const nodes = [...dvcFiles.filter((f) => stages.some((s) => s.deps.some((d) => f === d + '.dvc'))), ...stages.map((s) => s.name)];
  const box = (t: string) => [`+${'-'.repeat(t.length + 2)}+`, `| ${t} |`, `+${'-'.repeat(t.length + 2)}+`];
  const width = Math.max(...nodes.map((n) => n.length + 4), 0);
  const center = (l: string) => ' '.repeat(Math.floor((width - l.length) / 2)) + l;
  const lines: string[] = [];
  nodes.forEach((n, i) => {
    if (i) lines.push(center('*'), center('*'), center('*'));
    lines.push(...box(n).map(center));
  });
  ctx.out(lines.map((l) => l.trimEnd() + '\n').join(''));
  return 0;
}

export const dvc: CommandDef = {
  name: 'dvc',
  summary: 'data and pipeline versioning (Data Version Control)',
  run(ctx) {
    const [cmd, ...rest] = ctx.args;
    if (cmd === '--version' || cmd === 'version') {
      ctx.out(cmd === 'version' ? `DVC version: ${DVC_VERSION} (pip)\n-------------------------\nPlatform: Python 3.12.7 on Linux-6.8.0-x86_64-with-glibc2.39\n` : `${DVC_VERSION}\n`);
      return 0;
    }
    if (!cmd) {
      ctx.err('usage: dvc [-q | -v] [-h] [-V] [--cd <path>] COMMAND ...\nERROR: the following arguments are required: COMMAND\n');
      return 254;
    }
    if (cmd === 'init') return init(ctx);
    const known = ['add', 'remote', 'push', 'pull', 'fetch', 'checkout', 'status', 'stage', 'repro', 'metrics', 'params', 'dag', 'config'];
    if (!known.includes(cmd)) {
      ctx.err(`opsipelago: dvc ${cmd} is not simulated (${['init', ...known].join(', ')})\n`);
      return 2;
    }
    const p = project(ctx);
    if (!p) return 1;
    try {
      switch (cmd) {
        case 'add':
          return add(ctx, p, rest.filter((a) => !a.startsWith('-')));
        case 'remote':
          return remote(ctx, p, rest);
        case 'push':
          return push(ctx, p, rest);
        case 'fetch': {
          const f = fetchOuts(ctx, p, rest);
          ctx.out(f.fetched ? `${plural(f.fetched, 'file')} fetched\n` : 'Everything is up to date.\n');
          return 0;
        }
        case 'pull': {
          const f = fetchOuts(ctx, p, rest);
          const c = checkout(ctx, p, true);
          if (f.missing.length || c.missing.length) {
            ctx.out(c.lines.map((l) => l + '\n').join(''));
            missingError(ctx, [...f.missing, ...c.missing.filter((m) => !f.missing.includes(m))], 'pull data from the cloud');
            return 1;
          }
          const added = c.lines.filter((l) => l.startsWith('A')).length;
          const modified = c.lines.length - added;
          ctx.out(c.lines.map((l) => l + '\n').join('') + (c.lines.length ? [added && `${plural(added, 'file')} added`, modified && `${plural(modified, 'file')} modified`].filter(Boolean).join(' and ') + (f.fetched ? ` and ${plural(f.fetched, 'file')} fetched` : '') + '\n' : 'Everything is up to date.\n'));
          return 0;
        }
        case 'checkout': {
          const c = checkout(ctx, p);
          if (c.missing.length) {
            missingError(ctx, c.missing, 'checkout');
            return 1;
          }
          return 0;
        }
        case 'status':
          return status(ctx, p, rest);
        case 'stage':
          if (rest[0] === 'add') return stageAdd(ctx, p, rest.slice(1));
          if (rest[0] === 'list') {
            ctx.out(readStages(p).map((s) => `${s.name}  Outputs ${s.outs.map((o) => o.path).join(', ')}\n`).join(''));
            return 0;
          }
          ctx.err(`opsipelago: dvc stage ${rest[0] ?? ''} is not simulated (add, list)\n`);
          return 2;
        case 'repro':
          return repro(ctx, p, rest);
        case 'metrics':
          return metrics(ctx, p, rest);
        case 'params':
          return params(ctx, p, rest);
        case 'dag':
          return dag(ctx, p);
        case 'config': {
          const [key, value] = rest.filter((a) => !a.startsWith('-'));
          const m = /^(\w+)\.(\w+)$/.exec(key ?? '');
          if (!m) {
            ctx.err(`ERROR: configuration error - config file error: key '${key}' doesn't exist\n`);
            return 251;
          }
          const ini = readConfig(p);
          if (value === undefined) {
            const v = ini[m[1]]?.[m[2]];
            if (v === undefined) {
              ctx.err(`ERROR: configuration error - config file error: option '${key}' doesn't exist\n`);
              return 251;
            }
            ctx.out(v + '\n');
            return 0;
          }
          (ini[m[1]] ??= {})[m[2]] = value;
          writeConfig(p, ini);
          return 0;
        }
      }
    } catch (e) {
      if (e instanceof VfsError) {
        const errno = e.code === 'EACCES' ? '[Errno 13] Permission denied' : e.code === 'ENOENT' ? '[Errno 2] No such file or directory' : `[${e.code}] ${e.message}`;
        e = new DvcError(`${errno}: '${e.path}'`);
      }
      if (e instanceof DvcError) {
        ctx.err(`ERROR: ${cmd === 'push' ? 'failed to push data to the cloud - ' : cmd === 'pull' || cmd === 'fetch' ? 'failed to pull data from the cloud - ' : ''}${e.message}\n`);
        return 1;
      }
      throw e;
    }
    return 0;
  },
};
