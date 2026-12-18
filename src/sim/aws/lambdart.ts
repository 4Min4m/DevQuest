/**
 * The Lambda Python runtime: imports the handler's module (cold start), calls the handler with the
 * event and a context object, and reports like AWS: the result or the error JSON, log lines
 * (START, prints, [ERROR] tracebacks, END, REPORT) in CloudWatch Logs when the role allows it,
 * timeouts, and Invocations/Errors/Duration metrics. boto3 calls run as the function's role.
 */
import type { SimState } from '../state';
import { ACCOUNT, AwsError, type Caller } from './api';
import { iso as isoPlus } from './alarms';
import { decide } from './iam';
import { hexId, uuidOf } from './ids';
import { type Invocation, type LambdaFn, lambdaRun, roleOfFn } from './lambda';
import { appendLog, findGroup, groupArn } from './logs';
import { record } from './metrics';
import { EXC, Interp, NotSimulated, TimedOut, bi, dumpsPy, jsonText } from './py/interp';
import { PySyntaxError } from './py/lexer';
import { parse } from './py/parser';
import { type Kwargs, NotSerializable, PyClass, PyDict, PyErr, PyExc, PyModule, PyObj, fromJson, str, toJson, type V } from './py/values';

/** Client methods appear on first use (any snake_case name). */
class MethodMap extends Map<string, V> {
  constructor(private make: (name: string) => V) {
    super();
  }
  override get(k: string): V | undefined {
    const have = super.get(k);
    if (have !== undefined) return have;
    if (!/^[a-z][a-z0-9_]*$/.test(k)) return undefined;
    const m = this.make(k);
    this.set(k, m);
    return m;
  }
}
import type { AwsState } from './types';

/** Set by cli.ts: run an aws CLI operation with parameters (boto3 → the same code as the CLI). */
export const boto3Hooks: { call?: (c: Caller, svc: string, op: string, params: Record<string, unknown>) => unknown } = {};

const ClientError = new PyClass('ClientError', EXC.Exception, 'botocore.exceptions');
const ParamValidationError = new PyClass('ParamValidationError', EXC.ValueError, 'botocore.exceptions');
const NoRegionError = new PyClass('NoRegionError', EXC.Exception, 'botocore.exceptions');

const CLIENT_NAMES: Record<string, string> = { ec2: 'EC2', s3: 'S3', sns: 'SNS', cloudwatch: 'CloudWatch', rds: 'RDS', logs: 'CloudWatchLogs', sts: 'STS', autoscaling: 'AutoScaling', elbv2: 'ElasticLoadBalancingv2', lambda: 'Lambda', events: 'EventBridge', iam: 'IAM' };

const pascal = (s: string) => s.split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');

interface RunCtx {
  world: SimState;
  aws: AwsState;
  f: LambdaFn;
  requestId: string;
  elapsed: number;
  steps: number;
  lines: string[];
  timeoutMs: number;
  memoryMb: number;
}

function clientFor(it: Interp, rc: RunCtx, service: string, region: string): PyObj {
  const type = CLIENT_NAMES[service];
  const role = roleOfFn(rc.aws, rc.f);
  const c: Caller = { aws: rc.aws, user: '', region, state: rc.world, role: { name: role?.name ?? 'unknown', session: rc.f.name } };
  const call = (method: string) =>
    bi(method, (args, kw) => {
      if (args.length) throw it.error('TypeError', `${method}() only accepts keyword arguments.`);
      rc.elapsed += 35 + (method.length % 7) * 6;
      const params: Record<string, unknown> = {};
      for (const [k, v] of kw) params[k] = toJson(v);
      const opName = pascal(method);
      try {
        if (service === 's3' && method === 'get_object') {
          const out = boto3Hooks.call!(c, 's3api', 'get-object-body', params) as { body: string; meta: Record<string, unknown> };
          const body = new PyObj('StreamingBody');
          body.attrs.set('read', bi('read', () => out.body));
          const d = fromJson(out.meta) as PyDict;
          d.set('Body', body);
          d.set('ResponseMetadata', meta(rc));
          return d;
        }
        const svc = service === 's3' ? 's3api' : service;
        const r = boto3Hooks.call!(c, svc, method.replace(/_/g, '-'), params);
        const d = r === undefined ? new PyDict() : fromJson(r);
        if (d instanceof PyDict) d.set('ResponseMetadata', meta(rc));
        return d;
      } catch (e) {
        if (e instanceof AwsError) {
          const exc = new PyExc(ClientError, []);
          exc.attrs.set('__str__', `An error occurred (${e.code}) when calling the ${e.op || opName} operation: ${e.message}`);
          exc.attrs.set('response', PyDict.from([['Error', PyDict.from([['Code', e.code], ['Message', e.message]])], ['ResponseMetadata', meta(rc, 400)]]));
          exc.attrs.set('operation_name', e.op || opName);
          throw it.raise(exc);
        }
        if (e instanceof Error && e.name === 'CliUsage') {
          const missing = /--([\w-]+)/.exec(e.message)?.[1];
          const exc = new PyExc(ParamValidationError, []);
          exc.attrs.set('__str__', `Parameter validation failed:\n${missing ? `Missing required parameter in input: "${missing.split('-').map((w) => (w === 'db' ? 'DB' : w.charAt(0).toUpperCase() + w.slice(1))).join('')}"` : e.message.trim()}`);
          throw it.raise(exc);
        }
        if (e instanceof Error && e.name === 'NotSimulated') throw new NotSimulated(e.message);
        throw e;
      }
    });
  return new PyObj(type, new MethodMap(call));
}

