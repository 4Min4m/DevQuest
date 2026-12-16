/**
 * tar, gzip/gunzip/zcat and file. Archives are files whose content starts with a marker and holds the
 * members as JSON (sizes are set to plausible values), so they survive cp, ssh pipes and snapshots.
 */
import type { CommandContext, CommandDef } from '../../shell/types';
import { basename, joinPath, normalize } from '../../vfs/path';
import type { FsNode } from '../../vfs/types';
import { errText, formatMode } from './util';
import { patternToRegExp } from '../../shell/glob';
import { isZip } from './zip';

const TAR_MAGIC = '\u0000devquest-tar\u0000\n';
const GZ_MAGIC = '\u001f\u008bdevquest-gzip\n';

interface Member {
  path: string;
  type: 'file' | 'dir' | 'link';
  mode: number;
  owner: string;
  group: string;
  mtime: number;
  content?: string;
  target?: string;
}

export const isTar = (s: string) => s.startsWith(TAR_MAGIC);
export const isGzip = (s: string) => s.startsWith(GZ_MAGIC);

function gzipText(name: string, content: string): string {
  return GZ_MAGIC + JSON.stringify({ name, content });
}

function gunzipText(s: string): { name: string; content: string } | null {
  if (!isGzip(s)) return null;
  try {
    return JSON.parse(s.slice(GZ_MAGIC.length));
  } catch {
    return null;
  }
}

function setSize(ctx: CommandContext, abs: string, size: number): void {
  try {
    const n = ctx.vfs.lookup(abs);
    if (n.type === 'file') n.size = Math.max(20, Math.round(size));
  } catch {
    /* gone */
  }
}

const tarSize = (members: Member[]) => Math.ceil((members.reduce((s, m) => s + 512 + Math.ceil(new TextEncoder().encode(m.content ?? '').length / 512) * 512, 0) + 1024) / 10240) * 10240;

const two = (n: number) => String(n).padStart(2, '0');
const tarDate = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
};

