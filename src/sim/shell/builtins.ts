import { ArithError, evalArith } from './arith';
import { ExpansionError } from './expand';
import { resolvePath } from '../vfs/path';
import { isVfsError } from '../vfs/types';
import type { Scope, Shell } from './shell';
import { ExitSignal, LoopSignal, ReturnSignal } from './signals';

/** A command implemented by the shell itself: it can change variables, positional parameters and control flow. */
export type Builtin = (sh: Shell, args: string[], name: string) => number;

const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SHELL_INTERPRETERS = new Set(['sh', 'bash', 'dash', 'ash']);

const out = (sh: Shell, text: string) => sh.emit('stdout', text);
const err = (sh: Shell, text: string) => sh.emit('stderr', text);

function setVar(sh: Shell, name: string, value: string): void {
  sh.state.vars[name] = value;
}

/** Read a script file, or print bash's error and return the exit status. */
function readScript(sh: Shell, path: string): string | number {
  const abs = resolvePath(sh.state.cwd, path);
  try {
    const node = sh.vfs().lookup(abs);
    if (node.type === 'dir') {
      err(sh, `bash: ${path}: Is a directory\n`);
      return 126;
    }
    return sh.vfs().readFile(abs);
  } catch (e) {
    const message = isVfsError(e) ? e.message : 'No such file or directory';
    err(sh, `bash: ${path}: ${message}\n`);
    return message === 'Permission denied' ? 126 : 127;
  }
}

/** Run script text as a separate shell process: own options, positional parameters and variables. */
export function runProgram(sh: Shell, text: string, name: string, args: string[], opts: { errexit?: boolean; xtrace?: boolean } = {}): number {
  const script = sh.parseOrReport(text, `${name}: `);
  if (!script) return 2;
  const state = sh.state;
  return sh.subshell(() => {
    sh.opts = { errexit: !!opts.errexit, pipefail: false, xtrace: !!opts.xtrace };
    sh.scopes = [...sh.scopes, { name, args, locals: new Map() }];
    sh.depth = { ...sh.depth, func: 0, loop: 0, cond: 0 };
    sh.exitTrap = null;
    try {
      sh.runScript(script);
    } catch (e) {
      if (e instanceof ExpansionError) {
        err(sh, e.message.replace(/^bash: /, `${name}: `) + '\n');
        state.lastExit = 1;
      } else if (e instanceof ExitSignal) state.lastExit = e.code;
      else throw e;
    }
    const trap = sh.exitTrap;
    if (trap) {
      sh.exitTrap = null;
      const code = state.lastExit;
      const handler = sh.parseOrReport(trap, 'bash: ');
      if (handler) sh.runScript(handler);
      state.lastExit = code;
    }
  });
}

/** `./script.sh`: honour the `#!` line (only shell interpreters are simulated). */
export function runExecutable(sh: Shell, path: string, args: string[]): number {
  const text = readScript(sh, path);
  if (typeof text === 'number') return text;
  const shebang = /^#!\s*(\S+)(?:\s+(\S+))?/.exec(text);
  if (shebang) {
    const program = (shebang[1].endsWith('/env') ? shebang[2] ?? '' : shebang[1]).split('/').pop() ?? '';
    if (!SHELL_INTERPRETERS.has(program)) {
      err(sh, `devquest: ${path}: the interpreter '${program}' is not simulated (only shell scripts run here)\n`);
      return 126;
    }
  }
  return runProgram(sh, text, path, args);
}