function meta(rc: RunCtx, status = 200): PyDict {
  return PyDict.from([['RequestId', uuidOf(rc.aws, 'boto')], ['HTTPStatusCode', status], ['RetryAttempts', 0]]);
}

function boto3Module(it: Interp, rc: RunCtx): PyModule {
  const attrs = new Map<string, V>();
  attrs.set(
    'client',
    bi('client', (args, kw: Kwargs) => {
      const service = str(args[0] ?? kw.get('service_name') ?? null);
      const region = kw.has('region_name') ? str(kw.get('region_name')!) : rc.f.region;
      if (!CLIENT_NAMES[service]) {
        throw new NotSimulated(`boto3.client('${service}') is not simulated (${Object.keys(CLIENT_NAMES).join(', ')})`);
      }
      rc.elapsed += 60;
      return clientFor(it, rc, service, region);
    }),
  );
  attrs.set('resource', bi('resource', () => {
    throw new NotSimulated('boto3.resource() is not simulated; use boto3.client()');
  }));
  attrs.set('__version__', '1.34.145');
  return new PyModule('boto3', attrs);
}

function contextObj(rc: RunCtx): PyObj {
  const o = new PyObj('LambdaContext');
  o.attrs.set('function_name', rc.f.name);
  o.attrs.set('function_version', '$LATEST');
  o.attrs.set('invoked_function_arn', rc.f.arn);
  o.attrs.set('memory_limit_in_mb', String(rc.f.memory));
  o.attrs.set('aws_request_id', rc.requestId);
  o.attrs.set('log_group_name', `/aws/lambda/${rc.f.name}`);
  o.attrs.set('log_stream_name', rc.f.logStream ?? '');
  o.attrs.set('get_remaining_time_in_millis', bi('get_remaining_time_in_millis', () => Math.max(0, Math.round(rc.timeoutMs - rc.elapsed))));
  return o;
}

const MAX_STEPS = 300_000;

interface Outcome {
  ok: boolean;
  result?: string;
  errorType?: string;
  errorMessage?: string;
  stackTrace?: string[];
  timedOut?: boolean;
}

function traceLines(f: LambdaFn, file: string, frames: [string, number][]): string[] {
  const src = (f.files[file] ?? '').split('\n');
  return frames
    .filter(([name]) => name !== '<module>')
    .map(([name, line]) => `  File "/var/task/${file}", line ${line}, in ${name}\n    ${(src[line - 1] ?? '').trim()}\n`);
}