export const tar: CommandDef = {
  name: 'tar',
  summary: 'create, list and extract archives (-c -t -x, -z, -f FILE, -C DIR, -v)',
  run(ctx) {
    const args = [...ctx.args];
    // The first argument may be bundled without a dash: `tar czf x.tgz dir`.
    if (args[0] && !args[0].startsWith('-') && /^[ctxzvfpCjJ]+$/.test(args[0])) args[0] = '-' + args[0];
    let mode: 'c' | 't' | 'x' | null = null;
    let gz = false;
    let verbose = false;
    let file: string | undefined;
    let dir: string | undefined;
    const excludes: RegExp[] = [];
    const names: string[] = [];
    const fail = (msg: string, code = 2) => {
      ctx.err(msg + '\n');
      return code;
    };
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a.startsWith('--exclude=')) excludes.push(patternToRegExp(a.slice(10)));
      else if (a === '--exclude') excludes.push(patternToRegExp(args[++i] ?? ''));
      else if (a === '--gzip' || a === '--gunzip') gz = true;
      else if (a === '--create' || a === '--list' || a === '--extract' || a === '--get') mode = a === '--create' ? 'c' : a === '--list' ? 't' : 'x';
      else if (a.startsWith('--file=')) file = a.slice(7);
      else if (a.startsWith('--directory=')) dir = a.slice(12);
      else if (a === '--verbose') verbose = true;
      else if (/^-[A-Za-z]+$/.test(a)) {
        const flags = a.slice(1);
        for (let k = 0; k < flags.length; k++) {
          const f = flags[k];
          if (f === 'c' || f === 't' || f === 'x') {
            if (mode && mode !== f) return fail("tar: You may not specify more than one '-Acdtrux', '--delete' or  '--test-label' option\nTry 'tar --help' or 'tar --usage' for more information.");
            mode = f;
          } else if (f === 'z') gz = true;
          else if (f === 'v') verbose = true;
          else if (f === 'p' || f === 'o') continue;
          else if (f === 'f' || f === 'C') {
            const v = k < flags.length - 1 ? flags.slice(k + 1) : args[++i];
            if (v === undefined) return fail(`tar: option requires an argument -- '${f}'\nTry 'tar --help' or 'tar --usage' for more information.`);
            if (f === 'f') file = v;
            else dir = v;
            break;
          } else if (f === 'j' || f === 'J') return fail(`opsipelago: tar -${f} (${f === 'j' ? 'bzip2' : 'xz'}) is not simulated; use -z (gzip)`, 1);
          else return fail(`tar: invalid option -- '${f}'\nTry 'tar --help' or 'tar --usage' for more information.`);
        }
      } else names.push(a);
    }
    if (!mode) return fail("tar: You must specify one of the '-Acdtrux', '--delete' or '--test-label' options\nTry 'tar --help' or 'tar --usage' for more information.");
    const base = dir ? ctx.resolve(dir) : ctx.state.cwd;
    if (dir && !ctx.vfs.isDir(base)) return fail(`tar: ${dir}: Cannot open: No such file or directory\ntar: Error is not recoverable: exiting now`);
    if (mode === 'c') {
      if (!file) return fail('tar: Refusing to write archive contents to terminal (missing -f option?)\ntar: Error is not recoverable: exiting now');
      if (!names.length) return fail('tar: Cowardly refusing to create an empty archive\nTry \'tar --help\' or \'tar --usage\' for more information.');
      const members: Member[] = [];
      let code = 0;
      let warned = false;
      for (const name of names) {
        const abs = normalize(name.startsWith('/') ? name : joinPath(base, name));
        if (name.startsWith('/') && !warned) {
          ctx.err("tar: Removing leading `/' from member names\n");
          warned = true;
        }
        let top: FsNode;
        try {
          top = ctx.vfs.lstat(abs);
        } catch (e) {
          ctx.err(`tar: ${name}: Cannot stat: ${errText(e)}\n`);
          code = 2;
          continue;
        }
        const rel = name.replace(/^\/+/, '').replace(/\/+$/, '') || '.';
        const add = (path: string, node: FsNode, member: string) => {
          if (excludes.some((re) => re.test(basename(path)) || re.test(member))) return;
          const m: Member = { path: member, type: node.type, mode: node.mode, owner: node.owner, group: node.group, mtime: node.mtime };
          if (node.type === 'file') {
            try {
              m.content = ctx.vfs.readFile(path);
            } catch (e) {
              ctx.err(`tar: ${member}: Cannot open: ${errText(e)}\n`);
              code = 2;
              return;
            }
          }
          if (node.type === 'link') m.target = node.target;
          members.push(m);
          if (verbose) ctx.out(member + (node.type === 'dir' ? '/' : '') + '\n');
          if (node.type === 'dir') for (const child of Object.keys(node.children).sort()) add(joinPath(path, child), node.children[child], `${member}/${child}`);
        };
        add(abs, top, rel);
      }
      const archive = TAR_MAGIC + JSON.stringify({ members });
      const outAbs = ctx.resolve(file);
      try {
        ctx.vfs.writeFile(outAbs, gz ? gzipText(basename(file).replace(/\.(tgz|gz)$/, '.tar'), archive) : archive);
        setSize(ctx, outAbs, gz ? tarSize(members) * 0.3 : tarSize(members));
      } catch (e) {
        return fail(`tar: ${file}: Cannot open: ${errText(e)}\ntar: Error is not recoverable: exiting now`);
      }
      if (code) ctx.err('tar: Exiting with failure status due to previous errors\n');
      return code;
    }
    // t / x: read the archive (gzip is detected automatically, as GNU tar does).
    let raw: string;
    if (!file) return fail('tar: Refusing to read archive contents from terminal (missing -f option?)\ntar: Error is not recoverable: exiting now');
    try {
      raw = file === '-' ? ctx.stdin : ctx.vfs.readFile(ctx.resolve(file));
    } catch (e) {
      return fail(`tar: ${file}: Cannot open: ${errText(e)}\ntar: Error is not recoverable: exiting now`);
    }
    const unz = gunzipText(raw);
    if (unz) raw = unz.content;
    else if (gz) return fail('\ngzip: stdin: not in gzip format\ntar: Child returned status 1\ntar: Error is not recoverable: exiting now');
    if (!isTar(raw)) return fail('tar: This does not look like a tar archive\ntar: Exiting with failure status due to previous errors');
    let members: Member[];
    try {
      members = JSON.parse(raw.slice(TAR_MAGIC.length)).members;
    } catch {
      return fail('tar: This does not look like a tar archive\ntar: Exiting with failure status due to previous errors');
    }
    const wanted = (m: Member) => !names.length || names.some((n) => m.path === n.replace(/\/$/, '') || m.path.startsWith(n.replace(/\/$/, '') + '/'));
    const selected = members.filter((m) => wanted(m) && !excludes.some((re) => re.test(basename(m.path)) || re.test(m.path)));
    for (const n of names) {
      if (!members.some((m) => m.path === n.replace(/\/$/, '') || m.path.startsWith(n.replace(/\/$/, '') + '/'))) ctx.err(`tar: ${n}: Not found in archive\n`);
    }
    const missing = names.some((n) => !members.some((m) => m.path === n.replace(/\/$/, '') || m.path.startsWith(n.replace(/\/$/, '') + '/')));
    if (mode === 't') {
      for (const m of selected) {
        const name = m.path + (m.type === 'dir' ? '/' : '');
        if (!verbose) ctx.out(name + '\n');
        else {
          const size = m.content ? new TextEncoder().encode(m.content).length : 0;
          const perms = formatMode({ type: m.type, mode: m.mode } as FsNode);
          ctx.out(`${perms} ${m.owner}/${m.group} ${String(size).padStart(8)} ${tarDate(m.mtime)} ${name}${m.type === 'link' ? ` -> ${m.target}` : ''}\n`);
        }
      }
    } else {
      const asRoot = ctx.state.user === 'root';
      for (const m of selected) {
        const abs = normalize(joinPath(base, m.path));
        try {
          if (m.type === 'dir') ctx.vfs.mkdir(abs, { parents: true });
          else {
            ctx.vfs.mkdir(abs.replace(/\/[^/]+$/, '') || '/', { parents: true });
            if (m.type === 'link') {
              try {
                ctx.vfs.remove(abs);
              } catch {
                /* new */
              }
              ctx.vfs.symlink(m.target!, abs);
            } else ctx.vfs.writeFile(abs, m.content ?? '');
          }
          if (m.type !== 'link') {
            ctx.vfs.chmod(abs, m.mode);
            if (asRoot) ctx.vfs.chown(abs, m.owner, m.group);
            const node = ctx.vfs.lookup(abs);
            node.mtime = m.mtime;
          }
          if (verbose) ctx.out(m.path + (m.type === 'dir' ? '/' : '') + '\n');
        } catch (e) {
          ctx.err(`tar: ${m.path}: Cannot open: ${errText(e)}\n`);
        }
      }
    }
    if (missing) {
      ctx.err('tar: Exiting with failure status due to previous errors\n');
      return 2;
    }
    return 0;
  },
};