const shellCommand: Builtin = (sh, args, name) => {
  const opts = { errexit: false, xtrace: false };
  let check = false;
  let i = 0;
  for (; i < args.length && /^[-+][a-zA-Z]+$/.test(args[i]) && args[i] !== '-c'; i++) {
    for (const flag of args[i].slice(1)) {
      if (flag === 'e') opts.errexit = args[i][0] === '-';
      else if (flag === 'x') opts.xtrace = args[i][0] === '-';
      else if (flag === 'n') check = true;
      else if (flag === 'c') {
        err(sh, `devquest: ${name}: put -c on its own, before the command string\n`);
        return 2;
      } else if (!'us'.includes(flag)) {
        err(sh, `devquest: ${name}: option -${flag} is not simulated\n`);
        return 2;
      }
    }
  }
  if (args[i] === '-c') {
    if (args[i + 1] === undefined) {
      err(sh, `${name}: -c: option requires an argument\n`);
      return 2;
    }
    return runProgram(sh, args[i + 1], args[i + 2] ?? name, args.slice(i + 3), opts);
  }
  if (args[i] === '--') i++;
  let text: string | number;
  let label = name;
  if (args[i] !== undefined) {
    text = readScript(sh, args[i]);
    label = args[i];
  } else {
    const stdin = sh.stdinBuffer();
    if (!stdin.text) {
      err(sh, `devquest: an interactive '${name}' inside the terminal is not simulated — run '${name} FILE' or '${name} -c "commands"'\n`);
      return 1;
    }
    text = stdin.text;
    stdin.text = '';
  }
  if (typeof text === 'number') return text;
  if (check) return sh.parseOrReport(text, `${label}: `) ? 0 : 2;
  return runProgram(sh, text, label, args.slice(i + 1), opts);
};

const source: Builtin = (sh, args, name) => {
  if (!args.length) {
    err(sh, `bash: ${name}: filename argument required\n${name}: usage: ${name} filename [arguments]\n`);
    return 2;
  }
  const text = readScript(sh, args[0]);
  if (typeof text === 'number') return 1;
  const script = sh.parseOrReport(text, `${args[0]}: `);
  if (!script) return 2;
  if (args.length > 1) sh.scopes.push({ name: sh.getVar('0') ?? 'bash', args: args.slice(1), locals: new Map() });
  sh.depth.func++;
  try {
    sh.runScript(script);
    return sh.state.lastExit;
  } catch (e) {
    if (e instanceof ReturnSignal) return e.code;
    throw e;
  } finally {
    sh.depth.func--;
    if (args.length > 1) sh.scopes.pop();
  }
};

const read: Builtin = (sh, args) => {
  let raw = false;
  const names: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-r') raw = true;
    else if (a === '-s' || a === '-e') continue;
    else if (a === '-p' || a === '-t' || a === '-n' || a === '-d') i++;
    else if (/^-[a-zA-Z]+$/.test(a) && !names.length) {
      if (/^-[rs]+$/.test(a)) raw ||= a.includes('r');
      else {
        err(sh, `devquest: read: option ${a} is not simulated\n`);
        return 2;
      }
    } else if (!NAME_RE.test(a)) {
      err(sh, `bash: read: \`${a}': not a valid identifier\n`);
      return 1;
    } else names.push(a);
  }
  const stdin = sh.stdinBuffer();
  if (!stdin.text) {
    if (!sh.hasStdin()) err(sh, 'devquest: read: the simulator cannot wait for typed input — give it some, e.g. read name <<< "value" or cmd | while read line\n');
    for (const n of names.length ? names : ['REPLY']) setVar(sh, n, '');
    return 1;
  }
  const nl = stdin.text.indexOf('\n');
  let line = nl < 0 ? stdin.text : stdin.text.slice(0, nl);
  stdin.text = nl < 0 ? '' : stdin.text.slice(nl + 1);
  if (!raw) line = line.replace(/\\(.)/g, '$1');
  if (!names.length) {
    setVar(sh, 'REPLY', line);
    return nl < 0 ? 1 : 0;
  }
  const ifs = sh.state.vars.IFS ?? ' \t\n';
  const white = [...ifs].filter((c) => ' \t\n'.includes(c)).join('');
  const isSep = (c: string) => ifs.includes(c);
  const strip = (s: string) => {
    let a = 0;
    let b = s.length;
    while (a < b && white.includes(s[a])) a++;
    while (b > a && white.includes(s[b - 1])) b--;
    return s.slice(a, b);
  };
  let rest = strip(line);
  names.forEach((n, k) => {
    if (k === names.length - 1) return setVar(sh, n, rest);
    let end = 0;
    while (end < rest.length && !isSep(rest[end])) end++;
    setVar(sh, n, rest.slice(0, end));
    // One separator ends the field; whitespace around it is skipped.
    let next = end;
    while (next < rest.length && white.includes(rest[next])) next++;
    if (next < rest.length && isSep(rest[next]) && !white.includes(rest[next])) next++;
    while (next < rest.length && white.includes(rest[next])) next++;
    rest = rest.slice(next);
  });
  return nl < 0 ? 1 : 0;
};

