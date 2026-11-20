/**
 * sudoers: who may run what as whom. Parses `/etc/sudoers` and `/etc/sudoers.d/*` (user and
 * `%group` rules, run-as lists, `NOPASSWD:`, command lists with arguments and `*`, `!` negation,
 * `Cmnd_Alias`), decides like sudo does (the last matching rule wins) and lists like `sudo -l`.
 */
import { groupsOf } from '../shell/identity';
import { patternToRegExp } from '../shell/glob';
import type { SimState } from '../state';
import { Vfs } from '../vfs/vfs';

export const SUDOERS = '/etc/sudoers';
export const SUDOERS_D = '/etc/sudoers.d';

export { DEFAULT_SUDOERS } from './defaults';
import { DEFAULT_SUDOERS } from './defaults';

export interface CommandSpec {
  negate: boolean;
  /** `ALL`, or an absolute path, optionally followed by arguments (which may hold `*`). */
  text: string;
}

export interface SudoRule {
  /** `alice`, `%ops` or `ALL` */
  who: string;
  /** Users the commands may run as (`ALL` or names); root when the rule has no run-as part. */
  runAs: string[];
  nopasswd: boolean;
  commands: CommandSpec[];
  /** For `sudo -l`: the right-hand side as written. */
  shown: string;
}

export interface SudoersError {
  file: string;
  line: number;
  column: number;
}

export interface Sudoers {
  rules: SudoRule[];
  errors: SudoersError[];
  /** Files that were read, in order. */
  files: string[];
}

const NAME = /^[A-Za-z_][\w.-]*\$?$/;