function gzipLike(prog: 'gzip' | 'gunzip' | 'zcat'): CommandDef {
  return {
    name: prog,
    summary: prog === 'gzip' ? 'compress files (.gz); -d decompress, -c to stdout, -k keep' : prog === 'gunzip' ? 'decompress .gz files' : 'print the contents of .gz files',
    run(ctx) {
      let decompress = prog !== 'gzip';
      let stdout = prog === 'zcat';
      let keep = false;
      let force = false;
      let verbose = false;
      const files: string[] = [];
      for (const a of ctx.args) {
        if (/^-[dckfv1-9]+$/.test(a)) {
          decompress ||= a.includes('d');
          stdout ||= a.includes('c');
          keep ||= a.includes('k');
          force ||= a.includes('f');
          verbose ||= a.includes('v');
        } else if (a === '--decompress' || a === '--stdout' || a === '--keep' || a === '--force') {
          if (a === '--decompress') decompress = true;
          if (a === '--stdout') stdout = true;
          if (a === '--keep') keep = true;
          if (a === '--force') force = true;
        } else if (a.startsWith('-') && a !== '-') {
          ctx.err(`${prog}: invalid option -- '${a.replace(/^-+/, '')}'\n`);
          return 1;
        } else files.push(a);
      }
      if (!files.length || files[0] === '-') {
        if (decompress) {
          const u = gunzipText(ctx.stdin);
          if (!u) {
            ctx.err(`${prog}: stdin: not in gzip format\n`);
            return 1;
          }
          ctx.out(u.content);
        } else ctx.out(gzipText('', ctx.stdin));
        return 0;
      }
      let code = 0;
      for (const f of files) {
        const abs = ctx.resolve(f);
        let text: string;
        try {
          if (ctx.vfs.isDir(abs)) {
            ctx.err(`${prog}: ${f} is a directory -- ignored\n`);
            code = 2;
            continue;
          }
          text = ctx.vfs.readFile(abs);
        } catch (e) {
          ctx.err(`${prog}: ${f}: ${errText(e)}\n`);
          code = 1;
          continue;
        }
        if (decompress) {
          const u = gunzipText(text);
          if (!/\.(gz|tgz)$/.test(f) && !stdout) {
            ctx.err(`${prog}: ${f}: unknown suffix -- ignored\n`);
            code = 2;
            continue;
          }
          if (!u) {
            ctx.err(`${prog}: ${f}: not in gzip format\n`);
            code = 1;
            continue;
          }
          if (stdout) {
            ctx.out(u.content);
            continue;
          }
          const out = abs.replace(/\.gz$/, '').replace(/\.tgz$/, '.tar');
          if (ctx.vfs.exists(out) && !force) {
            ctx.err(`${prog}: ${out.split('/').pop()} already exists; not overwritten\n`);
            code = 2;
            continue;
          }
          ctx.vfs.writeFile(out, u.content);
          if (!keep) ctx.vfs.remove(abs);
        } else {
          if (/\.gz$/.test(f)) {
            ctx.err(`gzip: ${f} already has .gz suffix -- unchanged\n`);
            code = 2;
            continue;
          }
          const packed = gzipText(basename(f), text);
          if (stdout) {
            ctx.out(packed);
            continue;
          }
          if (ctx.vfs.exists(abs + '.gz') && !force) {
            ctx.err(`gzip: ${f}.gz already exists; not overwritten\n`);
            code = 2;
            continue;
          }
          ctx.vfs.writeFile(abs + '.gz', packed);
          setSize(ctx, abs + '.gz', new TextEncoder().encode(text).length * 0.3 + 20);
          if (verbose) ctx.err(`${f}:\t 70.0% -- replaced with ${f}.gz\n`);
          if (!keep) ctx.vfs.remove(abs);
        }
      }
      return code;
    },
  };
}

