/** mount, umount, findmnt (incl. --verify) and the boot-time view of /etc/fstab used by the checks. */
import type { SimState } from '../state';
import type { CommandContext, CommandDef } from '../shell/types';
import { Vfs } from '../vfs/vfs';
import { attach, busy, canonical, detach, hasOption, inUse, mountOf, parseFstab, storageOf, SUPPORTED_FS, type FstabEntry } from './model';

export const FSTAB = '/etc/fstab';
const KNOWN_OPTS = /^(defaults|rw|ro|noatime|atime|relatime|strictatime|nodiratime|noexec|exec|nosuid|suid|nodev|dev|auto|noauto|nofail|user|nouser|users|owner|sync|async|discard|nodiscard|errors=(remount-ro|continue|panic)|x-systemd\.[\w.-]+(=.*)?|x-[\w.-]+(=.*)?|_netdev|usrquota|grpquota|prjquota|quota|uquota|gquota|pquota|noquota|uid=\d+|gid=\d+|umask=\d+|mode=\d+|size=\w+%?|pri=-?\d+|commit=\d+|data=\w+|barrier|nobarrier|inode64|lazytime|nolazytime|remount|bind|loop|comment=.*)$/;

export function fstabText(state: SimState): string {
  try {
    return new Vfs(state.fs, { name: 'root', groups: ['root'] }).readFile(FSTAB);
  } catch {
    return '';
  }
}

const fail = (target: string, dev: string) => `mount: ${target}: wrong fs type, bad option, bad superblock on ${dev}, missing codepage or helper program, or other error.\n       dmesg(1) may have more information after failed mount system call.`;

/** Why `source` cannot be mounted on `target` (or the canonical device and type when it can). */
export function checkMount(state: SimState, source: string, target: string, fstype: string | undefined, options: string): { error: string } | { dev: string; type: string } {
  const st = storageOf(state);
  const vfs = new Vfs(state.fs, { name: 'root', groups: ['root'] });
  if (!vfs.exists(target)) return { error: `mount: ${target}: mount point does not exist.` };
  if (!vfs.isDir(target)) return { error: `mount: ${target}: mount point is not a directory.` };
  const dev = canonical(st, source);
  if (!dev) return { error: /^(UUID|LABEL|PARTUUID)=/.test(source) ? `mount: ${target}: can't find ${source}.` : `mount: ${target}: special device ${source} does not exist.` };
  const f = st.fs[dev];
  if (st.pvs[dev]) return { error: `mount: ${target}: unknown filesystem type 'LVM2_member'.` };
  if (f?.type === 'swap') return { error: `mount: ${target}: unknown filesystem type 'swap'.` };
  if (fstype && fstype !== 'auto' && !SUPPORTED_FS.includes(fstype)) return { error: `mount: ${target}: unknown filesystem type '${fstype}'.` };
  if (!f || (fstype && fstype !== 'auto' && fstype !== f.type)) return { error: fail(target, dev) };
  if (options.split(',').some((o) => o && !KNOWN_OPTS.test(o))) return { error: fail(target, dev) };
  if (mountOf(state, dev) || st.mounts.some((m) => m.target === target) || state.disks.some((d) => d.mount === target)) return { error: `mount: ${target}: ${dev} already mounted or mount point busy.` };
  if (inUse(state, dev) && inUse(state, dev) !== 'mounted') return { error: `mount: ${target}: ${dev} already mounted or mount point busy.` };
  return { dev, type: f.type };
}

const shownOptions = (options: string) => {
  const o = options.split(',').filter((x) => x && x !== 'defaults' && x !== 'auto' && x !== 'nofail' && !x.startsWith('x-') && x !== '_netdev');
  if (!o.includes('ro')) o.unshift('rw');
  if (!o.some((x) => /atime$/.test(x))) o.splice(1, 0, 'relatime');
  return [...new Set(o)].join(',');
};

