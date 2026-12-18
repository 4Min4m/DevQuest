import { commandPath, readSudoers, rulesFor, sudoDecision } from '../../users/sudoers';
import type { CommandContext, CommandDef } from '../../shell/types';
import type { SimState } from '../../state';

/** Shell builtins can't be run by sudo: it executes programs, not shell features. */
const BUILTINS = new Set(['cd', 'export', 'unset', 'history', 'exit', 'ulimit', 'alias', 'source', '.']);

function quote(a: string): string {
  return /^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`;
}

/**
 * The same machine, seen by another user. Only the per-session fields (user, environment,
 * cwd, history, $?) are separate; everything else — files, processes, services, PIDs,
 * the clock — is the live shared state, so changes made with sudo stick.
 */
export function asUser(state: SimState, user: string): SimState {
  const entry = state.users.find((u) => u.name === user)!;
  const local: Partial<SimState> = {
    user,
    vars: { ...state.vars, USER: user, LOGNAME: user, HOME: entry.home, SUDO_USER: state.user },
    exported: [...new Set([...state.exported, 'SUDO_USER'])],
    history: [],
    cwd: state.cwd,
    oldCwd: undefined,
    lastExit: 0,
  };
  return new Proxy(state, {
    get: (target, key) => (key in local ? local[key as keyof SimState] : target[key as keyof SimState]),
    set: (target, key, value) => {
      if (key in local) (local as Record<string | symbol, unknown>)[key] = value;
      else (target as unknown as Record<string | symbol, unknown>)[key] = value;
      return true;
    },
  });
}

/** `sudo -l`: what a user may run. */
function listPrivileges(ctx: CommandContext, user: string): number {
  const { state } = ctx;
  // Listing someone else's rights needs sudo rights of your own that cover any command.
  if (user !== state.user && !sudoDecision(state, state.user, 'root', ['list']).allowed) {
    ctx.err(`Sorry, user ${state.user} is not allowed to execute 'list' as ${user} on ${state.hostname}.\n`);
    return 1;
  }
  if (!state.users.some((u) => u.name === user)) {
    ctx.err(`sudo: unknown user ${user}\n`);
    return 1;
  }
  const policy = readSudoers(state);
  if (policy.errors.length) {
    for (const e of policy.errors) ctx.err(`${e.file}:${e.line}:${e.column}: syntax error\n`);
    ctx.err('sudo: no valid sudoers sources found, quitting\n');
    return 1;
  }
  const rules = user === 'root' ? [{ shown: '(ALL : ALL) ALL' }] : rulesFor(state, policy, user);
  if (!rules.length) {
    ctx.err(`Sorry, user ${user} may not run sudo on ${state.hostname}.\n`);
    return 1;
  }
  ctx.out(`Matching Defaults entries for ${user} on ${state.hostname}:\n    env_reset, mail_badpass, secure_path=/usr/local/sbin\\:/usr/local/bin\\:/usr/sbin\\:/usr/bin\\:/sbin\\:/bin\n\n`);
  ctx.out(`User ${user} may run the following commands on ${state.hostname}:\n${rules.map((r) => `    ${r.shown.replace(/^\((\w+):(\w+)\)/, '($1 : $2)')}\n`).join('')}`);
  return 0;
}

export const sudo: CommandDef = {
  name: 'sudo',
  summary: 'run a command as root or another user, if /etc/sudoers allows it (-l lists what you may run)',
  run(ctx: CommandContext) {
    const { state } = ctx;
    const args = [...ctx.args];
    let target = 'root';
    let login = false;
    let list = false;
    let listFor: string | undefined;
    while (args[0]?.startsWith('-')) {
      const a = args.shift()!;
      if (a === '-u') {
        target = args.shift() ?? '';
      } else if (a === '-i' || a === '-s') {
        login = true;
      } else if (a === '-l') {
        list = true;
      } else if (a === '-U') {
        listFor = args.shift();
      } else if (a === '-n' || a === '-E' || a === '-H') {
        continue;
      } else if (/^-(iu|su)$/.test(a)) {
        login = true;
        target = args.shift() ?? '';
      } else if (a === '--') {
        break;
      } else {
        ctx.err(`sudo: opsipelago supports -u USER, -i, -s, -l and -U USER (got ${a})\n`);
        return 1;
      }
    }
    if (list) return listPrivileges(ctx, listFor ?? state.user);
    if (!args.length && !login) {
      ctx.err('usage: sudo -h | -K | -k | -V\nusage: sudo [-u user] [-i | -s] [command [arg ...]]\n');
      return 1;
    }
    if (state.context) {
      ctx.err('bash: sudo: command not found\n');
      return 127;
    }
    const decision = sudoDecision(state, state.user, target, args.length ? args : ['bash']);
    if (!decision.allowed) {
      if (decision.reason === 'syntax') {
        for (const e of decision.errors ?? []) ctx.err(`${e.file}:${e.line}:${e.column}: syntax error\n`);
        ctx.err('sudo: no valid sudoers sources found, quitting\nsudo: error initializing audit plugin sudoers_audit\n');
      } else if (decision.reason === 'not-in-sudoers') ctx.err(`${state.user} is not in the sudoers file.\n`);
      else ctx.err(`Sorry, user ${state.user} is not allowed to execute '${[commandPath((args.length ? args : ['bash'])[0]), ...args.slice(1)].join(' ')}' as ${target} on ${state.hostname}.\n`);
      return 1;
    }
    if (!state.users.some((u) => u.name === target)) {
      ctx.err(`sudo: unknown user ${target}\nsudo: error initializing audit plugin sudoers_audit\n`);
      return 1;
    }
    const other = asUser(state, target);
    if (login && !args.length) {
      other.cwd = other.vars.HOME;
      ctx.shell.attach(other, () => {});
      return 0;
    }
    if (BUILTINS.has(args[0])) {
      ctx.err(`sudo: ${args[0]}: command not found\n`);
      return 1;
    }
    const r = ctx.shell.spawn(other).run(args.map(quote).join(' '), ctx.stdin);
    for (const chunk of r.output) {
      if (chunk.stream === 'stdout') ctx.out(chunk.text);
      else if (chunk.note) ctx.note(chunk.text);
      else ctx.err(chunk.text);
    }
    if (r.edit) ctx.shell.edit(r.edit);
    if (r.clear) ctx.shell.requestClear();
    return r.exitCode;
  },
};
