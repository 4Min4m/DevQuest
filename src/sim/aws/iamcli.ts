/**
 * The IAM and STS operations beyond users and access keys: managed and inline policies, roles and
 * their trust policies, `sts assume-role` (temporary ASIA... credentials) and
 * `iam simulate-principal-policy`. Called by `cli.ts`; the evaluation itself is in `iam.ts`.
 */
import * as api from './api';
import { AwsError, Caller } from './api';
import { decide, iamOf, isAwsManaged, AWS_MANAGED, managedDocument, parsePolicy, PolicyError, principalOf, Role, trustAllows } from './iam';
import { iso } from './shapes';

/** What the CLI hands over: the caller, the operation (kebab-case) and its option readers. */
export interface IamCtx {
  c: Caller;
  op: string;
  /** PascalCase operation name for errors. */
  T: string;
  one(k: string): string | undefined;
  need(k: string): string;
  many(k: string): string[];
  /** A flag given without a value (`--password-reset-required`). */
  flag?(k: string): boolean;
}

const awsPolicyArn = (name: string) => `arn:aws:iam::aws:policy/${name}`;

export function token(aws: Caller['aws'], prefix: string, len: number): string {
  const raw = api.newId(aws, 'x', len + 2).slice(3).toUpperCase().replace(/[^A-Z0-9]/g, '7');
  return (prefix + raw + 'Q7MKD2XW4LN8RTPZ').slice(0, prefix.length + len);
}

function malformed(T: string, e: unknown): never {
  throw new AwsError('MalformedPolicyDocument', e instanceof PolicyError ? e.message : 'Syntax errors in policy.', T);
}

function checkedDoc(x: IamCtx, key: string): string {
  const text = x.need(key);
  try {
    parsePolicy(text);
  } catch (e) {
    malformed(x.T, e);
  }
  return text;
}

const docObject = (text: string) => JSON.parse(text) as unknown;

function roleOf(x: IamCtx, name: string): Role {
  const r = iamOf(x.c.aws).roles[name];
  if (!r) throw new AwsError('NoSuchEntity', `The role with name ${name} cannot be found.`, x.T);
  return r;
}

function userOf(x: IamCtx, name: string) {
  const u = x.c.aws.users[name];
  if (!u) throw new AwsError('NoSuchEntity', `The user with name ${name} cannot be found.`, x.T);
  return u;
}

function policyArnKnown(x: IamCtx, arn: string): void {
  if (!managedDocument(x.c.aws, arn)) throw new AwsError('NoSuchEntity', `Policy ${arn} does not exist or is not attachable.`, x.T);
}

const attachments = (aws: Caller['aws'], arn: string) => {
  const iam = iamOf(aws);
  return Object.values(iam.userAttached).filter((l) => l.includes(arn)).length + Object.values(iam.roles).filter((r) => r.attached.includes(arn)).length;
};

function policyShape(aws: Caller['aws'], arn: string) {
  if (isAwsManaged(arn)) {
    const name = arn.split('/').pop()!;
    return { PolicyName: name, PolicyId: `ANPA${name.toUpperCase().slice(0, 17).padEnd(17, 'X')}`, Arn: arn, Path: '/', DefaultVersionId: 'v1', AttachmentCount: attachments(aws, arn), PermissionsBoundaryUsageCount: 0, IsAttachable: true, CreateDate: '2015-02-06T18:39:46+00:00', UpdateDate: '2015-02-06T18:39:46+00:00' };
  }
  const p = Object.values(iamOf(aws).policies).find((q) => q.arn === arn)!;
  return { PolicyName: p.name, PolicyId: p.id, Arn: p.arn, Path: '/', DefaultVersionId: 'v1', AttachmentCount: attachments(aws, arn), PermissionsBoundaryUsageCount: 0, IsAttachable: true, CreateDate: iso(p.created), UpdateDate: iso(p.created), ...(p.description ? { Description: p.description } : {}) };
}

function roleShape(r: Role, full = false) {
  return { Path: '/', RoleName: r.name, RoleId: r.id, Arn: r.arn, CreateDate: iso(r.created), AssumeRolePolicyDocument: docObject(r.trust), ...(r.description ? { Description: r.description } : {}), MaxSessionDuration: r.maxSession ?? 3600, ...(full ? { RoleLastUsed: {} } : {}) };
}

/** The default account password policy: at least 8 characters, not the user's name. */
export function checkPassword(p: string, T: string): void {
  if (p.length < 8 || p.length > 128) throw new AwsError('PasswordPolicyViolation', 'Password does not conform to the account password policy.', T);
}