/** `local`, `declare`, `typeset`, `readonly`: assign variables (function-local for `local`). */
const declare: Builtin = (sh, args, name) => {
  const scope: Scope | undefined = sh.depth.func > 0 ? sh.scopes[sh.scopes.length - 1] : undefined;
  if (name === 'local' && !scope) {
    err(sh, 'bash: local: can only be used in a function\n');
    return 1;
  }
  let code = 0;
  let exportIt = false;
  for (const a of args) {
    if (/^[-+][a-zA-Z]+$/.test(a)) {
      exportIt ||= a.includes('x');
      continue;
    }
    const eq = a.indexOf('=');
    const key = eq < 0 ? a : a.slice(0, eq);
    if (!NAME_RE.test(key)) {
      err(sh, `bash: ${name}: \`${a}': not a valid identifier\n`);
      code = 1;
      continue;
    }
    if (scope && name !== 'readonly' && !scope.locals.has(key)) {
      scope.locals.set(key, sh.state.vars[key]);
      if (eq < 0) delete sh.state.vars[key];
    }
    if (eq >= 0) setVar(sh, key, a.slice(eq + 1));
    if (exportIt && !sh.state.exported.includes(key)) sh.state.exported.push(key);
  }
  return code;
};

const numberArg = (sh: Shell, name: string, arg: string | undefined, fallback: number): number | null => {
  if (arg === undefined) return fallback;
  if (/^-?\d+$/.test(arg)) return Number(arg);
  err(sh, `bash: ${name}: ${arg}: numeric argument required\n`);
  return null;
};

const loopControl: Builtin = (sh, args, name) => {
  if (sh.depth.loop === 0) {
    err(sh, `bash: ${name}: only meaningful in a \`for', \`while', or \`until' loop\n`);
    return 0;
  }
  const n = numberArg(sh, name, args[0], 1);
  if (n === null) return 128;
  if (n < 1) {
    err(sh, `bash: ${name}: ${n}: loop count out of range\n`);
    return 1;
  }
  throw new LoopSignal(name as 'break' | 'continue', Math.min(n, sh.depth.loop));
};

const returnCmd: Builtin = (sh, args) => {
  if (sh.depth.func === 0) {
    err(sh, "bash: return: can only `return' from a function or sourced script\n");
    return 1;
  }
  const n = numberArg(sh, 'return', args[0], sh.state.lastExit);
  throw new ReturnSignal(n === null ? 2 : n & 255);
};

const exitCmd: Builtin = (sh, args) => {
  const n = numberArg(sh, 'exit', args[0], sh.state.lastExit);
  throw new ExitSignal(n === null ? 2 : n & 255);
};

const shift: Builtin = (sh, args) => {
  const n = numberArg(sh, 'shift', args[0], 1);
  const scope = sh.scopes[sh.scopes.length - 1];
  if (n === null || n < 0 || n > (scope?.args.length ?? 0)) return 1;
  scope?.args.splice(0, n);
  return 0;
};

const set: Builtin = (sh, args) => {
  if (!args.length) {
    for (const k of Object.keys(sh.state.vars).sort()) out(sh, `${k}=${sh.state.vars[k]}\n`);
    return 0;
  }
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--' || !/^[-+]/.test(a)) {
      const rest = args.slice(a === '--' ? i + 1 : i);
      const scope = sh.scopes[sh.scopes.length - 1];
      if (scope) scope.args = rest;
      else sh.scopes.push({ name: 'bash', args: rest, locals: new Map() });
      return 0;
    }
    const on = a[0] === '-';
    for (const flag of a.slice(1)) {
      if (flag === 'e') sh.opts.errexit = on;
      else if (flag === 'x') sh.opts.xtrace = on;
      else if (flag === 'o') {
        const opt = args[++i];
        if (opt === 'pipefail') sh.opts.pipefail = on;
        else if (opt === 'errexit') sh.opts.errexit = on;
        else if (opt === 'xtrace') sh.opts.xtrace = on;
        else if (opt !== 'nounset') {
          err(sh, `bash: set: ${opt ?? ''}: invalid option name\n`);
          return 2;
        }
      } else if (!'uEfC'.includes(flag)) {
        err(sh, `bash: set: ${a[0]}${flag}: invalid option\n`);
        return 2;
      }
    }
  }
  return 0;
};