function doMount(state: SimState, source: string, target: string, fstype: string | undefined, options: string): string | undefined {
  const r = checkMount(state, source, target, fstype, options);
  if ('error' in r) return r.error;
  attach(state, r.dev, target, r.type, shownOptions(options));
  return undefined;
}

function needRoot(ctx: CommandContext, what: string): boolean {
  if (ctx.state.user === 'root') return false;
  ctx.err(what);
  return true;
}

/** The storage pack's `mount` (the core one lists mounts; this one also mounts). */
export function mountCommand(ctx: CommandContext): number {
  let type: string | undefined;
  let options = 'defaults';
  let all = false;
  const ops: string[] = [];
  for (let i = 0; i < ctx.args.length; i++) {
    const a = ctx.args[i];
    if (a === '-t' || a === '--types') type = ctx.args[++i];
    else if (a === '-o' || a === '--options') options = ctx.args[++i] ?? '';
    else if (a.startsWith('-o') && a.length > 2) options = a.slice(2);
    else if (a === '-a' || a === '--all') all = true;
    else if (a === '-v' || a === '--verbose') continue;
    else if (a === '--bind' || a === '-B' || a === '--move' || a === '-M') {
      ctx.err(`opsipelago: mount ${a} is not simulated\n`);
      return 1;
    } else ops.push(a);
  }
  if (!all && !ops.length) return -1; // list: the core command does it
  const target0 = ops[ops.length - 1];
  if (needRoot(ctx, `mount: ${target0 ? ctx.resolve(target0) : '/'}: must be superuser to use mount.\n`)) return 1;
  const { entries, errors } = parseFstab(fstabText(ctx.state));
  for (const line of errors) ctx.err(`mount: ${FSTAB}: parse error at line ${line} -- ignored\n`);
  if (all) {
    let code = 0;
    for (const e of entries) {
      if (e.fstype === 'swap' || e.target === '/' || hasOption(e.options, 'noauto') || ['proc', 'tmpfs', 'none', 'nfs'].includes(e.fstype)) continue;
      if (storageOf(ctx.state).mounts.some((m) => m.target === e.target)) continue;
      const err = doMount(ctx.state, e.source, e.target, e.fstype, e.options);
      if (err) {
        ctx.err(err + '\n');
        code = 32;
      }
    }
    return code;
  }
  if (options.split(',').includes('remount')) {
    const target = ctx.resolve(ops[0]);
    const m = storageOf(ctx.state).mounts.find((x) => x.target === target);
    if (!m) {
      ctx.err(`mount: ${target}: mount point not mounted or bad option.\n`);
      return 32;
    }
    m.options = shownOptions(options.split(',').filter((o) => o !== 'remount').join(',') || 'defaults');
    return 0;
  }
  let source: string;
  let target: string;
  if (ops.length === 1) {
    // One operand: look it up in /etc/fstab (by mount point or by device).
    const op = ops[0].startsWith('/') && !ops[0].startsWith('/dev/') ? ctx.resolve(ops[0]) : ops[0];
    const e = entries.find((x) => x.target === op || x.source === op);
    if (!e) {
      ctx.err(`mount: ${op}: can't find in ${FSTAB}.\n`);
      return 1;
    }
    source = e.source;
    target = e.target;
    type ??= e.fstype;
    if (options === 'defaults') options = e.options;
  } else {
    source = ops[0];
    target = ctx.resolve(ops[1]);
  }
  const err = doMount(ctx.state, source, target, type, options);
  if (err) {
    ctx.err(err + '\n');
    return 32;
  }
  return 0;
}

