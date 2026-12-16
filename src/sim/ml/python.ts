/**
 * `python3` on the workstation: runs simulated training scripts (see trainer.ts). Anything else
 * says that real Python lives in the notebook missions.
 */
import { parsePyYaml as parseYaml } from './pyyaml';
import type { CommandContext, CommandDef } from '../shell/types';
import { dirname } from '../vfs/path';
import { isDriftScript, planDrift, runDrift } from './drift';
import { logToMlflow } from './log';
import { isTrainingScript, planScript, PyError, renderPrints, serializeModel, train } from './trainer';

function readOrNull(ctx: CommandContext, path: string): string | null {
  try {
    return ctx.vfs.readFile(ctx.resolve(path));
  } catch {
    return null;
  }
}

function runScript(ctx: CommandContext, file: string, argv: string[] = []): number {
  const src = readOrNull(ctx, file);
  if (src === null) {
    ctx.err(`${ctx.name}: can't open file '${ctx.resolve(file)}': [Errno 2] No such file or directory\n`);
    return 2;
  }
  if (isDriftScript(src)) return driftScript(ctx, file, src, argv);
  if (!isTrainingScript(src)) {
    ctx.err(`opsipelago: ${ctx.name} runs simulated scikit-learn training scripts only; write other Python in a notebook mission\n`);
    return 2;
  }
  const plan = planScript(src);
  const fail = (e: PyError) => {
    ctx.err(e.traceback());
    return 1;
  };
  let params: Record<string, unknown> = {};
  if (plan.paramsFile) {
    const text = readOrNull(ctx, plan.paramsFile);
    if (text === null) return fail(new PyError('FileNotFoundError', `[Errno 2] No such file or directory: '${plan.paramsFile}'`, file));
    let doc: unknown;
    try {
      doc = parseYaml(text);
    } catch (e) {
      return fail(new PyError('yaml.scanner.ScannerError', (e as Error).message.split('\n')[0], file));
    }
    const section = plan.paramsSection ? (doc as Record<string, unknown> | null)?.[plan.paramsSection] : doc;
    if (plan.paramsSection && (section === undefined || section === null)) return fail(new PyError('KeyError', `'${plan.paramsSection}'`, file));
    params = (section ?? {}) as Record<string, unknown>;
  }
  let result;
  try {
    result = train(plan, src, params, (p) => readOrNull(ctx, p), file);
  } catch (e) {
    if (e instanceof PyError) return fail(e);
    throw e;
  }
  for (const w of result.warnings) ctx.note(w);
  const write = (path: string, content: string): boolean => {
    const abs = ctx.resolve(path);
    if (!ctx.vfs.isDir(dirname(abs))) {
      if (/os\.makedirs\(|mkdir\(/.test(src)) ctx.vfs.mkdir(dirname(abs), { parents: true });
      else {
        fail(new PyError('FileNotFoundError', `[Errno 2] No such file or directory: '${path}'`, file));
        return false;
      }
    }
    ctx.vfs.writeFile(abs, content);
    return true;
  };
  if (plan.modelOut && !write(plan.modelOut, serializeModel(result.model))) return 1;
  if (plan.metricsOut) {
    const indent = /json\.dump\([^)]*indent\s*=\s*(\d+)/.exec(src);
    const body = indent ? JSON.stringify(result.metrics, null, Number(indent[1])) : JSON.stringify(result.metrics).replace(/,/g, ', ').replace(/:/g, ': ');
    if (!write(plan.metricsOut, body)) return 1;
  }
  ctx.out(renderPrints(plan, result.metrics, result.params));
  if (plan.mlflow.used && (plan.mlflow.logParams || plan.mlflow.logMetrics || plan.mlflow.logModel)) {
    const log = logToMlflow(ctx.state, ctx.vfs, ctx.env, ctx.state.cwd, plan, result, params, file);
    if (log.error) {
      ctx.err(`Traceback (most recent call last):\n  File "${file}", line 1, in <module>\n${log.error}\n`);
      return 1;
    }
    if (log.notes) ctx.note(log.notes);
    ctx.out(log.out);
  }
  return 0;
}

function driftScript(ctx: CommandContext, file: string, src: string, argv: string[]): number {
  const plan = planDrift(src);
  let run;
  try {
    run = runDrift(plan, file, argv, (p) => readOrNull(ctx, p));
  } catch (e) {
    if (e instanceof PyError) {
      ctx.err(e.traceback());
      return 1;
    }
    throw e;
  }
  ctx.out(run.out);
  if (plan.reportOut) {
    const abs = ctx.resolve(plan.reportOut);
    if (!ctx.vfs.isDir(dirname(abs))) {
      ctx.err(new PyError('FileNotFoundError', `[Errno 2] No such file or directory: '${plan.reportOut}'`, file).traceback());
      return 1;
    }
    ctx.vfs.writeFile(abs, JSON.stringify(run.report, null, 2));
  }
  return plan.exitOnDrift && run.drifted ? 1 : 0;
}

export const python: CommandDef = {
  name: 'python3',
  summary: 'run a (simulated) Python training script',
  run(ctx) {
    const [first, ...rest] = ctx.args;
    if (first === '--version' || first === '-V') {
      ctx.out('Python 3.12.7\n');
      return 0;
    }
    if (first === undefined) {
      ctx.err(`opsipelago: the interactive ${ctx.name} prompt is not simulated; open a notebook mission for real Python\n`);
      return 2;
    }
    if (first === '-m' && rest[0] === 'pip') {
      ctx.err(`opsipelago: pip is not simulated on the workstation (the training packages are already installed)\n`);
      return 2;
    }
    if (first.startsWith('-')) {
      ctx.err(`opsipelago: ${ctx.name} ${first} is not simulated; open a notebook mission for real Python\n`);
      return 2;
    }
    return runScript(ctx, first, rest);
  },
};