const evalCmd: Builtin = (sh, args) => {
  const script = sh.parseOrReport(args.join(' '), 'bash: eval: ');
  if (!script) return 2;
  sh.runScript(script);
  return sh.state.lastExit;
};

const trap: Builtin = (sh, args) => {
  const [action, ...signals] = args[0] === '--' ? args.slice(1) : args;
  if (action === undefined || !signals.length) return 0;
  if (signals.includes('EXIT') || signals.includes('0')) sh.exitTrap = action === '-' || action === '' ? null : action;
  return 0;
};

const letCmd: Builtin = (sh, args) => {
  let value = 0;
  try {
    for (const a of args) value = evalArith(a, { get: sh.getVar, set: (n, v) => setVar(sh, n, v) });
  } catch (e) {
    if (!(e instanceof ArithError)) throw e;
    err(sh, `bash: let: ${e.message}\n`);
    return 1;
  }
  return value !== 0 ? 0 : 1;
};

const unset: Builtin = (sh, args) => {
  const { state } = sh;
  let code = 0;
  let functions = false;
  for (const a of args) {
    if (a === '-f') functions = true;
    else if (a === '-v') functions = false;
    else if (functions) delete state.functions?.[a];
    else if (!NAME_RE.test(a)) {
      err(sh, `bash: unset: \`${a}': not a valid identifier\n`);
      code = 1;
    } else {
      delete state.vars[a];
      state.exported = state.exported.filter((e) => e !== a);
    }
  }
  return code;
};

/** Commands that are builtins in bash although the simulator registers them like programs. */
const BASH_BUILTINS = new Set(['cd', 'pwd', 'echo', 'printf', 'export', 'test', '[', 'true', 'false', 'history', 'kill', 'help', 'exit', 'ulimit']);

/** What a command name refers to, for `type`, `command -v` and `which`. */
function describe(sh: Shell, name: string): 'function' | 'builtin' | 'file' | null {
  if (sh.state.functions?.[name]) return 'function';
  if ((BUILTINS[name] && name !== 'which' && name !== 'bash' && name !== 'sh') || (BASH_BUILTINS.has(name) && sh.has(name))) return 'builtin';
  return sh.has(name) || BUILTINS[name] ? 'file' : null;
}

const locate: Builtin = (sh, args, name) => {
  let names = args;
  if (name === 'command') {
    if (args[0] !== '-v' && args[0] !== '-V') {
      err(sh, "devquest: 'command' is only simulated as 'command -v NAME'\n");
      return 2;
    }
    names = args.slice(1);
  }
  let code = 0;
  for (const n of names.filter((a) => !a.startsWith('-'))) {
    const kind = describe(sh, n);
    if (!kind || (name === 'which' && kind !== 'file')) {
      if (name === 'type') err(sh, `bash: type: ${n}: not found\n`);
      code = 1;
    } else if (name === 'type') {
      out(sh, kind === 'function' ? `${n} is a function\n` : kind === 'builtin' ? `${n} is a shell builtin\n` : `${n} is /usr/bin/${n}\n`);
    } else out(sh, kind === 'file' ? `/usr/bin/${n}\n` : `${n}\n`);
  }
  return code;
};

export const BUILTINS: Record<string, Builtin> = {
  bash: shellCommand,
  sh: shellCommand,
  source,
  '.': source,
  read,
  local: declare,
  declare,
  typeset: declare,
  readonly: declare,
  break: loopControl,
  continue: loopControl,
  return: returnCmd,
  exit: exitCmd,
  shift,
  set,
  eval: evalCmd,
  trap,
  let: letCmd,
  unset,
  type: locate,
  command: locate,
  which: locate,
  ':': () => 0,
  wait: () => 0,
};