export const umount: CommandDef = {
  name: 'umount',
  summary: 'unmount a filesystem (by mount point or device)',
  run(ctx) {
    const ops = ctx.args.filter((a) => !a.startsWith('-'));
    if (ctx.args.includes('-a')) {
      ctx.err('opsipelago: umount -a is not simulated; unmount the filesystems one by one\n');
      return 1;
    }
    if (!ops.length) {
      ctx.err('Usage:\n umount [-hV]\n umount -a [options]\n umount [options] <source> | <directory>\n');
      return 1;
    }
    let code = 0;
    for (const op of ops) {
      const st = storageOf(ctx.state);
      const asDev = canonical(st, op);
      const target = asDev ? st.mounts.find((m) => m.source === asDev)?.target : ctx.resolve(op);
      if (needRoot(ctx, `umount: ${target ?? op}: must be superuser to unmount.\n`)) return 1;
      if (target === '/') {
        ctx.err('umount: /: target is busy.\n');
        code = 32;
        continue;
      }
      if (!target || !st.mounts.some((m) => m.target === target)) {
        if (!asDev && !ctx.vfs.exists(ctx.resolve(op))) ctx.err(`umount: ${op}: no mount point specified.\n`);
        else ctx.err(`umount: ${asDev ?? target}: not mounted.\n`);
        code = 32;
        continue;
      }
      if (busy(ctx.state, target) && !ctx.args.includes('-l')) {
        ctx.err(`umount: ${target}: target is busy.\n`);
        code = 32;
        continue;
      }
      detach(ctx.state, target);
    }
    return code;
  },
};

// ------------------------------------------------------------------ boot

export interface BootResult {
  entry: FstabEntry;
  ok: boolean;
  dev?: string;
  reason?: string;
}

/** What systemd would do with each line of /etc/fstab at the next boot. */
export function bootReport(state: SimState): BootResult[] {
  const st = storageOf(state);
  const vfs = new Vfs(state.fs, { name: 'root', groups: ['root'] });
  return parseFstab(fstabText(state)).entries.map((entry): BootResult => {
    if (entry.target === '/' || ['proc', 'tmpfs', 'none'].includes(entry.fstype)) return { entry, ok: true };
    const dev = canonical(st, entry.source) ?? (st.fs[entry.source] ? entry.source : undefined);
    if (!dev) return { entry, ok: false, reason: `can't find ${entry.source}` };
    const f = st.fs[dev];
    if (entry.fstype === 'swap') return f?.type === 'swap' ? { entry, ok: true, dev } : { entry, ok: false, dev, reason: `${dev} is not a swap area` };
    if (!f || (entry.fstype !== 'auto' && entry.fstype !== f.type)) return { entry, ok: false, dev, reason: `wrong fs type for ${dev}` };
    if (entry.options.split(',').some((o) => o && !KNOWN_OPTS.test(o))) return { entry, ok: false, dev, reason: `bad option in "${entry.options}"` };
    if (!vfs.exists(entry.target) || !vfs.isDir(entry.target)) return { entry, ok: false, dev, reason: `mount point ${entry.target} does not exist` };
    return { entry, ok: true, dev };
  });
}

// ------------------------------------------------------------------ findmnt

function verify(ctx: CommandContext, verbose: boolean): number {
  const st = storageOf(ctx.state);
  const { entries, errors: parseErrors } = parseFstab(fstabText(ctx.state));
  let errs = 0;
  let warns = 0;
  let out = '';
  for (const line of parseErrors) out += `${FSTAB}:${line}: parse error\n`;
  for (const e of entries) {
    const msgs: string[] = [];
    const E = (m: string) => (errs++, msgs.push(`   [E] ${m}`));
    const W = (m: string) => (warns++, msgs.push(`   [W] ${m}`));
    if (e.fstype !== 'swap' && !['proc', 'tmpfs', 'none'].includes(e.fstype)) {
      if (!ctx.vfs.exists(e.target)) E('unreachable on boot required target: No such file or directory');
      else if (!ctx.vfs.isDir(e.target)) E('target is not a directory');
      else if (verbose) msgs.push('   [ ] target exists');
    }
    if (!['proc', 'tmpfs', 'none'].includes(e.fstype) && e.target !== '/') {
      const tag = /^(UUID|LABEL|PARTUUID)=/.test(e.source);
      const dev = canonical(st, e.source) ?? (st.fs[e.source] ? e.source : undefined);
      if (!dev) {
        if (tag) E(`unreachable on-disk source: ${e.source.replace(/"/g, '')}`);
        else W(`unreachable source: ${e.source}: No such file or directory`);
      } else {
        if (verbose) msgs.push(tag ? `   [ ] ${e.source} translated to ${dev}` : `   [ ] source ${dev} exists`);
        const f = st.fs[dev];
        if (!SUPPORTED_FS.includes(e.fstype)) E(`unsupported filesystem type`);
        else if (!f) W('cannot detect on-disk filesystem type');
        else if (e.fstype !== 'auto' && e.fstype !== f.type) W(`${e.fstype} does not match with on-disk ${f.type}`);
        else if (verbose) msgs.push(`   [ ] FS type is ${f.type}`);
      }
    }
    if (msgs.length) out += `${e.target}\n${msgs.join('\n')}\n`;
  }
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
  if (!errs && !warns && !parseErrors.length) out += 'Success, no errors or warnings detected\n';
  else out += `\n${n(parseErrors.length, 'parse error')}, ${n(errs, 'error')}, ${n(warns, 'warning')}\n`;
  ctx.out(out);
  return errs || parseErrors.length ? 1 : 0;
}