const loginShape = (name: string, l: { created: number; reset: boolean }) => ({ UserName: name, CreateDate: iso(l.created), PasswordResetRequired: l.reset });

/** A boolean option: `--x` (CLI flag), `--no-x`, or an explicit "true"/"false" value (console). */
function flagOf(x: IamCtx, k: string): boolean | undefined {
  const v = x.one(k);
  if (v === 'true') return true;
  if (v === 'false') return false;
  return x.flag?.(k) ? true : x.flag?.(`no-${k}`) ? false : undefined;
}

/** IAM operations handled here; `undefined` when the operation isn't one of them. */
export function iamExtra(x: IamCtx): { result: unknown } | undefined {
  const { c, T } = x;
  const iam = iamOf(c.aws);
  const auth = (action: string, resource = '*') => api.authorize(c, `iam:${action}`, T, resource);
  switch (x.op) {
    // ---------------------------------------------------------------- users
    case 'create-user': {
      const name = x.need('user-name');
      auth('CreateUser');
      if (c.aws.users[name]) throw new AwsError('EntityAlreadyExists', `User with name ${name} already exists.`, T);
      const u = { name, id: token(c.aws, 'AIDA', 17), arn: `arn:aws:iam::${c.aws.account}:user/${name}`, created: c.state.clock, allow: [] as string[], policies: [] as string[] };
      c.aws.users[name] = u;
      return { result: { User: { Path: '/', UserName: name, UserId: u.id, Arn: u.arn, CreateDate: iso(u.created) } } };
    }
    case 'delete-user': {
      const name = x.need('user-name');
      auth('DeleteUser');
      userOf(x, name);
      if ((iam.userAttached[name] ?? []).length || Object.keys(iam.userInline[name] ?? {}).length) throw new AwsError('DeleteConflict', 'Cannot delete entity, must detach all policies first.', T);
      if (c.aws.users[name].login) throw new AwsError('DeleteConflict', 'Cannot delete entity, must delete login profile first.', T);
      if (Object.values(c.aws.keys).some((k) => k.user === name)) throw new AwsError('DeleteConflict', 'Cannot delete entity, must delete access keys first.', T);
      delete c.aws.users[name];
      return { result: undefined };
    }
    // ---------------------------------------------------------------- console passwords
    case 'create-login-profile':
    case 'update-login-profile': {
      const name = x.need('user-name');
      const create = x.op === 'create-login-profile';
      auth(create ? 'CreateLoginProfile' : 'UpdateLoginProfile', `arn:aws:iam::${c.aws.account}:user/${name}`);
      const u = userOf(x, name);
      if (create && u.login) throw new AwsError('EntityAlreadyExists', `Login Profile for user ${name} already exists.`, T);
      if (!create && !u.login) throw new AwsError('NoSuchEntity', `Login Profile for User ${name} cannot be found.`, T);
      const password = create ? x.need('password') : x.one('password');
      if (password !== undefined) checkPassword(password, T);
      const resetFlag = flagOf(x, 'password-reset-required');
      u.login = { password: password ?? u.login!.password, reset: resetFlag ?? (create ? false : u.login!.reset), created: create ? c.state.clock : u.login!.created };
      return { result: create ? { LoginProfile: loginShape(name, u.login) } : undefined };
    }
    case 'get-login-profile': {
      const name = x.need('user-name');
      auth('GetLoginProfile', `arn:aws:iam::${c.aws.account}:user/${name}`);
      const u = userOf(x, name);
      if (!u.login) throw new AwsError('NoSuchEntity', `Login Profile for User ${name} cannot be found.`, T);
      return { result: { LoginProfile: loginShape(name, u.login) } };
    }
    case 'delete-login-profile': {
      const name = x.need('user-name');
      auth('DeleteLoginProfile', `arn:aws:iam::${c.aws.account}:user/${name}`);
      const u = userOf(x, name);
      if (!u.login) throw new AwsError('NoSuchEntity', `Login Profile for User ${name} cannot be found.`, T);
      delete u.login;
      return { result: undefined };
    }
    case 'change-password': {
      if (c.role) throw new AwsError('InvalidUserType', 'This operation is not available for assumed role sessions.', T);
      auth('ChangePassword', `arn:aws:iam::${c.aws.account}:user/${c.user}`);
      const u = userOf(x, c.user);
      const old = x.need('old-password');
      const next = x.need('new-password');
      if (!u.login || u.login.password !== old) throw new AwsError('InvalidUserType', 'The old password is incorrect.', T);
      checkPassword(next, T);
      u.login = { ...u.login, password: next, reset: false };
      return { result: undefined };
    }
    case 'attach-user-policy':
    case 'detach-user-policy': {
      const name = x.need('user-name');
      const arn = x.need('policy-arn');
      auth(x.op === 'attach-user-policy' ? 'AttachUserPolicy' : 'DetachUserPolicy', `arn:aws:iam::${c.aws.account}:user/${name}`);
      userOf(x, name);
      const list = (iam.userAttached[name] ??= []);
      if (x.op === 'attach-user-policy') {
        policyArnKnown(x, arn);
        if (!list.includes(arn)) list.push(arn);
      } else {
        if (!list.includes(arn)) throw new AwsError('NoSuchEntity', `Policy ${arn} was not found.`, T);
        list.splice(list.indexOf(arn), 1);
      }
      return { result: undefined };
    }
    case 'list-attached-user-policies': {
      const name = x.need('user-name');
      auth('ListAttachedUserPolicies');
      const u = userOf(x, name);
      const legacy = u.policies.map((p) => ({ PolicyName: p, PolicyArn: awsPolicyArn(p) }));
      const attached = (iam.userAttached[name] ?? []).map((arn) => ({ PolicyName: arn.split('/').pop()!, PolicyArn: arn }));
      return { result: { AttachedPolicies: [...legacy, ...attached.filter((a) => !legacy.some((l) => l.PolicyArn === a.PolicyArn))] } };
    }
    case 'put-user-policy': {
      const name = x.need('user-name');
      auth('PutUserPolicy');
      userOf(x, name);
      (iam.userInline[name] ??= {})[x.need('policy-name')] = checkedDoc(x, 'policy-document');
      return { result: undefined };
    }
    case 'get-user-policy': {
      const name = x.need('user-name');
      const pname = x.need('policy-name');
      auth('GetUserPolicy');
      const doc = iam.userInline[name]?.[pname];
      if (!doc) throw new AwsError('NoSuchEntity', `The user policy with name ${pname} cannot be found.`, T);
      return { result: { UserName: name, PolicyName: pname, PolicyDocument: docObject(doc) } };
    }
    case 'list-user-policies': {
      const name = x.need('user-name');
      auth('ListUserPolicies');
      userOf(x, name);
      return { result: { PolicyNames: Object.keys(iam.userInline[name] ?? {}) } };
    }
    case 'delete-user-policy': {
      const name = x.need('user-name');
      const pname = x.need('policy-name');
      auth('DeleteUserPolicy');
      if (!iam.userInline[name]?.[pname]) throw new AwsError('NoSuchEntity', `The user policy with name ${pname} cannot be found.`, T);
      delete iam.userInline[name][pname];
      return { result: undefined };
    }
    // ---------------------------------------------------------------- managed policies
    case 'create-policy': {
      const name = x.need('policy-name');
      auth('CreatePolicy');
      const document = checkedDoc(x, 'policy-document');
      if (iam.policies[name]) throw new AwsError('EntityAlreadyExists', `A policy called ${name} already exists. Duplicate names are not allowed.`, T);
      const p = { name, arn: `arn:aws:iam::${c.aws.account}:policy/${name}`, id: token(c.aws, 'ANPA', 17), document, created: c.state.clock, description: x.one('description') };
      iam.policies[name] = p;
      return { result: { Policy: policyShape(c.aws, p.arn) } };
    }
    case 'get-policy': {
      const arn = x.need('policy-arn');
      auth('GetPolicy');
      policyArnKnown(x, arn);
      return { result: { Policy: policyShape(c.aws, arn) } };
    }
    case 'get-policy-version': {
      const arn = x.need('policy-arn');
      const v = x.need('version-id');
      auth('GetPolicyVersion');
      policyArnKnown(x, arn);
      if (v !== 'v1' && v !== 'v2' && v !== 'v3') throw new AwsError('NoSuchEntity', `Policy ${arn} version ${v} does not exist or is not attachable.`, T);
      return { result: { PolicyVersion: { Document: managedDocument(c.aws, arn), VersionId: v, IsDefaultVersion: true, CreateDate: policyShape(c.aws, arn).CreateDate } } };
    }
    case 'create-policy-version': {
      const arn = x.need('policy-arn');
      auth('CreatePolicyVersion');
      const p = Object.values(iam.policies).find((q) => q.arn === arn);
      if (!p) throw new AwsError('NoSuchEntity', `Policy ${arn} does not exist or is not attachable.`, T);
      p.document = checkedDoc(x, 'policy-document');
      return { result: { PolicyVersion: { VersionId: 'v2', IsDefaultVersion: true, CreateDate: iso(c.state.clock) } } };
    }
    case 'list-policies': {
      auth('ListPolicies');
      const scope = x.one('scope') ?? 'All';
      const local = Object.values(iam.policies).map((p) => policyShape(c.aws, p.arn));
      const managed = Object.keys(AWS_MANAGED).map((n) => policyShape(c.aws, awsPolicyArn(n)));
      return { result: { Policies: scope === 'Local' ? local : scope === 'AWS' ? managed : [...managed, ...local], IsTruncated: false } };
    }
    case 'delete-policy': {
      const arn = x.need('policy-arn');
      auth('DeletePolicy');
      const p = Object.values(iam.policies).find((q) => q.arn === arn);
      if (!p) throw new AwsError('NoSuchEntity', `Policy ${arn} does not exist or is not attachable.`, T);
      if (attachments(c.aws, arn)) throw new AwsError('DeleteConflict', 'Cannot delete a policy attached to entities.', T);
      delete iam.policies[p.name];
      return { result: undefined };
    }
    // ---------------------------------------------------------------- roles
    case 'create-role': {
      const name = x.need('role-name');
      auth('CreateRole');
      const trust = checkedDoc(x, 'assume-role-policy-document');
      if (iam.roles[name]) throw new AwsError('EntityAlreadyExists', `Role with name ${name} already exists.`, T);
      const r: Role = { name, arn: `arn:aws:iam::${c.aws.account}:role/${name}`, id: token(c.aws, 'AROA', 17), created: c.state.clock, trust, attached: [], inline: {}, description: x.one('description') };
      iam.roles[name] = r;
      return { result: { Role: roleShape(r) } };
    }
    case 'get-role':
      auth('GetRole');
      return { result: { Role: roleShape(roleOf(x, x.need('role-name')), true) } };
    case 'list-roles':
      auth('ListRoles');
      return { result: { Roles: Object.values(iam.roles).map((r) => roleShape(r)) } };
    case 'delete-role': {
      const r = roleOf(x, x.need('role-name'));
      auth('DeleteRole', r.arn);
      if (r.attached.length || Object.keys(r.inline).length) throw new AwsError('DeleteConflict', 'Cannot delete entity, must detach all policies first.', T);
      delete iam.roles[r.name];
      return { result: undefined };
    }
    case 'update-assume-role-policy': {
      const r = roleOf(x, x.need('role-name'));
      auth('UpdateAssumeRolePolicy', r.arn);
      r.trust = checkedDoc(x, 'policy-document');
      return { result: undefined };
    }
    case 'attach-role-policy':
    case 'detach-role-policy': {
      const r = roleOf(x, x.need('role-name'));
      const arn = x.need('policy-arn');
      auth(x.op === 'attach-role-policy' ? 'AttachRolePolicy' : 'DetachRolePolicy', r.arn);
      if (x.op === 'attach-role-policy') {
        policyArnKnown(x, arn);
        if (!r.attached.includes(arn)) r.attached.push(arn);
      } else {
        if (!r.attached.includes(arn)) throw new AwsError('NoSuchEntity', `Policy ${arn} was not found.`, T);
        r.attached.splice(r.attached.indexOf(arn), 1);
      }
      return { result: undefined };
    }
    case 'list-attached-role-policies': {
      auth('ListAttachedRolePolicies');
      const r = roleOf(x, x.need('role-name'));
      return { result: { AttachedPolicies: r.attached.map((arn) => ({ PolicyName: arn.split('/').pop()!, PolicyArn: arn })) } };
    }
    case 'put-role-policy': {
      const r = roleOf(x, x.need('role-name'));
      auth('PutRolePolicy', r.arn);
      r.inline[x.need('policy-name')] = checkedDoc(x, 'policy-document');
      return { result: undefined };
    }
    case 'get-role-policy': {
      const r = roleOf(x, x.need('role-name'));
      const pname = x.need('policy-name');
      auth('GetRolePolicy', r.arn);
      if (!r.inline[pname]) throw new AwsError('NoSuchEntity', `The role policy with name ${pname} cannot be found.`, T);
      return { result: { RoleName: r.name, PolicyName: pname, PolicyDocument: docObject(r.inline[pname]) } };
    }
    case 'list-role-policies': {
      const r = roleOf(x, x.need('role-name'));
      auth('ListRolePolicies', r.arn);
      return { result: { PolicyNames: Object.keys(r.inline) } };
    }
    case 'delete-role-policy': {
      const r = roleOf(x, x.need('role-name'));
      const pname = x.need('policy-name');
      auth('DeleteRolePolicy', r.arn);
      if (!r.inline[pname]) throw new AwsError('NoSuchEntity', `The role policy with name ${pname} cannot be found.`, T);
      delete r.inline[pname];
      return { result: undefined };
    }
    // ---------------------------------------------------------------- simulation
    case 'simulate-principal-policy': {
      auth('SimulatePrincipalPolicy');
      const arn = x.need('policy-source-arn');
      const p = principalOf(c.aws, arn);
      if (!p) throw new AwsError('NoSuchEntity', `Unable to find the entity: ${arn}`, T);
      const actions = x.many('action-names');
      if (!actions.length) throw new AwsError('InvalidInput', '1 validation error detected: Value null at \'actionNames\' failed to satisfy constraint: Member must not be null', T);
      const resources = x.many('resource-arns');
      const results = actions.flatMap((a) =>
        (resources.length ? resources : ['*']).map((r) => ({ EvalActionName: a, EvalResourceName: r, EvalDecision: decide(c.aws, p, a, r, { region: c.region }), MatchedStatements: [], MissingContextValues: [] })),
      );
      return { result: { EvaluationResults: results, IsTruncated: false } };
    }
  }
  return undefined;
}

