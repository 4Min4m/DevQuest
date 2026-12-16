/** ln (symbolic links), readlink, realpath and stat. */
import type { CommandContext, CommandDef } from '../../shell/types';
import { basename, dirname, joinPath, normalize, splitPath } from '../../vfs/path';
import type { FsNode } from '../../vfs/types';
import { nodeSize } from '../../vfs/vfs';
import { errText, formatMode } from './util';

/** `target` relative to the directory `fromDir` (for ln -r). */
function relativeTo(fromDir: string, target: string): string {
  const a = splitPath(fromDir);
  const b = splitPath(target);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/') || '.';
}

export const ln: CommandDef = {
  name: 'ln',
  summary: 'make links between files (ln -s TARGET LINK_NAME)',
  run(ctx) {
    let symbolic = false;
    let force = false;
    let noDeref = false;
    let verbose = false;
    let relative = false;
    const ops: string[] = [];
    for (const a of ctx.args) {
      if (/^-[sfnvrT]+$/.test(a)) {
        symbolic ||= a.includes('s');
        force ||= a.includes('f');
        noDeref ||= a.includes('n') || a.includes('T');
        verbose ||= a.includes('v');
        relative ||= a.includes('r');
      } else if (a === '--symbolic') symbolic = true;
      else if (a === '--force') force = true;
      else if (a === '--no-dereference') noDeref = true;
      else if (a === '--verbose') verbose = true;
      else if (a === '--relative') relative = true;
      else if (a.startsWith('-') && a !== '-') {
        ctx.err(`ln: invalid option -- '${a.replace(/^-+/, '')}'\nTry 'ln --help' for more information.\n`);
        return 1;
      } else ops.push(a);
    }
    if (!ops.length) {
      ctx.err("ln: missing file operand\nTry 'ln --help' for more information.\n");
      return 1;
    }
    if (!symbolic) {
      ctx.err('opsipelago: hard links are not simulated; use a symbolic link (ln -s TARGET LINK_NAME)\n');
      return 1;
    }
    const last = ops.length > 1 ? ops[ops.length - 1] : '.';
    const targets = ops.length > 1 ? ops.slice(0, -1) : ops;
    const lastAbs = ctx.resolve(last);
    let intoDir = ctx.vfs.isDir(lastAbs);
    if (intoDir && noDeref) {
      try {
        intoDir = ctx.vfs.lstat(lastAbs).type === 'dir';
      } catch {
        /* missing */
      }
    }
    if (targets.length > 1 && !intoDir) {
      ctx.err(`ln: target '${last}' is not a directory\n`);
      return 1;
    }
    let code = 0;
    for (const target of targets) {
      const linkDisplay = intoDir ? joinPath(last, basename(target)).replace(/^\.\//, '') : last;
      const linkAbs = intoDir ? joinPath(lastAbs, basename(target)) : lastAbs;
      const stored = relative ? relativeTo(dirname(linkAbs), normalize(ctx.resolve(target))) : target;
      try {
        let exists = false;
        try {
          ctx.vfs.lstat(linkAbs);
          exists = true;
        } catch {
          /* free */
        }
        if (exists) {
          if (!force) {
            ctx.err(`ln: failed to create symbolic link '${linkDisplay}': File exists\n`);
            code = 1;
            continue;
          }
          if (ctx.vfs.lstat(linkAbs).type === 'dir') {
            ctx.err(`ln: '${linkDisplay}': cannot overwrite directory\n`);
            code = 1;
            continue;
          }
          ctx.vfs.remove(linkAbs);
        }
        ctx.vfs.symlink(stored, linkAbs);
        if (verbose) ctx.out(`'${linkDisplay}' -> '${stored}'\n`);
      } catch (e) {
        ctx.err(`ln: failed to create symbolic link '${linkDisplay}': ${errText(e)}\n`);
        code = 1;
      }
    }
    return code;
  },
};

export const readlink: CommandDef = {
  name: 'readlink',
  summary: 'print where a symbolic link points (-f: the canonical path)',
  run(ctx) {
    const canon = ctx.args.find((a) => /^-[fem]$/.test(a));
    const files = ctx.args.filter((a) => !a.startsWith('-'));
    if (!files.length) {
      ctx.err("readlink: missing operand\nTry 'readlink --help' for more information.\n");
      return 1;
    }
    let code = 0;
    for (const f of files) {
      const abs = ctx.resolve(f);
      try {
        if (canon) {
          if (canon === '-e' || ctx.vfs.exists(abs)) ctx.out(ctx.vfs.realpath(abs) + '\n');
          else ctx.out(joinPath(ctx.vfs.realpath(dirname(abs)), basename(abs)) + '\n');
        } else ctx.out(ctx.vfs.readlink(abs) + '\n');
      } catch {
        code = 1;
      }
    }
    return code;
  },
};

export const realpath: CommandDef = {
  name: 'realpath',
  summary: 'print the resolved absolute path',
  run(ctx) {
    const files = ctx.args.filter((a) => !a.startsWith('-'));
    const missingOk = ctx.args.includes('-m');
    if (!files.length) {
      ctx.err("realpath: missing operand\nTry 'realpath --help' for more information.\n");
      return 1;
    }
    let code = 0;
    for (const f of files) {
      const abs = ctx.resolve(f);
      try {
        ctx.out((ctx.vfs.exists(abs) || !missingOk ? ctx.vfs.realpath(abs) : abs) + '\n');
      } catch (e) {
        ctx.err(`realpath: ${f}: ${errText(e)}\n`);
        code = 1;
      }
    }
    return code;
  },
};

const pad2 = (n: number) => String(n).padStart(2, '0');
function statTime(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}.000000000 +0000`;
}

function inodeOf(path: string): number {
  let h = 2166136261;
  for (let i = 0; i < path.length; i++) h = Math.imul(h ^ path.charCodeAt(i), 16777619) >>> 0;
  return 100000 + (h % 900000);
}

const kind = (n: FsNode, size: number) => (n.type === 'dir' ? 'directory' : n.type === 'link' ? 'symbolic link' : size === 0 ? 'regular empty file' : 'regular file');

function ids(ctx: CommandContext, n: FsNode): { uid: number; gid: number } {
  const u = ctx.state.users.find((x) => x.name === n.owner);
  const g = ctx.state.groups?.find((x) => x.name === n.group);
  return { uid: u?.uid ?? 0, gid: g?.gid ?? u?.gid ?? 0 };
}

export const stat: CommandDef = {
  name: 'stat',
  summary: 'display file status (-c FORMAT, -L to follow links)',
  run(ctx) {
    let format: string | undefined;
    let follow = false;
    const files: string[] = [];
    for (let i = 0; i < ctx.args.length; i++) {
      const a = ctx.args[i];
      if (a === '-c' || a === '--format' || a === '--printf') format = ctx.args[++i] ?? '';
      else if (a.startsWith('--format=') || a.startsWith('--printf=')) format = a.slice(a.indexOf('=') + 1);
      else if (a === '-L' || a === '--dereference') follow = true;
      else if (a.startsWith('-')) {
        ctx.err(`opsipelago: stat option ${a} is not simulated (supported: -c FORMAT, -L)\n`);
        return 1;
      } else files.push(a);
    }
    if (!files.length) {
      ctx.err("stat: missing operand\nTry 'stat --help' for more information.\n");
      return 1;
    }
    let code = 0;
    for (const f of files) {
      const abs = ctx.resolve(f);
      let n: FsNode;
      try {
        n = follow ? ctx.vfs.lookup(abs) : ctx.vfs.lstat(abs);
      } catch (e) {
        ctx.err(`stat: cannot statx '${f}': ${errText(e)}\n`);
        code = 1;
        continue;
      }
      const size = nodeSize(n);
      const { uid, gid } = ids(ctx, n);
      const mode = (n.mode & 0o7777).toString(8).padStart(4, '0');
      const blocks = n.type === 'link' ? 0 : Math.ceil(size / 4096) * 8;
      const links = n.type === 'dir' ? 2 + Object.values(n.children).filter((c) => c.type === 'dir').length : 1;
      if (format !== undefined) {
        const map: Record<string, string> = {
          n: f, N: n.type === 'link' ? `'${f}' -> '${n.target}'` : `'${f}'`, s: String(size), a: String(Number.parseInt(mode, 8).toString(8)), A: formatMode(n), U: n.owner, G: n.group, u: String(uid), g: String(gid),
          F: kind(n, size), y: statTime(n.mtime), Y: String(Math.floor(n.mtime / 1000)), i: String(inodeOf(abs)), h: String(links), b: String(blocks), '%': '%',
        };
        ctx.out(format.replace(/%(.)/g, (m, c: string) => map[c] ?? m).replace(/\\n/g, '\n').replace(/\\t/g, '\t') + (ctx.args.some((a) => a.startsWith('--printf')) ? '' : '\n'));
        continue;
      }
      const name = n.type === 'link' ? `${f} -> ${n.target}` : f;
      const t = statTime(n.mtime);
      ctx.out(
        `  File: ${name}\n` +
          `  Size: ${String(size).padEnd(10)}\tBlocks: ${String(blocks).padEnd(10)} IO Block: 4096   ${kind(n, size)}\n` +
          `Device: 8,1\tInode: ${String(inodeOf(abs)).padEnd(11)} Links: ${links}\n` +
          `Access: (${mode}/${formatMode(n)})  Uid: (${String(uid).padStart(5)}/${n.owner.padStart(8)})   Gid: (${String(gid).padStart(5)}/${n.group.padStart(8)})\n` +
          `Access: ${t}\nModify: ${t}\nChange: ${t}\n Birth: -\n`,
      );
    }
    return code;
  },
};