export const findmnt: CommandDef = {
  name: 'findmnt',
  summary: 'list mounted filesystems; --verify checks /etc/fstab',
  run(ctx) {
    if (ctx.args.includes('--verify') || ctx.args.includes('-x')) return verify(ctx, ctx.args.includes('--verbose'));
    const noHead = ctx.args.includes('-n') || ctx.args.includes('--noheadings');
    const fstab = ctx.args.includes('-s') || ctx.args.includes('--fstab');
    const ti = ctx.args.findIndex((a) => a === '-t' || a === '--types');
    const type = ti >= 0 ? ctx.args[ti + 1] : undefined;
    const ops = ctx.args.filter((a, i) => !a.startsWith('-') && !(ti >= 0 && i === ti + 1));
    const st = storageOf(ctx.state);
    let rows: string[][];
    if (fstab) rows = parseFstab(fstabText(ctx.state)).entries.map((e) => [e.target, e.source, e.fstype, e.options]);
    else {
      rows = [
        ...ctx.state.disks.map((d) => [d.mount, d.filesystem, d.fstype ?? (d.filesystem === 'tmpfs' ? 'tmpfs' : 'ext4'), st.mounts.find((m) => m.target === d.mount)?.options ?? (d.filesystem === 'tmpfs' ? 'rw,nosuid,nodev' : 'rw,relatime')]),
        ['/proc', 'proc', 'proc', 'rw,nosuid,nodev,noexec,relatime'],
        ['/sys', 'sysfs', 'sysfs', 'rw,nosuid,nodev,noexec,relatime'],
      ].sort((a, b) => (a[0] === '/' ? -1 : b[0] === '/' ? 1 : a[0] < b[0] ? -1 : 1));
    }
    if (type) rows = rows.filter((r) => r[2] === type);
    if (ops.length) {
      const want = ops.map((o) => canonical(st, o) ?? (o.startsWith('/') ? ctx.resolve(o) : o));
      rows = rows.filter((r) => want.includes(r[0]) || want.includes(r[1]) || want.includes(canonical(st, r[1]) ?? ''));
      if (!rows.length) return 1;
    } else if (!fstab && !type) {
      rows = rows.map((r, i) => (i === 0 ? r : [`${i === rows.length - 1 ? '└─' : '├─'}${r[0]}`, ...r.slice(1)]));
    }
    if (!rows.length) return 1;
    const all = noHead ? rows : [['TARGET', 'SOURCE', 'FSTYPE', 'OPTIONS'], ...rows];
    const w = [0, 1, 2].map((i) => Math.max(...all.map((r) => r[i].length)));
    ctx.out(all.map((r) => r.map((c, i) => (i < 3 ? c.padEnd(w[i]) : c)).join(' ') + '\n').join(''));
    return 0;
  },
};