function execute(rc: RunCtx, event: unknown, cold: boolean): Outcome {
  const { f } = rc;
  const dot = f.handler.lastIndexOf('.');
  const modName = dot > 0 ? f.handler.slice(0, dot) : f.handler;
  const handlerName = dot > 0 ? f.handler.slice(dot + 1) : '';
  const file = modName.replace(/\./g, '/') + '.py';
  const fail = (errorType: string, errorMessage: string, stackTrace: string[] = []): Outcome => ({ ok: false, errorType, errorMessage, stackTrace });
  if (dot <= 0) return fail('Runtime.MalformedHandlerName', `Bad handler '${f.handler}': not enough values to unpack (expected 2, got 1)`);
  const code = f.files[file];
  if (code === undefined) return fail('Runtime.ImportModuleError', `Unable to import module '${modName}': No module named '${modName}'`);
  const env = PyDict.from([
    ...Object.entries(f.env).map(([k, v]) => [k, v] as [V, V]),
    ['AWS_REGION', f.region],
    ['AWS_DEFAULT_REGION', f.region],
    ['AWS_LAMBDA_FUNCTION_NAME', f.name],
    ['AWS_LAMBDA_FUNCTION_MEMORY_SIZE', String(f.memory)],
    ['AWS_LAMBDA_FUNCTION_VERSION', '$LATEST'],
    ['AWS_LAMBDA_LOG_GROUP_NAME', `/aws/lambda/${f.name}`],
    ['LAMBDA_TASK_ROOT', '/var/task'],
  ]);
  const host = {
    print: (text: string) => {
      for (const l of text.replace(/\n$/, '').split('\n')) rc.lines.push(l);
    },
    log: (level: string, msg: string) => rc.lines.push(`[${level}]\t${new Date(rc.world.clock + rc.elapsed).toISOString()}\t${rc.requestId}\t${msg}`),
    tick: () => {
      rc.steps++;
      rc.elapsed += 0.002;
      if (rc.steps > MAX_STEPS || rc.elapsed > rc.timeoutMs) throw new TimedOut();
    },
    sleep: (s: number) => {
      rc.elapsed += s * 1000;
      if (rc.elapsed > rc.timeoutMs) throw new TimedOut();
    },
    now: () => rc.world.clock + rc.elapsed,
    environ: env,
    modules: {
      boto3: (it: Interp) => boto3Module(it, rc),
      botocore: () => new PyModule('botocore', new Map()),
      'botocore.exceptions': () => new PyModule('botocore.exceptions', new Map<string, V>([['ClientError', ClientError], ['ParamValidationError', ParamValidationError], ['NoRegionError', NoRegionError]])),
    },
  };
  const it = new Interp(host, file);
  try {
    let body;
    try {
      body = parse(code);
    } catch (e) {
      if (e instanceof PySyntaxError) return fail('Runtime.UserCodeSyntaxError', `Syntax error in module '${modName}': ${e.message} (${file}, line ${e.line})`, [`  File "/var/task/${file}" Line ${e.line}\n        ${(code.split('\n')[e.line - 1] ?? '').trim()}\n`]);
      throw e;
    }
    // A warm container keeps the module (and its globals) from the last cold start: re-running the
    // module code is equivalent here, since state does not survive between invocations in the sim.
    if (cold) rc.elapsed += 0;
    try {
      it.runModule(body);
    } catch (e) {
      if (e instanceof PyErr) {
        if (e.exc.cls.isSub(EXC.ImportError)) return fail('Runtime.ImportModuleError', `Unable to import module '${modName}': ${str(e.exc)}`);
        return fail(e.exc.cls.name, str(e.exc), traceLines(f, file, e.frames));
      }
      throw e;
    }
    const handler = it.globals.vars.get(handlerName);
    if (handler === undefined) return fail('Runtime.HandlerNotFound', `Handler '${handlerName}' missing on module '${modName}'`);
    const result = it.call(handler, [fromJson(event), contextObj(rc)]);
    try {
      return { ok: true, result: jsonText(it, result) };
    } catch (e) {
      if (e instanceof NotSerializable) return fail('Runtime.MarshalError', `Unable to marshal response: Object of type ${e.type} is not JSON serializable`);
      throw e;
    }
  } catch (e) {
    if (e instanceof TimedOut) return { ok: false, timedOut: true };
    if (e instanceof PyErr) return fail(e.exc.cls.name === 'ClientError' ? 'ClientError' : e.exc.cls.name, str(e.exc), traceLines(f, file, e.frames));
    if (e instanceof NotSimulated) return fail('Runtime.NotSimulated', `opsipelago: ${e.message}`);
    throw e;
  }
}

const two = (n: number) => String(n).padStart(2, '0');
const fmtMs = (n: number) => n.toFixed(2);

