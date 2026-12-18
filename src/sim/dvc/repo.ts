/**
 * DVC's model: a project root with `.dvc/`, a content-addressed cache (md5), `.dvc` files and
 * `dvc.yaml`/`dvc.lock` that point at outputs, and remotes (local directories here) that hold copies.
 */
import { parse as parseYaml, stringify } from 'yaml';
import { commitTree, findRepo, headSha } from '../git';
import type { SimState } from '../state';
import { dirname, joinPath } from '../vfs/path';
import type { Vfs } from '../vfs/vfs';
import { md5 } from '../ml/md5';
import { parsePyYaml } from '../ml/pyyaml';

export const DVC_VERSION = '3.56.0';

export class DvcError extends Error {}

export interface Out {
  path: string;
  md5?: string;
  size?: number;
  nfiles?: number;
  cache?: boolean;
}

export interface Hashed {
  md5: string;
  size: number;
  nfiles?: number;
  /** For a directory: relpath → md5 of each file; every file's content by md5. */
  entries?: { relpath: string; md5: string }[];
  blobs: Record<string, string>;
}

export interface Project {
  root: string;
  vfs: Vfs;
  state: SimState;
}

export function findRoot(vfs: Vfs, cwd: string): string | null {
  let dir = cwd;
  for (;;) {
    if (vfs.isDir(joinPath(dir, '.dvc'))) return dir;
    if (dir === '/') return null;
    dir = dirname(dir);
  }
}

export function gitRoot(vfs: Vfs, cwd: string): string | null {
  let dir = cwd;
  for (;;) {
    if (vfs.exists(joinPath(dir, '.git'))) return dir;
    if (dir === '/') return null;
    dir = dirname(dir);
  }
}

export const abs = (p: Project, rel: string) => (rel.startsWith('/') ? rel : joinPath(p.root, rel));

export function rel(p: Project, absPath: string): string {
  return absPath === p.root ? '.' : absPath.startsWith(p.root + '/') ? absPath.slice(p.root.length + 1) : absPath;
}

// ------------------------------------------------------------------ config

export type Ini = Record<string, Record<string, string>>;

export function readConfig(p: Project): Ini {
  const out: Ini = {};
  let section = '';
  let text = '';
  try {
    text = p.vfs.readFile(abs(p, '.dvc/config'));
  } catch {
    return out;
  }
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const s = /^\[\s*'?(.+?)'?\s*\]$/.exec(line);
    if (s) out[(section = s[1])] ??= {};
    else if (line.includes('=') && section) {
      const i = line.indexOf('=');
      out[section][line.slice(0, i).trim()] = line.slice(i + 1).trim();
    }
  }
  return out;
}

export function writeConfig(p: Project, ini: Ini): void {
  const text = Object.entries(ini)
    .sort(([a], [b]) => (a === 'core' ? -1 : b === 'core' ? 1 : 0))
    .map(([name, kv]) => `${name.includes(' ') ? `['${name}']` : `[${name}]`}\n${Object.entries(kv).map(([k, v]) => `    ${k} = ${v}\n`).join('')}`)
    .join('');
  p.vfs.writeFile(abs(p, '.dvc/config'), text);
}

export function remotes(ini: Ini): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, kv] of Object.entries(ini)) {
    const m = /^remote "(.+)"$/.exec(name);
    if (m && kv.url) out[m[1]] = kv.url;
  }
  return out;
}