export const gzip = gzipLike('gzip');
export const gunzip = gzipLike('gunzip');
export const zcat = gzipLike('zcat');

/** What `file` says about some content. */
function describe(content: string): string {
  if (content === '') return 'empty';
  if (isGzip(content)) {
    const u = gunzipText(content);
    return `gzip compressed data, was "${u?.name ?? ''}", last modified: Tue Nov  3 09:00:00 2026, from Unix`;
  }
  if (isTar(content)) return 'POSIX tar archive (GNU)';
  if (isZip(content)) return 'Zip archive data, at least v2.0 to extract, compression method=deflate';
  if (content.startsWith('\u007fELF')) return 'ELF 64-bit LSB pie executable, x86-64, version 1 (SYSV), dynamically linked, interpreter /lib64/ld-linux-x86-64.so.2, stripped';
  const shebang = /^#!\s*(\S+)(?:\s+(\S+))?/.exec(content);
  if (shebang) {
    const prog = (shebang[1].endsWith('/env') ? shebang[2] ?? '' : shebang[1]).split('/').pop();
    const kind = prog === 'bash' ? 'Bourne-Again shell script' : prog === 'sh' ? 'POSIX shell script' : prog?.startsWith('python') ? 'Python script' : `a ${prog} script`;
    return `${kind}, ASCII text executable`;
  }
  if (/^-----BEGIN CERTIFICATE-----/.test(content)) return 'PEM certificate';
  if (/^-----BEGIN (RSA |EC )?PRIVATE KEY-----/.test(content)) return 'OpenSSH private key';
  if (/^-----BEGIN CERTIFICATE REQUEST-----/.test(content)) return 'PEM certificate request';
  if (/^\s*[{[]/.test(content)) {
    try {
      JSON.parse(content);
      return 'JSON text data';
    } catch {
      /* not JSON */
    }
  }
  if (/^(apiVersion|kind):/m.test(content) || /^---\n/.test(content)) return 'ASCII text';
  if (/[^\x00-\x7f]/.test(content)) return 'Unicode text, UTF-8 text';
  return 'ASCII text';
}

export const file: CommandDef = {
  name: 'file',
  summary: 'determine file type',
  run(ctx) {
    const brief = ctx.args.includes('-b');
    const follow = ctx.args.includes('-L');
    const files = ctx.args.filter((a) => !a.startsWith('-'));
    if (!files.length) {
      ctx.err('Usage: file [-bchikLlNnprsSvzZ0] [--apple] [--extension] [--mime-encoding]\n            [--mime-type] [-e <testname>] [-F <separator>]  [-f <namefile>]\n            [-m <magicfiles>] [-P <parameter=value>] [--exclude-quiet]\n            <file> ...\n       file -C [-m <magicfiles>]\n       file [--help]\n');
      return 1;
    }
    for (const f of files) {
      const abs = ctx.resolve(f);
      let what: string;
      try {
        const n = follow ? ctx.vfs.lookup(abs) : ctx.vfs.lstat(abs);
        if (n.type === 'dir') what = 'directory';
        else if (n.type === 'link') what = `symbolic link to ${n.target}`;
        else {
          try {
            what = describe(ctx.vfs.readFile(abs));
          } catch {
            what = `regular file, no read permission`;
          }
        }
      } catch {
        what = `cannot open \`${f}' (No such file or directory)`;
      }
      ctx.out(brief ? `${what}\n` : `${f}: ${what}\n`);
    }
    return 0;
  },
};
