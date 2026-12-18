/**
 * zip and unzip. Like tar (archive.ts), an archive is a file holding a marker and its members as JSON,
 * so it survives cp and S3 and Lambda can read the code inside (`readZip`).
 */
import type { CommandContext, CommandDef } from '../../shell/types';
import { basename, joinPath, normalize } from '../../vfs/path';
import { errText } from './util';

export const ZIP_MAGIC = 'PK\u0003\u0004devquest-zip\n';

export interface ZipMember {
  path: string;
  dir?: boolean;
  content?: string;
  mode: number;
  mtime: number;
}

export const isZip = (s: string) => s.startsWith(ZIP_MAGIC);

export function readZip(s: string): ZipMember[] | null {
  if (!isZip(s)) return null;
  try {
    return JSON.parse(s.slice(ZIP_MAGIC.length)).members as ZipMember[];
  } catch {
    return null;
  }
}

export const writeZip = (members: ZipMember[]) => ZIP_MAGIC + JSON.stringify({ members });

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** zip's "(deflated N%)": deterministic, larger and repetitive text compresses better. */
function ratio(content: string): string {
  const n = bytes(content);
  if (n < 40) return 'stored 0%';
  const distinct = new Set(content).size;
  const pct = Math.max(1, Math.min(85, Math.round(20 + Math.log2(n) * 4 - distinct / 4)));
  return `deflated ${pct}%`;
}

function setSize(ctx: CommandContext, abs: string, size: number): void {
  try {
    const n = ctx.vfs.lookup(abs);
    if (n.type === 'file') n.size = Math.max(22, Math.round(size));
  } catch {
    /* gone */
  }
}

export const zip: CommandDef = {
  name: 'zip',
  summary: 'package files into a .zip archive (-r recurse, -j junk paths, -q quiet)',
  run(ctx) {
    let recurse = false;
    let junk = false;
    let quiet = false;
    const names: string[] = [];
    for (const a of ctx.args) {
      if (/^-[rjqX9]+$/.test(a)) {
        recurse ||= a.includes('r');
        junk ||= a.includes('j');
        quiet ||= a.includes('q');
      } else if (a === '--recurse-paths') recurse = true;
      else if (a.startsWith('-') && a !== '-') {
        ctx.err(`zip error: Invalid command arguments (opsipelago: option ${a} is not simulated)\n`);
        return 16;
      } else names.push(a);
    }
    if (!names.length) {
      ctx.err('zip error: Invalid command arguments (nothing to select from)\n');
      return 16;
    }
    let archive = names.shift()!;
    if (!/\.[^/]+$/.test(basename(archive))) archive += '.zip';
    const outAbs = ctx.resolve(archive);
    let members: ZipMember[] = [];
    if (ctx.vfs.exists(outAbs)) members = readZip(ctx.vfs.readFile(outAbs)) ?? [];
    if (!names.length) {
      ctx.err(`\nzip error: Nothing to do! (${archive})\n`);
      return 12;
    }
    let added = 0;
    const put = (m: ZipMember) => {
      const i = members.findIndex((x) => x.path === m.path);
      if (!quiet) ctx.out(`${i >= 0 ? 'updating' : '  adding'}: ${m.path}${m.dir ? '' : ''} (${m.dir ? 'stored 0%' : ratio(m.content ?? '')})\n`);
      if (i >= 0) members[i] = m;
      else members.push(m);
      added++;
    };
    for (const name of names) {
      const abs = ctx.resolve(name);
      let node;
      try {
        node = ctx.vfs.lookup(abs);
      } catch {
        ctx.err(`\tzip warning: name not matched: ${name}\n`);
        continue;
      }
      const rel = name.replace(/^(\.\/)+/, '').replace(/^\/+/, '').replace(/\/+$/, '').replace(/^\.$/, '');
      if (node.type === 'dir') {
        if (junk) continue;
        if (rel) put({ path: rel + '/', dir: true, mode: node.mode, mtime: node.mtime });
        if (!recurse) continue;
        const walk = (dir: string, prefix: string) => {
          const d = ctx.vfs.lookup(dir);
          if (d.type !== 'dir') return;
          for (const child of Object.keys(d.children).sort()) {
            const p = joinPath(dir, child);
            const n = d.children[child];
            if (n.type === 'dir') {
              put({ path: `${prefix}${child}/`, dir: true, mode: n.mode, mtime: n.mtime });
              walk(p, `${prefix}${child}/`);
            } else if (n.type === 'file') {
              try {
                put({ path: `${prefix}${child}`, content: ctx.vfs.readFile(p), mode: n.mode, mtime: n.mtime });
              } catch (e) {
                ctx.err(`\tzip warning: could not open for reading: ${prefix}${child}: ${errText(e)}\n`);
              }
            }
          }
        };
        walk(abs, rel ? rel + '/' : '');
        continue;
      }
      try {
        put({ path: junk ? basename(rel) : rel, content: ctx.vfs.readFile(abs), mode: node.mode, mtime: node.mtime });
      } catch (e) {
        ctx.err(`\tzip warning: could not open for reading: ${name}: ${errText(e)}\n`);
      }
    }
    if (!added) {
      ctx.err(`\nzip error: Nothing to do! (${archive})\n`);
      return 12;
    }
    try {
      ctx.vfs.writeFile(outAbs, writeZip(members));
      setSize(ctx, outAbs, members.reduce((s, m) => s + 76 + m.path.length * 2 + bytes(m.content ?? '') * 0.55, 22));
    } catch (e) {
      ctx.err(`zip I/O error: ${errText(e)}\nzip error: Could not create output file (${archive})\n`);
      return 15;
    }
    return 0;
  },
};

