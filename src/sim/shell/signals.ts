/** Control flow that unwinds the interpreter (thrown, never shown to the user). */

/** `break [n]` / `continue [n]`. */
export class LoopSignal {
  constructor(
    readonly kind: 'break' | 'continue',
    public levels: number,
  ) {}
}

/** `return [code]` from a function or a sourced file. */
export class ReturnSignal {
  constructor(readonly code: number) {}
}

/** `exit [code]` inside a script or subshell, or a failing command under `set -e`. */
export class ExitSignal {
  constructor(readonly code: number) {}
}

/** Too many loop iterations in one command line: almost certainly an infinite loop. */
export class LoopLimit {}

/** How many loop iterations one command line may run before the simulator stops it. */
export const MAX_ITERATIONS = 10000;
