/**
 * AWS Lambda: Python functions from a .zip (see lambdart.ts for how they run), their execution role,
 * resource policy (who may invoke them: sns.amazonaws.com, events.amazonaws.com, CloudWatch alarms),
 * configuration, and invocations from the CLI, SNS, alarms and EventBridge.
 */
import type { SimState } from '../state';
import { readZip } from '../commands/linux/zip';
import { ACCOUNT, AwsError, authorize, type Caller } from './api';
import { alarmHooks } from './alarms';
import { iamOf, parsePolicy, type Role, type Statement } from './iam';
import { uuidOf } from './ids';
import { snsHooks } from './sns';
import type { AwsState } from './types';

export const PY_RUNTIMES = ['python3.9', 'python3.10', 'python3.11', 'python3.12', 'python3.13'];
const OTHER_RUNTIMES = ['nodejs18.x', 'nodejs20.x', 'nodejs22.x', 'java11', 'java17', 'java21', 'java8.al2', 'dotnet8', 'ruby3.2', 'ruby3.3', 'provided.al2', 'provided.al2023'];
export const ALL_RUNTIMES = [...OTHER_RUNTIMES.slice(0, 3), ...PY_RUNTIMES, ...OTHER_RUNTIMES.slice(3)];

/** A resource-policy statement (`add-permission`). */
export interface Permission {
  sid: string;
  principal: string;
  action: string;
  sourceArn?: string;
  sourceAccount?: string;
}

export interface Invocation {
  at: number;
  requestId: string;
  status: 'Success' | 'Failed';
  errorType?: string;
  errorMessage?: string;
  /** The returned payload (JSON text). */
  result?: string;
  /** Who invoked it: cli, sns, alarm, events. */
  source: string;
}

export interface LambdaFn {
  name: string;
  arn: string;
  region: string;
  runtime: string;
  role: string;
  handler: string;
  files: Record<string, string>;
  codeSha: string;
  codeSize: number;
  timeout: number;
  memory: number;
  env: Record<string, string>;
  description: string;
  tags: Record<string, string>;
  policy: Permission[];
  created: number;
  modified: number;
  /** Pending until this time after create (and InProgress after an update). */
  readyAt: number;
  updatedAt?: number;
  revision: string;
  /** Warm until (a cold start re-runs the module's init code). */
  warmUntil?: number;
  logStream?: string;
  invocations: Invocation[];
}

export interface LambdaState {
  functions: LambdaFn[];
}

export const lambdaOf = (aws: AwsState): LambdaState => (aws.lambda ??= { functions: [] });

const NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const isoMs = (ms: number) => new Date(ms).toISOString().replace('Z', '+0000');

/** `name`, a partial ARN or a full function ARN → the function name. */
export function fnName(ref: string): string {
  const m = /^arn:aws:lambda:[a-z0-9-]+:\d{12}:function:([\w-]+)(?::[\w$-]+)?$/.exec(ref);
  return m ? m[1] : ref;
}

export function findFn(aws: AwsState, region: string, ref: string): LambdaFn | undefined {
  const m = /^arn:aws:lambda:([a-z0-9-]+):/.exec(ref);
  return aws.lambda?.functions.find((f) => f.region === (m ? m[1] : region) && f.name === fnName(ref));
}

export function fnOf(c: Caller, ref: string, op: string): LambdaFn {
  const f = findFn(c.aws, c.region, ref);
  if (!f) {
    const arn = ref.startsWith('arn:') ? ref.replace(/:[\w$-]+$/, (s) => (s.startsWith(':function') ? s : s)) : `arn:aws:lambda:${c.region}:${ACCOUNT}:function:${ref}`;
    throw new AwsError('ResourceNotFoundException', `Function not found: ${arn}`, op);
  }
  return f;
}

export const fnState = (f: LambdaFn, now: number) => (now < f.readyAt ? 'Pending' : 'Active');
export const updateStatus = (f: LambdaFn, now: number) => (f.updatedAt !== undefined && now < f.updatedAt ? 'InProgress' : 'Successful');