/** Run a function on an event: logs, metrics and the record of the invocation. */
export function runLambda(world: SimState, aws: AwsState, f: LambdaFn, event: unknown, source: string): Invocation & { logs: string[] } {
  const now = world.clock;
  const requestId = uuidOf(aws, 'req');
  const cold = !f.warmUntil || now > f.warmUntil;
  if (cold) {
    const d = new Date(now);
    f.logStream = `${d.getUTCFullYear()}/${two(d.getUTCMonth() + 1)}/${two(d.getUTCDate())}/[$LATEST]${hexId(aws, 'stream', 32)}`;
  }
  f.warmUntil = now + 10 * 60_000;
  const rc: RunCtx = { world, aws, f, requestId, elapsed: 0.8, steps: 0, lines: [], timeoutMs: f.timeout * 1000, memoryMb: f.memory };
  const out = execute(rc, event, cold);
  const ts = (ms: number) => new Date(ms).toISOString();
  const logs: string[] = [];
  const version = f.runtime.replace('python', 'python:') + '.v38';
  if (cold) logs.push(`INIT_START Runtime Version: ${version}\tRuntime Version ARN: arn:aws:lambda:${f.region}::runtime:${runtimeArnHash(f.runtime)}`);
  logs.push(`START RequestId: ${requestId} Version: $LATEST`);
  logs.push(...rc.lines);
  let duration = Math.min(rc.elapsed, rc.timeoutMs);
  if (out.timedOut) {
    duration = rc.timeoutMs;
    logs.push(`${ts(now + duration)} ${requestId} Task timed out after ${f.timeout.toFixed(2)} seconds`);
  } else if (!out.ok) {
    const tb = out.stackTrace?.length ? `\nTraceback (most recent call last):\n${out.stackTrace.join('').trimEnd()}` : '';
    logs.push(`[ERROR] ${out.errorType}: ${out.errorMessage}${tb}`);
  }
  logs.push(`END RequestId: ${requestId}`);
  const initMs = cold ? 80 + (f.codeSize % 40) + Object.keys(f.files).length * 3.17 : 0;
  const memUsed = Math.min(f.memory, 31 + Math.round(f.codeSize / 20_000) + (rc.lines.length > 0 ? 2 : 0) + (rc.steps > 1000 ? 4 : 0) + (out.timedOut ? 1 : 0) + 45 * (rc.elapsed > 30 ? 1 : 0));
  logs.push(
    `REPORT RequestId: ${requestId}\tDuration: ${fmtMs(duration)} ms\tBilled Duration: ${Math.ceil(duration + (out.timedOut ? 0 : 0))} ms\tMemory Size: ${f.memory} MB\tMax Memory Used: ${memUsed} MB${cold ? `\tInit Duration: ${fmtMs(initMs)} ms` : ''}${out.timedOut ? '\tStatus: timeout' : ''}`,
  );
  writeLogs(aws, f, logs, now);
  // Metrics.
  const dims = { FunctionName: f.name };
  record(aws, f.region, 'AWS/Lambda', 'Invocations', dims, 1, now, 'Count');
  record(aws, f.region, 'AWS/Lambda', 'Errors', dims, out.ok ? 0 : 1, now, 'Count');
  record(aws, f.region, 'AWS/Lambda', 'Duration', dims, Math.round(duration * 100) / 100, now, 'Milliseconds');
  const inv: Invocation = {
    at: now,
    requestId,
    source,
    status: out.ok ? 'Success' : 'Failed',
    ...(out.ok
      ? { result: out.result }
      : out.timedOut
        ? { errorType: 'Sandbox.Timedout', errorMessage: `RequestId: ${requestId} Error: Task timed out after ${f.timeout.toFixed(2)} seconds` }
        : { errorType: out.errorType, errorMessage: out.errorMessage }),
  };
  f.invocations.push(inv);
  if (f.invocations.length > 50) f.invocations.shift();
  const payload = out.ok
    ? out.result!
    : out.timedOut
      ? JSON.stringify({ errorType: 'Sandbox.Timedout', errorMessage: inv.errorMessage })
      : dumpsPy({ errorMessage: out.errorMessage, errorType: out.errorType, requestId, stackTrace: out.stackTrace ?? [] }, undefined, false);
  return { ...inv, logs, result: payload } as Invocation & { logs: string[] };
}

export const runtimeArnHash = (runtime: string) => {
  let h = 7;
  for (const ch of runtime) h = (h * 131 + ch.charCodeAt(0)) >>> 0;
  return (h.toString(16) + '0f2e4c8a6b1d3f5e7a9c0b2d4f6e8a1c3e5f7b9d0a2c4e6f8b1d3f5a7c9e0b2d').slice(0, 64);
};

/** The log group gets the lines when the role may write them (AWSLambdaBasicExecutionRole). */
function writeLogs(aws: AwsState, f: LambdaFn, lines: string[], at: number): void {
  const role = roleOfFn(aws, f);
  if (!role) return;
  const group = `/aws/lambda/${f.name}`;
  const arn = `arn:aws:logs:${f.region}:${ACCOUNT}:log-group:${group}`;
  const may = (action: string, resource: string) => decide(aws, { kind: 'role', name: role.name }, action, resource, { region: f.region }) === 'allowed';
  const existing = findGroup(aws, f.region, group);
  if (!existing && !may('logs:CreateLogGroup', arn + ':*')) return;
  if (!may('logs:CreateLogStream', `${arn}:log-stream:${f.logStream}`) || !may('logs:PutLogEvents', `${arn}:log-stream:${f.logStream}`)) return;
  appendLog(aws, f.region, group, f.logStream!, lines, at);
  void groupArn;
  void isoPlus;
}

lambdaRun.run = runLambda;