/** Parse one sudoers file's text. */
export function parseSudoers(text: string, file: string, into: Sudoers, aliases: Map<string, CommandSpec[]>): void {
  // A backslash at the end of a line continues it.
  const lines = text.replace(/\\\n/g, ' ').split('\n');
  lines.forEach((raw, i) => {
    const line = raw.replace(/(^|\s)#(?!include|includedir|\d).*$/, '$1').trim();
    if (!line || /^(Defaults|@include|#include|@includedir|#includedir)\b/.test(line)) return;
    const fail = (near: string) => void into.errors.push({ file, line: i + 1, column: Math.max(1, raw.indexOf(near) + 1) });
    const parseCommands = (list: string): CommandSpec[] | null => {
      const out: CommandSpec[] = [];
      for (const item of list.split(',').map((s) => s.trim())) {
        const negate = item.startsWith('!');
        const body = negate ? item.slice(1).trim() : item;
        if (!body) return null;
        if (aliases.has(body)) out.push(...(aliases.get(body) as CommandSpec[]).map((c) => ({ ...c, negate: negate !== c.negate })));
        else if (body === 'ALL' || body.startsWith('/')) out.push({ negate, text: body });
        else return null;
      }
      return out;
    };
    const alias = /^Cmnd_Alias\s+([A-Z][A-Z0-9_]*)\s*=\s*(.+)$/.exec(line);
    if (alias) {
      const cmds = parseCommands(alias[2]);
      if (!cmds) return fail(alias[2]);
      aliases.set(alias[1], cmds);
      return;
    }
    if (/^(User|Runas|Host)_Alias\b/.test(line)) return;
    const m = /^(\S+)\s+(\S+?)\s*=\s*(.+)$/.exec(line);
    if (!m) return fail(line.split(/\s+/)[1] ?? line);
    const [, who, , rest] = m;
    if (!(who === 'ALL' || NAME.test(who) || (who.startsWith('%') && NAME.test(who.slice(1))))) return fail(who);
    let spec = rest.trim();
    let runAs = ['root'];
    const run = /^\(([^)]*)\)\s*/.exec(spec);
    if (run) {
      runAs = run[1].split(':')[0].split(',').map((s) => s.trim()).filter(Boolean);
      if (!runAs.length) runAs = ['root'];
      spec = spec.slice(run[0].length);
    } else if (spec.startsWith('(')) return fail('(');
    let nopasswd = false;
    for (let tag = /^(NOPASSWD|PASSWD|SETENV|NOEXEC):\s*/.exec(spec); tag; tag = /^(NOPASSWD|PASSWD|SETENV|NOEXEC):\s*/.exec(spec)) {
      if (tag[1] === 'NOPASSWD') nopasswd = true;
      spec = spec.slice(tag[0].length);
    }
    const commands = parseCommands(spec);
    if (!commands || !commands.length) return fail(spec.split(',')[0].trim() || '=');
    into.rules.push({ who, runAs, nopasswd, commands, shown: `(${run ? run[1] : 'root'}) ${nopasswd ? 'NOPASSWD: ' : ''}${spec}` });
  });
}

/** Read the machine's sudoers policy (as root: the files are not world-readable). */
export function readSudoers(state: SimState): Sudoers {
  const vfs = new Vfs(state.fs, { name: 'root', groups: ['root'] }, () => state.clock);
  const out: Sudoers = { rules: [], errors: [], files: [] };
  const aliases = new Map<string, CommandSpec[]>();
  const main = vfs.exists(SUDOERS) ? vfs.readFile(SUDOERS) : DEFAULT_SUDOERS;
  out.files.push(SUDOERS);
  parseSudoers(main, SUDOERS, out, aliases);
  if (vfs.exists(SUDOERS_D) && vfs.isDir(SUDOERS_D)) {
    // Like sudo: files with a dot or ending in ~ are skipped.
    for (const name of vfs.readdir(SUDOERS_D).sort()) {
      if (name.includes('.') || name.endsWith('~')) continue;
      const path = `${SUDOERS_D}/${name}`;
      if (vfs.isDir(path)) continue;
      out.files.push(path);
      parseSudoers(vfs.readFile(path), path, out, aliases);
    }
  }
  return out;
}

const SBIN = new Set(['useradd', 'usermod', 'userdel', 'groupadd', 'groupdel', 'visudo', 'logrotate', 'cron', 'sshd', 'ufw', 'iptables', 'reboot', 'shutdown']);

/** The path sudo logs and matches for a command name. */
export function commandPath(name: string): string {
  if (name.includes('/')) return name;
  return `${SBIN.has(name) ? '/usr/sbin' : '/usr/bin'}/${name}`;
}

/** `/bin/x`, `/usr/bin/x`, `/sbin/x` and `/usr/sbin/x` are the same program on a merged-/usr system. */
const canonical = (path: string) => path.replace(/^\/(usr\/)?s?bin\//, '/bin/');

function matchesCommand(spec: CommandSpec, argv: string[]): boolean {
  if (spec.text === 'ALL') return true;
  const [path, ...args] = spec.text.split(/\s+/);
  if (canonical(path) !== canonical(commandPath(argv[0]))) return false;
  // A bare path allows any arguments; `""` allows none; otherwise the arguments must match.
  if (!args.length) return true;
  if (args.length === 1 && args[0] === '""') return argv.length === 1;
  return patternToRegExp(args.join(' ')).test(argv.slice(1).join(' '));
}

const appliesTo = (rule: SudoRule, state: SimState, user: string) =>
  rule.who === 'ALL' || rule.who === user || (rule.who.startsWith('%') && groupsOf(state, user).includes(rule.who.slice(1)));

/** The rules that mention a user (directly, through a group, or `ALL`). */
export function rulesFor(state: SimState, policy: Sudoers, user: string): SudoRule[] {
  return policy.rules.filter((r) => appliesTo(r, state, user));
}

export type SudoDecision = { allowed: true } | { allowed: false; reason: 'not-in-sudoers' | 'not-allowed' | 'syntax'; errors?: SudoersError[] };

/** May `user` run `argv` as `runAs`? The last matching rule decides. */
export function sudoDecision(state: SimState, user: string, runAs: string, argv: string[]): SudoDecision {
  if (user === 'root') return { allowed: true };
  const policy = readSudoers(state);
  if (policy.errors.length) return { allowed: false, reason: 'syntax', errors: policy.errors };
  const rules = rulesFor(state, policy, user);
  if (!rules.length) return { allowed: false, reason: 'not-in-sudoers' };
  let allowed = false;
  for (const rule of rules) {
    if (!(rule.runAs.includes('ALL') || rule.runAs.includes(runAs))) continue;
    for (const spec of rule.commands) if (matchesCommand(spec, argv)) allowed = !spec.negate;
  }
  return allowed ? { allowed: true } : { allowed: false, reason: 'not-allowed' };
}

/** Check sudoers text the way `visudo -c` does: the first error per file, or none. */
export function checkSudoersText(text: string, file: string): SudoersError[] {
  const out: Sudoers = { rules: [], errors: [], files: [file] };
  parseSudoers(text, file, out, new Map());
  return out.errors;
}