/** May the service (`lambda.amazonaws.com`) assume the role? */
export function serviceTrusts(role: Role, service: string): boolean {
  let allowed = false;
  try {
    const doc = parsePolicy(role.trust);
    for (const s of ([] as Statement[]).concat(doc.Statement)) {
      const actions = ([] as string[]).concat(s.Action ?? []);
      if (!actions.some((a) => a === 'sts:AssumeRole' || a === 'sts:*' || a === '*')) continue;
      const p = s.Principal as { Service?: string | string[] } | string | undefined;
      const services = typeof p === 'object' && p ? ([] as string[]).concat(p.Service ?? []) : [];
      if (!services.includes(service)) continue;
      if (s.Effect === 'Deny') return false;
      allowed = true;
    }
  } catch {
    return false;
  }
  return allowed;
}

/** The role a function runs as (name), or undefined when it cannot be assumed. */
export function roleOfFn(aws: AwsState, f: LambdaFn): Role | undefined {
  const name = /:role\/(?:.*\/)?([\w+=,.@-]+)$/.exec(f.role)?.[1];
  const r = name ? iamOf(aws).roles[name] : undefined;
  return r && serviceTrusts(r, 'lambda.amazonaws.com') ? r : undefined;
}

function checkRole(c: Caller, roleArn: string, op: string): void {
  if (!/^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]+$/.test(roleArn)) {
    throw new AwsError('ValidationException', `1 validation error detected: Value '${roleArn}' at 'role' failed to satisfy constraint: Member must satisfy regular expression pattern: arn:(aws[a-zA-Z-]*)?:iam::\\d{12}:role/?[a-zA-Z_0-9+=,.@\\-_/]+`, op);
  }
  authorize(c, 'iam:PassRole', op, roleArn);
  const name = roleArn.split('/').pop()!;
  const r = iamOf(c.aws).roles[name];
  if (!r || !serviceTrusts(r, 'lambda.amazonaws.com')) throw new AwsError('InvalidParameterValueException', 'The role defined for the function cannot be assumed by Lambda.', op);
}

function checkRuntime(runtime: string, op: string): void {
  if (PY_RUNTIMES.includes(runtime)) return;
  if (OTHER_RUNTIMES.includes(runtime)) throw new AwsError('InvalidParameterValueException', `opsipelago: the ${runtime} runtime is not simulated; use a Python runtime (${PY_RUNTIMES.join(', ')})`, op);
  throw new AwsError('InvalidParameterValueException', `Value ${runtime} at 'runtime' failed to satisfy constraint: Member must satisfy enum value set: [${ALL_RUNTIMES.join(', ')}] or be a valid ARN`, op);
}

function unpack(zip: string | undefined, op: string): Record<string, string> {
  if (zip === undefined) throw new AwsError('InvalidParameterValueException', 'Please provide a source for function code.', op);
  const members = readZip(zip);
  if (!members) throw new AwsError('InvalidParameterValueException', 'Could not unzip uploaded file. Please check your file, then try to upload again.', op);
  const files: Record<string, string> = {};
  for (const m of members) if (!m.dir) files[m.path.replace(/^(\.\/)+/, '')] = m.content ?? '';
  return files;
}

/** A base64 SHA-256-looking hash of the deployment package (deterministic): CodeSha256. */
export function zipHash(text: string): string {
  let h = 2166136261;
  const out: number[] = [];
  for (let k = 0; k < 32; k++) {
    for (let i = 0; i < text.length; i += 7) h = Math.imul(h ^ (text.charCodeAt(i) + k), 16777619) >>> 0;
    out.push(h & 255);
  }
  return b64(String.fromCharCode(...out));
}

export function b64(binary: string): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < binary.length; i += 3) {
    const [a, b, c] = [binary.charCodeAt(i), binary.charCodeAt(i + 1), binary.charCodeAt(i + 2)];
    const n = (a << 16) | ((b || 0) << 8) | (c || 0);
    out += chars[(n >> 18) & 63] + chars[(n >> 12) & 63] + (i + 1 < binary.length ? chars[(n >> 6) & 63] : '=') + (i + 2 < binary.length ? chars[n & 63] : '=');
  }
  return out;
}

/** UTF-8 text → base64. */
export const b64text = (s: string) => b64(String.fromCharCode(...new TextEncoder().encode(s)));