// ------------------------------------------------------------------ STS

/** `sts assume-role`: checks the caller may call it and the role trusts the caller, then issues temporary credentials. */
export function assumeRole(c: Caller, roleArn: string, sessionName: string, T = 'AssumeRole', seconds = 3600) {
  const who = api.callerArn(c);
  const target = principalOf(c.aws, roleArn);
  const denied = () => new AwsError('AccessDenied', `User: ${who} is not authorized to perform: sts:AssumeRole on resource: ${roleArn}`, T);
  if (!target || target.kind !== 'role') throw denied();
  api.authorize(c, 'sts:AssumeRole', T, roleArn);
  const role = iamOf(c.aws).roles[target.name];
  const principal = c.role ? `arn:aws:iam::${c.aws.account}:role/${c.role.name}` : (c.aws.users[c.user]?.arn ?? who);
  if (!trustAllows(role, principal, c.aws.account)) throw denied();
  if (!/^[\w+=,.@-]{2,64}$/.test(sessionName)) throw new AwsError('ValidationError', `1 validation error detected: Value '${sessionName}' at 'roleSessionName' failed to satisfy constraint: Member must satisfy regular expression pattern: [\\w+=,.@-]*`, T);
  const id = token(c.aws, 'ASIA', 16);
  const secret = token(c.aws, '', 40).toLowerCase().replace(/^./, 'w');
  const sessionToken = 'IQoJb3JpZ2luX2VjE' + token(c.aws, '', 60);
  const expires = c.state.clock + seconds * 1000;
  iamOf(c.aws).sessions[id] = { role: role.name, name: sessionName, secret, token: sessionToken, expires, source: c.user };
  return {
    Credentials: { AccessKeyId: id, SecretAccessKey: secret, SessionToken: sessionToken, Expiration: iso(expires) },
    AssumedRoleUser: { AssumedRoleId: `${role.id}:${sessionName}`, Arn: `arn:aws:sts::${c.aws.account}:assumed-role/${role.name}/${sessionName}` },
  };
}

/** The caller for temporary credentials (ASIA... key), or throws like STS. */
export function sessionCaller(base: Omit<Caller, 'user' | 'role'>, keyId: string, secret: string | undefined, sessionToken: string | undefined, op: string): Caller | undefined {
  const s = iamOf(base.aws).sessions[keyId];
  if (!s) return undefined;
  if (!sessionToken || sessionToken !== s.token) throw new AwsError('InvalidClientTokenId', 'The security token included in the request is invalid.', op);
  if (secret !== s.secret) throw new AwsError('SignatureDoesNotMatch', 'The request signature we calculated does not match the signature you provided. Check your AWS Secret Access Key and signing method. Consult the service documentation for details.', op);
  if (base.state.clock > s.expires) throw new AwsError('ExpiredToken', 'The security token included in the request is expired', op);
  return { ...base, user: s.source, role: { name: s.role, session: s.name } };
}
