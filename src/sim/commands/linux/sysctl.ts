/** sysctl: kernel parameters, read from and written to /proc/sys (so `echo 1 > /proc/sys/...` works too). */
import type { CommandContext, CommandDef } from '../../shell/types';
import { Vfs } from '../../vfs/vfs';

const pathOf = (key: string) => `/proc/sys/${key.replace(/\./g, '/')}`;
const keyOf = (path: string) => path.replace(/^\/proc\/sys\//, '').replace(/\//g, '.');

function rootVfs(ctx: CommandContext): Vfs {
  return new Vfs(ctx.state.fs, { name: 'root', groups: ['root'] }, () => ctx.state.clock);
}

function allKeys(ctx: CommandContext): string[] {
  const out: string[] = [];
  try {
    rootVfs(ctx).walk('/proc/sys', (p, node) => {
      if (node.type === 'file') out.push(keyOf(p));
    });
  } catch {
    /* no /proc/sys */
  }
  return out.sort();
}

function read(ctx: CommandContext, key: string): string | null {
  try {
    return rootVfs(ctx).readFile(pathOf(key)).replace(/\n$/, '');
  } catch {
    return null;
  }
}

/** Set a key (root only); returns an error message or null. */
function write(ctx: CommandContext, key: string, value: string): string | null {
  if (read(ctx, key) === null) return `sysctl: cannot stat ${pathOf(key)}: No such file or directory`;
  if (ctx.state.user !== 'root') return `sysctl: permission denied on key "${key}"`;
  rootVfs(ctx).writeFile(pathOf(key), value + '\n');
  // The two names of IPv4 forwarding move together, as in the kernel.
  if (key === 'net.ipv4.ip_forward') rootVfs(ctx).writeFile(pathOf('net.ipv4.conf.all.forwarding'), value + '\n');
  if (key === 'net.ipv4.conf.all.forwarding') rootVfs(ctx).writeFile(pathOf('net.ipv4.ip_forward'), value + '\n');
  return null;
}

/** `key = value` lines of a sysctl.conf file. */
function confLines(text: string): { key: string; value: string }[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith(';'))
    .map((l) => {
      const m = /^-?([\w.\-/]+)\s*=\s*(.*)$/.exec(l);
      return m ? { key: m[1].replace(/\//g, '.'), value: m[2].trim() } : null;
    })
    .filter((x): x is { key: string; value: string } => !!x);
}

export const sysctl: CommandDef = {
  name: 'sysctl',
  summary: 'read and set kernel parameters (sysctl KEY, -w KEY=VALUE, -p FILE, --system, -a)',
  run(ctx) {
    const args = ctx.args;
    const quiet = args.includes('-q') || args.includes('--quiet');
    const valuesOnly = args.includes('-n') || args.includes('--values');
    let code = 0;
    const show = (key: string, value: string) => {
      if (!quiet) ctx.out(valuesOnly ? `${value}\n` : `${key} = ${value}\n`);
    };
    const apply = (key: string, value: string, ignoreMissing = false) => {
      const err = write(ctx, key, value);
      if (err) {
        if (!(ignoreMissing && err.includes('cannot stat'))) {
          ctx.err(err + '\n');
          code = 255;
        }
        return;
      }
      show(key, value);
    };
    const applyFile = (file: string, announce: boolean): boolean => {
      let text: string;
      try {
        text = ctx.vfs.readFile(ctx.resolve(file));
      } catch (e) {
        ctx.err(`sysctl: cannot open "${file}": ${/denied/i.test((e as Error).message) ? 'Permission denied' : 'No such file or directory'}\n`);
        code = 255;
        return false;
      }
      if (announce) ctx.out(`* Applying ${file} ...\n`);
      for (const { key, value } of confLines(text)) apply(key, value);
      return true;
    };
    if (args.includes('-a') || args.includes('--all') || args.includes('-A')) {
      for (const k of allKeys(ctx)) show(k, read(ctx, k) ?? '');
      return 0;
    }
    if (args.includes('--system')) {
      const dirs = ['/usr/lib/sysctl.d', '/etc/sysctl.d'];
      const files: string[] = [];
      for (const d of dirs) {
        try {
          for (const f of ctx.vfs.readdir(d).sort()) if (f.endsWith('.conf')) files.push(`${d}/${f}`);
        } catch {
          /* no such directory */
        }
      }
      for (const f of files) applyFile(f, true);
      if (ctx.vfs.exists('/etc/sysctl.conf')) applyFile('/etc/sysctl.conf', true);
      return code;
    }
    const p = args.findIndex((a) => a === '-p' || a === '--load' || a.startsWith('-p') || a.startsWith('--load='));
    if (p >= 0) {
      const a = args[p];
      const file = a.startsWith('--load=') ? a.slice(7) : a.length > 2 && a.startsWith('-p') ? a.slice(2) : args[p + 1] && !args[p + 1].startsWith('-') ? args[p + 1] : '/etc/sysctl.conf';
      applyFile(file, false);
      return code;
    }
    const write_ = args.includes('-w') || args.includes('--write');
    const keys = args.filter((a) => !a.startsWith('-'));
    if (!keys.length) {
      ctx.err('\nUsage:\n sysctl [options] [variable[=value] ...]\n');
      return 255;
    }
    for (const k of keys) {
      const eq = k.indexOf('=');
      if (eq > 0) {
        if (!write_) {
          // procps accepts `sysctl key=value` without -w too.
        }
        apply(k.slice(0, eq).trim().replace(/\//g, '.'), k.slice(eq + 1).trim());
        continue;
      }
      const key = k.replace(/\//g, '.');
      const v = read(ctx, key);
      if (v === null) {
        ctx.err(`sysctl: cannot stat ${pathOf(key)}: No such file or directory\n`);
        code = 255;
        continue;
      }
      show(key, v);
    }
    return code;
  },
};