export interface CreateFn {
  name: string;
  runtime?: string;
  role?: string;
  handler?: string;
  zip?: string;
  timeout?: number;
  memory?: number;
  env?: Record<string, string>;
  description?: string;
  tags?: Record<string, string>;
}

function checkLimits(timeout: number | undefined, memory: number | undefined, op: string) {
  if (timeout !== undefined && (!Number.isInteger(timeout) || timeout < 1 || timeout > 900)) throw new AwsError('ValidationException', `1 validation error detected: Value '${timeout}' at 'timeout' failed to satisfy constraint: Member must have value ${timeout < 1 ? 'greater than or equal to 1' : 'less than or equal to 900'}`, op);
  if (memory !== undefined && (!Number.isInteger(memory) || memory < 128 || memory > 10240)) throw new AwsError('ValidationException', `1 validation error detected: Value '${memory}' at 'memorySize' failed to satisfy constraint: Member must have value ${memory < 128 ? 'greater than or equal to 128' : 'less than or equal to 10240'}`, op);
}

export function createFunction(c: Caller, o: CreateFn): LambdaFn {
  const op = 'CreateFunction';
  authorize(c, 'lambda:CreateFunction', op, `arn:aws:lambda:${c.region}:${ACCOUNT}:function:${o.name}`);
  if (!NAME_RE.test(o.name)) throw new AwsError('ValidationException', `1 validation error detected: Value '${o.name}' at 'functionName' failed to satisfy constraint: Member must satisfy regular expression pattern: (arn:(aws[a-zA-Z-]*)?:lambda:)?([a-z]{2}(-gov)?-[a-z]+-\\d{1}:)?(\\d{12}:)?(function:)?([a-zA-Z0-9-_]+)(:(\\$LATEST|[a-zA-Z0-9-_]+))?`, op);
  if (findFn(c.aws, c.region, o.name)) throw new AwsError('ResourceConflictException', `Function already exist: ${o.name}`, op);
  if (!o.runtime) throw new AwsError('InvalidParameterValueException', 'Runtime and Handler are mandatory parameters for functions created with deployment packages.', op);
  checkRuntime(o.runtime, op);
  if (!o.handler) throw new AwsError('InvalidParameterValueException', 'Runtime and Handler are mandatory parameters for functions created with deployment packages.', op);
  if (!o.role) throw new AwsError('ValidationException', "1 validation error detected: Value null at 'role' failed to satisfy constraint: Member must not be null", op);
  checkLimits(o.timeout, o.memory, op);
  checkRole(c, o.role, op);
  const files = unpack(o.zip, op);
  const now = c.state.clock;
  const f: LambdaFn = {
    name: o.name,
    arn: `arn:aws:lambda:${c.region}:${ACCOUNT}:function:${o.name}`,
    region: c.region,
    runtime: o.runtime,
    role: o.role,
    handler: o.handler,
    files,
    codeSha: zipHash(o.zip ?? ''),
    codeSize: Math.round((o.zip ?? '').length * 0.55),
    timeout: o.timeout ?? 3,
    memory: o.memory ?? 128,
    env: o.env ?? {},
    description: o.description ?? '',
    tags: o.tags ?? {},
    policy: [],
    created: now,
    modified: now,
    readyAt: now + 5_000,
    revision: uuidOf(c.aws, 'rev'),
    invocations: [],
  };
  lambdaOf(c.aws).functions.push(f);
  return f;
}

function checkUpdatable(f: LambdaFn, now: number, op: string) {
  if (fnState(f, now) === 'Pending' || updateStatus(f, now) === 'InProgress') {
    throw new AwsError('ResourceConflictException', `The operation cannot be performed at this time. ${fnState(f, now) === 'Pending' ? 'The function is currently in the following state: Pending' : `An update is in progress for resource: ${f.arn}`}`, op);
  }
}

export function updateCode(c: Caller, ref: string, zip: string | undefined): LambdaFn {
  const op = 'UpdateFunctionCode';
  authorize(c, 'lambda:UpdateFunctionCode', op);
  const f = fnOf(c, ref, op);
  checkUpdatable(f, c.state.clock, op);
  f.files = unpack(zip, op);
  f.codeSha = zipHash(zip ?? '');
  f.codeSize = Math.round((zip ?? '').length * 0.55);
  f.modified = c.state.clock;
  f.updatedAt = c.state.clock + 3_000;
  f.warmUntil = undefined;
  f.revision = uuidOf(c.aws, 'rev');
  return f;
}

