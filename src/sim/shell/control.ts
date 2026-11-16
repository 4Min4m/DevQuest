import type { CompoundCommand, Script } from './ast';
import { evalCond } from './cond';
import { evalArithParts, expandPattern, expandString, expandWord } from './expand';
import { segmentToRegExp } from './glob';
import type { Shell } from './shell';
import { LoopSignal } from './signals';

/** Run `body` while `next()` says so, honouring `break` and `continue`. */
function loop(sh: Shell, next: () => boolean, body: Script): number {
  let code = 0;
  sh.depth.loop++;
  try {
    while (next()) {
      sh.tick();
      try {
        sh.runScript(body);
        code = sh.state.lastExit;
      } catch (e) {
        if (!(e instanceof LoopSignal)) throw e;
        if (e.levels > 1) {
          e.levels--;
          throw e;
        }
        code = 0;
        if (e.kind === 'break') break;
      }
    }
  } finally {
    sh.depth.loop--;
  }
  sh.state.lastExit = code;
  return code;
}

/** Execute `if`, loops, `case`, groups, `[[ ]]` and `(( ))`. Returns the exit status. */
export function runCompound(sh: Shell, cmd: Exclude<CompoundCommand, { kind: 'function' }>): number {
  const state = sh.state;
  switch (cmd.kind) {
    case 'if': {
      for (const clause of cmd.clauses) {
        if (sh.runCondition(clause.cond) === 0) {
          sh.runScript(clause.body);
          return state.lastExit;
        }
      }
      if (cmd.else) {
        sh.runScript(cmd.else);
        return state.lastExit;
      }
      return (state.lastExit = 0);
    }
    case 'for': {
      const ectx = sh.expandCtx();
      const values = cmd.words ? cmd.words.flatMap((w) => expandWord(w, ectx)) : [...(ectx.args ?? [])];
      let i = 0;
      return loop(
        sh,
        () => {
          if (i >= values.length) return false;
          state.vars[cmd.name] = values[i++];
          return true;
        },
        cmd.body,
      );
    }
    case 'cfor': {
      evalArithParts(cmd.init, sh.expandCtx());
      let first = true;
      const hasCond = cmd.cond.some((p) => p.sub || p.arith || p.text.trim());
      return loop(
        sh,
        () => {
          if (!first) evalArithParts(cmd.step, sh.expandCtx());
          first = false;
          return !hasCond || evalArithParts(cmd.cond, sh.expandCtx()) !== 0;
        },
        cmd.body,
      );
    }
    case 'while':
      return loop(sh, () => (sh.runCondition(cmd.cond) === 0) !== cmd.until, cmd.body);
    case 'case': {
      const ectx = sh.expandCtx();
      const word = expandString(cmd.word, ectx);
      for (const clause of cmd.clauses) {
        if (!clause.patterns.some((p) => segmentToRegExp(expandPattern(p, ectx)).test(word))) continue;
        if (!clause.body.items.length) break;
        sh.runScript(clause.body);
        return state.lastExit;
      }
      return (state.lastExit = 0);
    }
    case 'group':
      if (cmd.subshell) return sh.subshell(() => sh.runScript(cmd.body));
      sh.runScript(cmd.body);
      return state.lastExit;
    case 'cond': {
      const vfs = sh.vfs();
      return evalCond(cmd.expr, { ectx: sh.expandCtx(vfs), vfs, cwd: state.cwd }) ? 0 : 1;
    }
    case 'arith':
      return evalArithParts(cmd.expr, sh.expandCtx()) !== 0 ? 0 : 1;
  }
}
