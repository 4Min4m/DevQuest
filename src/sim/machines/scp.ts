/** scp (copy files to and from managed machines over the simulated ssh) and ssh-keygen. */
import type { CommandContext, CommandDef } from '../shell/types';
import type { SimState } from '../state';
import { groupsOf } from '../shell/identity';
import { basename, joinPath, resolvePath } from '../vfs/path';
import { Vfs } from '../vfs/vfs';
import { rememberHost, sshConnect } from './ssh';

interface Side {
  vfs: Vfs;
  path: string;
  label: string;
}

function copyTree(src: Side, dst: Side, recursive: boolean, err: (s: string) => void): boolean {
  const node = src.vfs.stat(src.path);
  let target = dst.path;
  if (dst.vfs.exists(target) && dst.vfs.isDir(target)) target = joinPath(target, basename(src.path));
  if (node.type === 'dir') {
    if (!recursive) {
      err(`scp: ${src.label}: not a regular file\n`);
      return false;
    }
    if (!dst.vfs.exists(target)) dst.vfs.mkdir(target);
    for (const child of src.vfs.readdir(src.path)) {
      if (!copyTree({ ...src, path: joinPath(src.path, child), label: `${src.label}/${child}` }, { ...dst, path: target }, true, err)) return false;
    }
    return true;
  }
  dst.vfs.writeFile(target, src.vfs.readFile(src.path));
  dst.vfs.chmod(target, node.mode & 0o777);
  return true;
}

export const scp: CommandDef = {
  name: 'scp',
  summary: 'copy files to or from a machine (scp [-r] [-i key] src user@host:path)',
  run(ctx: CommandContext) {
    let identity: string | undefined;
    let recursive = false;
    const ops: string[] = [];
    for (let i = 0; i < ctx.args.length; i++) {
      const a = ctx.args[i];
      if (a === '-i') identity = ctx.args[++i];
      else if (a === '-o' || a === '-P') i++;
      else if (/^-[rpqC]+$/.test(a)) recursive ||= a.includes('r');
      else if (a.startsWith('-')) {
        ctx.err(`opsipelago: scp supports -r, -i, -o, -p, -q (got ${a})\n`);
        return 1;
      } else ops.push(a);
    }
    if (ops.length < 2) {
      ctx.err('usage: scp [-346ABCOpqRrsTv] [-c cipher] [-D sftp_server_path] [-F ssh_config]\n           [-i identity_file] [-J destination] [-l limit] [-o ssh_option]\n           [-P port] [-S program] [-X sftp_option] source ... target\n');
      return 1;
    }
    const home = ctx.state.vars.HOME ?? '/';
    const vfsRead = (p: string) => {
      try {
        const path = ctx.resolve(p.replace(/^~(?=\/|$)/, home));
        const node = ctx.vfs.lookup(path);
        return { mode: node.mode, content: node.type === 'file' ? ctx.vfs.readFile(path) : '' };
      } catch {
        return null;
      }
    };
    const remotes = new Map<string, SimState>();
    const sideOf = (op: string): Side | null => {
      const m = /^([^/:]+):(.*)$/.exec(op);
      if (!m) return { vfs: ctx.vfs, path: ctx.resolve(op.replace(/^~(?=\/|$)/, home)), label: op };
      let st = remotes.get(m[1]);
      if (!st) {
        const t = sshConnect(ctx.state, m[1], { identity, err: ctx.err, note: ctx.note, vfsRead });
        if (!t) return null;
        rememberHost(ctx, m[1].slice(m[1].lastIndexOf('@') + 1));
        st = t.m;
        const user = t.user;
        const entry = st.users.find((u) => u.name === user)!;
        remotes.set(m[1], st);
        remoteUsers.set(m[1], { user, home: entry.home });
      }
      const who = remoteUsers.get(m[1])!;
      const vfs = new Vfs(st.fs, { name: who.user, groups: groupsOf(st, who.user) }, () => st!.clock);
      const rel = m[2] === '' ? '.' : m[2].replace(/^~(?=\/|$)/, who.home);
      return { vfs, path: resolvePath(who.home, rel), label: m[2] || '.' };
    };
    const remoteUsers = new Map<string, { user: string; home: string }>();
    const dst = sideOf(ops[ops.length - 1]);
    if (!dst) return 255;
    if (ops.length > 2 && !(dst.vfs.exists(dst.path) && dst.vfs.isDir(dst.path))) {
      ctx.err(`scp: ${dst.label}: Not a directory\n`);
      return 1;
    }
    let code = 0;
    for (const op of ops.slice(0, -1)) {
      const src = sideOf(op);
      if (!src) return 255;
      try {
        if (!src.vfs.exists(src.path)) {
          ctx.err(`scp: ${src.label}: No such file or directory\n`);
          code = 1;
          continue;
        }
        if (!copyTree(src, dst, recursive, ctx.err)) code = 1;
      } catch (e) {
        const msg = (e as Error).message;
        ctx.err(`scp: ${/denied/i.test(msg) ? `${dst.label}: Permission denied` : /directory/i.test(msg) ? `${dst.label}: No such file or directory` : msg}\n`);
        code = 1;
      }
    }
    return code;
  },
};