export function updateConfig(c: Caller, ref: string, o: Partial<CreateFn>): LambdaFn {
  const op = 'UpdateFunctionConfiguration';
  authorize(c, 'lambda:UpdateFunctionConfiguration', op);
  const f = fnOf(c, ref, op);
  checkUpdatable(f, c.state.clock, op);
  if (o.runtime) checkRuntime(o.runtime, op);
  checkLimits(o.timeout, o.memory, op);
  if (o.role) checkRole(c, o.role, op);
  if (o.runtime) f.runtime = o.runtime;
  if (o.role) f.role = o.role;
  if (o.handler) f.handler = o.handler;
  if (o.timeout !== undefined) f.timeout = o.timeout;
  if (o.memory !== undefined) f.memory = o.memory;
  if (o.env) f.env = o.env;
  if (o.description !== undefined) f.description = o.description;
  f.modified = c.state.clock;
  f.updatedAt = c.state.clock + 3_000;
  f.warmUntil = undefined;
  f.revision = uuidOf(c.aws, 'rev');
  return f;
}

export function deleteFunction(c: Caller, ref: string): void {
  const op = 'DeleteFunction';
  authorize(c, 'lambda:DeleteFunction', op);
  const f = fnOf(c, ref, op);
  const s = lambdaOf(c.aws);
  s.functions = s.functions.filter((x) => x !== f);
}

const SERVICE_PRINCIPALS = ['sns.amazonaws.com', 'events.amazonaws.com', 's3.amazonaws.com', 'lambda.alarms.cloudwatch.amazonaws.com', 'logs.amazonaws.com', 'apigateway.amazonaws.com'];

export function addPermission(c: Caller, ref: string, p: Permission): Permission {
  const op = 'AddPermission';
  authorize(c, 'lambda:AddPermission', op);
  const f = fnOf(c, ref, op);
  if (!/^[\w-]{1,100}$/.test(p.sid)) throw new AwsError('ValidationException', `1 validation error detected: Value '${p.sid}' at 'statementId' failed to satisfy constraint: Member must satisfy regular expression pattern: ([a-zA-Z0-9-_]+)`, op);
  if (f.policy.some((x) => x.sid === p.sid)) throw new AwsError('ResourceConflictException', `The statement id (${p.sid}) provided already exists. Please provide a new statement id, or remove the existing statement.`, op);
  if (!/^lambda:(InvokeFunction|\*|GetFunction)$/.test(p.action)) throw new AwsError('ValidationException', `1 validation error detected: Value '${p.action}' at 'action' failed to satisfy constraint: Member must satisfy regular expression pattern: (lambda:[*]|lambda:[a-zA-Z]+|[*])`, op);
  if (!SERVICE_PRINCIPALS.includes(p.principal) && !/^(\d{12}|arn:aws:iam::\d{12}:(root|role\/.+|user\/.+)|\*)$/.test(p.principal)) throw new AwsError('InvalidParameterValueException', `The provided principal was invalid. Please check the principal and try again.`, op);
  f.policy.push(p);
  return p;
}

export function removePermission(c: Caller, ref: string, sid: string): void {
  const op = 'RemovePermission';
  authorize(c, 'lambda:RemovePermission', op);
  const f = fnOf(c, ref, op);
  const i = f.policy.findIndex((x) => x.sid === sid);
  if (i < 0) throw new AwsError('ResourceNotFoundException', 'Statement ' + sid + ' is not found in resource policy.', op);
  f.policy.splice(i, 1);
}

export function statementJson(f: LambdaFn, p: Permission) {
  const principal = p.principal.includes('.amazonaws.com') ? { Service: p.principal } : { AWS: /^\d{12}$/.test(p.principal) ? `arn:aws:iam::${p.principal}:root` : p.principal };
  const cond: Record<string, Record<string, string>> = {};
  if (p.sourceArn) cond.ArnLike = { 'AWS:SourceArn': p.sourceArn };
  if (p.sourceAccount) cond.StringEquals = { 'AWS:SourceAccount': p.sourceAccount };
  return { Sid: p.sid, Effect: 'Allow', Principal: principal, Action: p.action, Resource: f.arn, ...(Object.keys(cond).length ? { Condition: cond } : {}) };
}