const two = (n: number) => String(n).padStart(2, '0');
const stamp = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
};

export const unzip: CommandDef = {
  name: 'unzip',
  summary: 'list (-l) or extract .zip archives (-d DIR, -o overwrite, -q quiet)',
  run(ctx) {
    let list = false;
    let quiet = false;
    let dir: string | undefined;
    const names: string[] = [];
    for (let i = 0; i < ctx.args.length; i++) {
      const a = ctx.args[i];
      if (a === '-d') dir = ctx.args[++i];
      else if (/^-[loqn]+$/.test(a)) {
        list ||= a.includes('l');
        quiet ||= a.includes('q');
      } else if (a.startsWith('-')) {
        ctx.err(`opsipelago: unzip ${a} is not simulated\n`);
        return 10;
      } else names.push(a);
    }
    const file = names.shift();
    if (!file) {
      ctx.err('UnZip 6.00 of 20 April 2009, by Debian. Original by Info-ZIP.\n\nUsage: unzip [-Z] [-opts[modifiers]] file[.zip] [list] [-x xlist] [-d exdir]\n');
      return 0;
    }
    const candidates = [file, `${file}.zip`, `${file}.ZIP`];
    const found = candidates.find((c) => ctx.vfs.exists(ctx.resolve(c)) && !ctx.vfs.isDir(ctx.resolve(c)));
    if (!found) {
      ctx.err(`unzip:  cannot find or open ${file}, ${file}.zip or ${file}.ZIP.\n`);
      return 9;
    }
    const members = readZip(ctx.vfs.readFile(ctx.resolve(found)));
    if (!members) {
      ctx.err(`  End-of-central-directory signature not found.  Either this file is not\n  a zipfile, or it constitutes one disk of a multi-part archive.  In the\n  latter case the central directory and zipfile comment will be found on\n  the last disk(s) of this archive.\nunzip:  cannot find zipfile directory in one of ${file} or\n        ${file}.zip, and cannot find ${file}.ZIP, period.\n`);
      return 9;
    }
    const wanted = members.filter((m) => !names.length || names.includes(m.path));
    if (list) {
      ctx.out(`Archive:  ${found}\n  Length      Date    Time    Name\n---------  ---------- -----   ----\n`);
      let total = 0;
      for (const m of wanted) {
        const n = bytes(m.content ?? '');
        total += n;
        ctx.out(`${String(n).padStart(9)}  ${stamp(m.mtime)}   ${m.path}\n`);
      }
      ctx.out(`---------                     -------\n${String(total).padStart(9)}                     ${wanted.length} file${wanted.length === 1 ? '' : 's'}\n`);
      return 0;
    }
    const base = dir ? ctx.resolve(dir) : ctx.state.cwd;
    if (!quiet) ctx.out(`Archive:  ${found}\n`);
    try {
      ctx.vfs.mkdir(base, { parents: true });
    } catch (e) {
      ctx.err(`unzip: ${dir}: ${errText(e)}\n`);
      return 50;
    }
    for (const m of wanted) {
      const abs = normalize(joinPath(base, m.path));
      try {
        if (m.dir) {
          ctx.vfs.mkdir(abs, { parents: true });
          if (!quiet) ctx.out(`   creating: ${dir ? joinPath(dir, m.path) : m.path}\n`);
          continue;
        }
        ctx.vfs.mkdir(abs.replace(/\/[^/]+$/, '') || '/', { parents: true });
        ctx.vfs.writeFile(abs, m.content ?? '');
        ctx.vfs.chmod(abs, m.mode);
        if (!quiet) ctx.out(`  inflating: ${dir ? joinPath(dir, m.path) : m.path}  \n`);
      } catch (e) {
        ctx.err(`error:  cannot create ${m.path}\n        ${errText(e)}\n`);
      }
    }
    return 0;
  },
};