/** A deterministic fake key body from the path and comment (never a real key). */
function keyBody(seed: string, len: number): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let h = 2166136261;
  let out = '';
  for (let i = 0; i < len; i++) {
    h ^= seed.charCodeAt(i % seed.length) + i;
    h = Math.imul(h, 16777619) >>> 0;
    out += chars[h % 64];
  }
  return out;
}

export const sshKeygen: CommandDef = {
  name: 'ssh-keygen',
  summary: 'generate an ssh key pair (-t ed25519|rsa, -f file, -N passphrase, -C comment)',
  run(ctx) {
    let type = 'ed25519';
    let file: string | undefined;
    let comment = `${ctx.state.user}@${ctx.state.hostname}`;
    let pass: string | undefined;
    let quiet = false;
    for (let i = 0; i < ctx.args.length; i++) {
      const a = ctx.args[i];
      if (a === '-t') type = ctx.args[++i] ?? '';
      else if (a === '-f') file = ctx.args[++i];
      else if (a === '-C') comment = ctx.args[++i] ?? '';
      else if (a === '-N') pass = ctx.args[++i] ?? '';
      else if (a === '-b') i++;
      else if (a === '-q') quiet = true;
      else {
        ctx.err(`opsipelago: ssh-keygen supports -t, -f, -N, -C, -b, -q (got ${a})\n`);
        return 1;
      }
    }
    if (!['ed25519', 'rsa', 'ecdsa'].includes(type)) {
      ctx.err(`unknown key type ${type}\n`);
      return 1;
    }
    const home = ctx.state.vars.HOME ?? '/';
    const path = ctx.resolve((file ?? `~/.ssh/id_${type}`).replace(/^~(?=\/|$)/, home));
    if (!quiet) ctx.out(`Generating public/private ${type} key pair.\n`);
    if (pass === undefined) {
      // Real ssh-keygen would prompt; the simulated terminal cannot answer prompts.
      ctx.err(`opsipelago: ssh-keygen cannot prompt for a passphrase here; pass -N '' (no passphrase) or -N 'secret'\n`);
      return 1;
    }
    if (ctx.vfs.exists(path)) {
      ctx.err(`${path} already exists.\nOverwrite (y/n)? opsipelago: cannot answer prompts; remove the old key first\n`);
      return 1;
    }
    const dir = path.slice(0, path.lastIndexOf('/')) || '/';
    try {
      if (!ctx.vfs.exists(dir)) {
        ctx.vfs.mkdir(dir, { parents: true });
        ctx.vfs.chmod(dir, 0o700);
      }
      const algo = type === 'rsa' ? 'ssh-rsa' : type === 'ecdsa' ? 'ecdsa-sha2-nistp256' : 'ssh-ed25519';
      const pub = `${algo} AAAA${keyBody(path + comment + type, type === 'rsa' ? 368 : 64)} ${comment}\n`;
      const priv = `-----BEGIN OPENSSH PRIVATE KEY-----\n${keyBody(path + 'priv', 70)}\n${keyBody(path + 'priv2', 70)}\n${pass ? 'opsipelago-encrypted\n' : ''}-----END OPENSSH PRIVATE KEY-----\n`;
      ctx.vfs.writeFile(path, priv);
      ctx.vfs.chmod(path, 0o600);
      ctx.vfs.writeFile(path + '.pub', pub);
      ctx.vfs.chmod(path + '.pub', 0o644);
      if (!quiet) {
        const fp = keyBody(pub, 43);
        ctx.out(
          `Your identification has been saved in ${path}\nYour public key has been saved in ${path}.pub\nThe key fingerprint is:\nSHA256:${fp} ${comment}\n`,
        );
      }
      return 0;
    } catch (e) {
      ctx.err(`Saving key "${path}" failed: ${/denied/i.test((e as Error).message) ? 'Permission denied' : 'No such file or directory'}\n`);
      return 1;
    }
  },
};