export function policyJson(f: LambdaFn): string {
  return JSON.stringify({ Version: '2012-10-17', Id: 'default', Statement: f.policy.map((p) => statementJson(f, p)) });
}

/** Does the resource policy let a service (from `sourceArn`) invoke the function? */
export function serviceMayInvoke(f: LambdaFn, principal: string, sourceArn: string): boolean {
  const wild = (pattern: string, v: string) => new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$').test(v);
  return f.policy.some((p) => p.principal === principal && (p.action === 'lambda:InvokeFunction' || p.action === 'lambda:*') && (!p.sourceArn || wild(p.sourceArn, sourceArn)));
}

export function configShape(f: LambdaFn, now: number) {
  const pending = fnState(f, now) === 'Pending';
  return {
    FunctionName: f.name,
    FunctionArn: f.arn,
    Runtime: f.runtime,
    Role: f.role,
    Handler: f.handler,
    CodeSize: f.codeSize,
    Description: f.description,
    Timeout: f.timeout,
    MemorySize: f.memory,
    LastModified: isoMs(f.modified).replace(/\.(\d{3})\+0000$/, '.$1+0000'),
    CodeSha256: f.codeSha,
    Version: '$LATEST',
    ...(Object.keys(f.env).length ? { Environment: { Variables: f.env } } : {}),
    TracingConfig: { Mode: 'PassThrough' },
    RevisionId: f.revision,
    State: fnState(f, now),
    ...(pending ? { StateReason: 'The function is being created.', StateReasonCode: 'Creating' } : {}),
    LastUpdateStatus: pending ? 'InProgress' : updateStatus(f, now),
    ...(pending || updateStatus(f, now) === 'InProgress' ? { LastUpdateStatusReason: pending ? 'The function is being created.' : 'The function is being updated.', LastUpdateStatusReasonCode: pending ? 'Creating' : 'InProgress' } : {}),
    PackageType: 'Zip',
    Architectures: ['x86_64'],
    EphemeralStorage: { Size: 512 },
    SnapStart: { ApplyOn: 'None', OptimizationStatus: 'Off' },
    RuntimeVersionConfig: { RuntimeVersionArn: `arn:aws:lambda:${f.region}::runtime:${runtimeHash(f.runtime)}` },
    LoggingConfig: { LogFormat: 'Text', LogGroup: `/aws/lambda/${f.name}` },
  };
}

export const runtimeHash = (runtime: string) => {
  let h = 5381;
  for (const ch of runtime) h = (h * 33 + ch.charCodeAt(0)) >>> 0;
  return (h.toString(16) + 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f9').slice(0, 64);
};

// ------------------------------------------------------------------ invocation from services

/** Set by lambdart.ts: run the function on an event; returns the invocation. */
export const lambdaRun: { run?: (world: SimState, aws: AwsState, f: LambdaFn, event: unknown, source: string) => Invocation & { logs: string[] } } = {};

/** A service invokes a function (asynchronously): checks the resource policy. Returns an error, or null. */
export function invokeAs(world: SimState, aws: AwsState, fnArn: string, event: unknown, principal: string, sourceArn: string, source: string): string | null {
  const region = /^arn:aws:lambda:([a-z0-9-]+):/.exec(fnArn)?.[1] ?? 'us-east-1';
  const f = findFn(aws, region, fnArn);
  if (!f) return `Function not found: ${fnArn}`;
  if (!serviceMayInvoke(f, principal, sourceArn)) {
    return `${principal} is not authorized to perform: lambda:InvokeFunction on resource: ${f.arn} because no resource-based policy allows the lambda:InvokeFunction action`;
  }
  lambdaRun.run?.(world, aws, f, event, source);
  return null;
}

snsHooks.invoke = (world, aws, fnArn, event, principal, sourceArn) => invokeAs(world, aws, fnArn, event, principal, sourceArn, 'sns');
alarmHooks.invoke = (world, aws, fnArn, event, principal, sourceArn) => invokeAs(world, aws, fnArn, event, principal, sourceArn, 'alarm');