/** The remote's directory, or an error in DVC's words. */
export function remoteDir(p: Project, name?: string): { name: string; dir: string } {
  const ini = readConfig(p);
  const all = remotes(ini);
  const chosen = name ?? ini.core?.remote;
  if (!chosen) {
    throw new DvcError(`config file error: no remote specified in ${abs(p, '.dvc/config')}. Setup default remote with\n    dvc remote default <remote name>\nor use:\n    dvc push -r <remote name>`);
  }
  const url = all[chosen];
  if (!url) throw new DvcError(`config file error: remote '${chosen}' doesn't exist.`);
  if (/^[a-z0-9]+:\/\//i.test(url)) throw new DvcError(`opsipelago: remote type '${url.split(':')[0]}' is not simulated; use a local or mounted directory (e.g. /mnt/dvc-storage)`);
  return { name: chosen, dir: url.startsWith('/') ? url : joinPath(p.root, url) };
}

// ------------------------------------------------------------------ hashing and cache

export function hashPath(p: Project, absPath: string): Hashed | null {
  const v = p.vfs;
  if (!v.exists(absPath)) return null;
  if (!v.isDir(absPath)) {
    const c = v.readFile(absPath);
    const h = md5(c);
    return { md5: h, size: new TextEncoder().encode(c).length, blobs: { [h]: c } };
  }
  const entries: { relpath: string; md5: string }[] = [];
  const blobs: Record<string, string> = {};
  let size = 0;
  v.walk(absPath, (path, node) => {
    if (node.type !== 'file') return;
    const c = v.readFile(path);
    const h = md5(c);
    blobs[h] = c;
    size += new TextEncoder().encode(c).length;
    entries.push({ relpath: path.slice(absPath.length + 1), md5: h });
  });
  entries.sort((a, b) => (a.relpath < b.relpath ? -1 : 1));
  const manifest = JSON.stringify(entries.map((e) => ({ md5: e.md5, relpath: e.relpath })));
  const h = md5(manifest) + '.dir';
  blobs[h] = manifest;
  return { md5: h, size, nfiles: entries.length, entries, blobs };
}

export const objectPath = (base: string, h: string) => `${base}/files/md5/${h.slice(0, 2)}/${h.slice(2)}`;
export const cacheDir = (p: Project) => abs(p, '.dvc/cache');

export function store(v: Vfs, base: string, blobs: Record<string, string>): number {
  let n = 0;
  for (const [h, c] of Object.entries(blobs)) {
    const path = objectPath(base, h);
    if (v.exists(path)) continue;
    v.mkdir(dirname(path), { parents: true });
    v.writeFile(path, c);
    n++;
  }
  return n;
}

export function readObject(v: Vfs, base: string, h: string): string | null {
  try {
    return v.readFile(objectPath(base, h));
  } catch {
    return null;
  }
}

/** Every object an output needs (a directory's manifest and files). Null = something is missing from `base`. */
export function objectsOf(v: Vfs, base: string, h: string): Record<string, string> | null {
  const top = readObject(v, base, h);
  if (top === null) return null;
  const out: Record<string, string> = { [h]: top };
  if (h.endsWith('.dir')) {
    for (const e of JSON.parse(top) as { md5: string; relpath: string }[]) {
      const c = readObject(v, base, e.md5);
      if (c === null) return null;
      out[e.md5] = c;
    }
  }
  return out;
}

/** Put an output back in the workspace from the cache. */
export function materialize(p: Project, out: Out): 'A' | 'M' | null {
  if (!out.md5) return null;
  const target = abs(p, out.path);
  const current = hashPath(p, target);
  if (current?.md5 === out.md5) return null;
  const objs = objectsOf(p.vfs, cacheDir(p), out.md5);
  if (!objs) throw new DvcError(`missing:${out.path}:${out.md5}`);
  if (current) p.vfs.remove(target, { recursive: true });
  p.vfs.mkdir(dirname(target), { parents: true });
  if (out.md5.endsWith('.dir')) {
    p.vfs.mkdir(target, { parents: true });
    for (const e of JSON.parse(objs[out.md5]) as { md5: string; relpath: string }[]) {
      const f = joinPath(target, e.relpath);
      p.vfs.mkdir(dirname(f), { parents: true });
      p.vfs.writeFile(f, objs[e.md5]);
    }
  } else p.vfs.writeFile(target, objs[out.md5]);
  return current ? 'M' : 'A';
}

// ------------------------------------------------------------------ .gitignore

export function ignore(p: Project, outPath: string): string {
  const target = abs(p, outPath);
  const dir = dirname(target);
  const file = joinPath(dir, '.gitignore');
  const entry = '/' + target.slice(dir.length + 1);
  let text = '';
  try {
    text = p.vfs.readFile(file);
  } catch {
    /* new file */
  }
  if (!text.split('\n').includes(entry)) p.vfs.mkdir(dir, { parents: true }), p.vfs.writeFile(file, text + (text && !text.endsWith('\n') ? '\n' : '') + entry + '\n');
  return rel(p, file);
}

// ------------------------------------------------------------------ .dvc files, dvc.yaml, dvc.lock

export interface DvcFile {
  path: string;
  outs: Out[];
}

export function readDvcFiles(p: Project): DvcFile[] {
  const files: DvcFile[] = [];
  p.vfs.walk(p.root, (path, node) => {
    if (node.type !== 'file' || !path.endsWith('.dvc') || path.includes('/.dvc/') || path.includes('/.git/')) return;
    const doc = parseYaml(p.vfs.readFile(path)) as { outs?: Out[] } | null;
    const dir = rel(p, dirname(path));
    files.push({ path: rel(p, path), outs: (doc?.outs ?? []).map((o) => ({ ...o, path: dir === '.' ? o.path : `${dir}/${o.path}` })) });
  });
  return files;
}

export function writeDvcFile(p: Project, out: Out & Hashed): string {
  const file = abs(p, out.path) + '.dvc';
  const entry: Record<string, unknown> = { md5: out.md5, size: out.size };
  if (out.nfiles !== undefined) entry.nfiles = out.nfiles;
  entry.hash = 'md5';
  entry.path = out.path.split('/').pop();
  p.vfs.writeFile(file, stringify({ outs: [entry] }, { indentSeq: false, singleQuote: true }));
  return rel(p, file);
}

export interface Stage {
  name: string;
  cmd: string;
  deps: string[];
  params: string[];
  outs: { path: string; cache: boolean; metric: boolean }[];
}

function outList(raw: unknown, metric: boolean): Stage['outs'] {
  return ((raw as unknown[]) ?? []).map((o) => {
    if (typeof o === 'string') return { path: o, cache: !metric, metric };
    const [path, opts] = Object.entries(o as Record<string, { cache?: boolean } | null>)[0];
    return { path, cache: opts?.cache ?? !metric, metric };
  });
}

export function readStages(p: Project): Stage[] {
  let text: string;
  try {
    text = p.vfs.readFile(abs(p, 'dvc.yaml'));
  } catch {
    return [];
  }
  let doc: { stages?: Record<string, Record<string, unknown>> };
  try {
    doc = (parseYaml(text) ?? {}) as typeof doc;
  } catch (e) {
    throw new DvcError(`unable to read: 'dvc.yaml', YAML file structure is corrupted: ${(e as Error).message.split('\n')[0]}`);
  }
  return Object.entries(doc.stages ?? {}).map(([name, s]) => {
    if (!s || typeof s.cmd !== 'string') throw new DvcError(`dvc.yaml: 'stages.${name}' must have a 'cmd'`);
    return {
      name,
      cmd: s.cmd,
      deps: (s.deps as string[]) ?? [],
      params: ((s.params as unknown[]) ?? []).flatMap((x) => (typeof x === 'string' ? [x] : Object.values(x as Record<string, string[]>).flat())),
      outs: [...outList(s.outs, false), ...outList(s.metrics, true)],
    };
  });
}

export interface LockStage {
  cmd: string;
  deps?: { path: string; md5: string; size: number }[];
  params?: Record<string, Record<string, unknown>>;
  outs?: (Out & { hash?: string })[];
}

export function readLock(p: Project): Record<string, LockStage> {
  try {
    return ((parseYaml(p.vfs.readFile(abs(p, 'dvc.lock'))) as { stages?: Record<string, LockStage> })?.stages ?? {}) as Record<string, LockStage>;
  } catch {
    return {};
  }
}

export function writeLock(p: Project, stages: Record<string, LockStage>): void {
  p.vfs.writeFile(abs(p, 'dvc.lock'), stringify({ schema: '2.0', stages }, { indentSeq: false, singleQuote: true }));
}

/** `train.C` → the value in params.yaml (a whole section when the key has no dot). */
export function paramValues(p: Project, keys: string[]): Record<string, unknown> {
  let doc: Record<string, unknown> = {};
  try {
    doc = (parsePyYaml(p.vfs.readFile(abs(p, 'params.yaml'))) ?? {}) as Record<string, unknown>;
  } catch {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    let v: unknown = doc;
    for (const part of k.split('.')) v = v && typeof v === 'object' ? (v as Record<string, unknown>)[part] : undefined;
    if (v !== undefined) out[k] = v;
  }
  return out;
}

/** Every output DVC knows about: from .dvc files and the lock file. */
export function trackedOuts(p: Project): Out[] {
  const outs = readDvcFiles(p).flatMap((f) => f.outs);
  let stages: Stage[] = [];
  try {
    stages = readStages(p);
  } catch {
    /* a broken dvc.yaml: only the .dvc files count */
  }
  const uncached = new Set(stages.flatMap((s) => s.outs.filter((o) => !o.cache).map((o) => o.path)));
  for (const s of Object.values(readLock(p))) for (const o of s.outs ?? []) if (o.cache !== false && !uncached.has(o.path)) outs.push(o);
  return outs;
}

/** A file's content at HEAD in the project's Git repository (null when absent). */
export function atHead(p: Project, path: string): string | null {
  const repo = findRepo(p.state, p.vfs, p.root);
  if (!repo) return null;
  const sha = headSha(repo);
  if (!sha) return null;
  const relToGit = abs(p, path).slice(repo.root === '/' ? 1 : repo.root.length + 1);
  const entry = commitTree(repo, sha)[relToGit];
  return entry ? (repo.objects.blobs[entry.sha] ?? null) : null;
}

export function gitTracked(p: Project, path: string): boolean {
  const repo = findRepo(p.state, p.vfs, p.root);
  if (!repo) return false;
  const r = abs(p, path).slice(repo.root === '/' ? 1 : repo.root.length + 1);
  return Object.keys(repo.index).some((k) => k === r || k.startsWith(r + '/'));
}
