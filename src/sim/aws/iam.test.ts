import { describe, expect, it } from 'vitest';
import { makeShell } from '../testing';
import { createAwsState, DEFAULT_KEY } from './api';
import { evaluate, parsePolicy, PolicyDocument, trustAllows, wildcard } from './iam';

function cloud() {
  const t = makeShell();
  t.state.aws = createAwsState({ users: { student: ['*'], dev: [] } });
  t.setup(`aws configure set aws_access_key_id ${DEFAULT_KEY.id}`, `aws configure set aws_secret_access_key ${DEFAULT_KEY.secret}`, 'aws configure set region us-east-1');
  return t;
}

const json = (s: string) => JSON.parse(s);
const write = (t: ReturnType<typeof cloud>, path: string, obj: unknown) => t.vfs().writeFile(path, JSON.stringify(obj));
const TRUST = { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { AWS: 'arn:aws:iam::123456789012:user/student' }, Action: 'sts:AssumeRole' }] };
const READ_LOGS = { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['s3:GetObject', 's3:ListBucket'], Resource: ['arn:aws:s3:::app-logs', 'arn:aws:s3:::app-logs/*'] }] };

describe('IAM policy evaluation', () => {
  const allowS3: PolicyDocument = { Statement: [{ Effect: 'Allow', Action: 's3:*', Resource: '*' }] };
  const denyDelete: PolicyDocument = { Statement: [{ Effect: 'Deny', Action: 's3:Delete*', Resource: 'arn:aws:s3:::prod-*' }] };

  it('explicit deny wins, then allow, otherwise implicit deny', () => {
    expect(evaluate([allowS3], 's3:GetObject', 'arn:aws:s3:::x/y')).toBe('allowed');
    expect(evaluate([allowS3, denyDelete], 's3:DeleteObject', 'arn:aws:s3:::prod-db/k')).toBe('explicitDeny');
    expect(evaluate([allowS3, denyDelete], 's3:DeleteObject', 'arn:aws:s3:::dev/k')).toBe('allowed');
    expect(evaluate([allowS3], 'ec2:RunInstances')).toBe('implicitDeny');
    expect(evaluate([], 's3:GetObject')).toBe('implicitDeny');
  });

  it('matches actions case-insensitively, resources exactly, and supports NotAction and conditions', () => {
    expect(wildcard('s3:get*', 's3:GetObject', true)).toBe(true);
    expect(wildcard('arn:aws:s3:::logs/*', 'arn:aws:s3:::Logs/a')).toBe(false);
    const power: PolicyDocument = { Statement: [{ Effect: 'Allow', NotAction: 'iam:*', Resource: '*' }] };
    expect(evaluate([power], 'ec2:RunInstances')).toBe('allowed');
    expect(evaluate([power], 'iam:CreateUser')).toBe('implicitDeny');
    const euOnly: PolicyDocument = { Statement: [{ Effect: 'Allow', Action: 'ec2:*', Resource: '*', Condition: { StringEquals: { 'aws:RequestedRegion': ['eu-west-1'] } } }] };
    expect(evaluate([euOnly], 'ec2:RunInstances', '*', { region: 'eu-west-1' })).toBe('allowed');
    expect(evaluate([euOnly], 'ec2:RunInstances', '*', { region: 'us-east-1' })).toBe('implicitDeny');
  });

  it('validates documents and trust policies', () => {
    expect(() => parsePolicy('{')).toThrow('This policy contains invalid Json');
    expect(() => parsePolicy('{"Statement":[{"Effect":"Maybe","Action":"*"}]}')).toThrow('valid Effect');
    const role = { name: 'r', arn: 'arn:aws:iam::123456789012:role/r', id: 'AROA', created: 0, trust: JSON.stringify(TRUST), attached: [], inline: {} };
    expect(trustAllows(role, 'arn:aws:iam::123456789012:user/student', '123456789012')).toBe(true);
    expect(trustAllows(role, 'arn:aws:iam::123456789012:user/dev', '123456789012')).toBe(false);
  });
});

describe('aws iam: policies and roles', () => {
  it('creates a managed policy, attaches it to a user and enforces it', () => {
    const t = cloud();
    write(t, '/home/student/read-logs.json', READ_LOGS);
    t.setup('aws s3 mb s3://app-logs', 'aws s3 mb s3://billing', 'echo hi > a.txt', 'aws s3 cp a.txt s3://app-logs/a.txt', 'aws s3 cp a.txt s3://billing/a.txt');
    const created = json(t.run('aws iam create-policy --policy-name ReadLogs --policy-document file://read-logs.json').out);
    expect(created.Policy.Arn).toBe('arn:aws:iam::123456789012:policy/ReadLogs');
    expect(t.run('aws iam create-policy --policy-name ReadLogs --policy-document file://read-logs.json').err).toContain('(EntityAlreadyExists)');
    expect(t.run('aws iam attach-user-policy --user-name dev --policy-arn arn:aws:iam::123456789012:policy/ReadLogs').code).toBe(0);
    const keys = json(t.run('aws iam create-access-key --user-name dev').out).AccessKey;
    const as = `AWS_ACCESS_KEY_ID=${keys.AccessKeyId} AWS_SECRET_ACCESS_KEY=${keys.SecretAccessKey}`;
    expect(t.run(`${as} aws s3 ls s3://app-logs`).out).toContain('a.txt');
    const denied = t.run(`${as} aws s3 ls s3://billing`);
    expect(denied.code).toBe(254);
    expect(denied.err).toContain('An error occurred (AccessDenied) when calling the ListObjectsV2 operation: User: arn:aws:iam::123456789012:user/dev is not authorized to perform: s3:ListBucket on resource: arn:aws:s3:::billing because no identity-based policy allows the s3:ListBucket action');
    expect(json(t.run('aws iam list-attached-user-policies --user-name dev').out).AttachedPolicies).toEqual([{ PolicyName: 'ReadLogs', PolicyArn: 'arn:aws:iam::123456789012:policy/ReadLogs' }]);
    expect(t.run('aws iam delete-policy --policy-arn arn:aws:iam::123456789012:policy/ReadLogs').err).toContain('(DeleteConflict) when calling the DeletePolicy operation: Cannot delete a policy attached to entities.');
  });

  it('reports explicit denies and malformed documents like IAM', () => {
    const t = cloud();
    write(t, '/home/student/deny.json', { Version: '2012-10-17', Statement: [{ Effect: 'Deny', Action: 'ec2:TerminateInstances', Resource: '*' }] });
    t.setup('aws iam put-user-policy --user-name student --policy-name NoTerminate --policy-document file://deny.json');
    const r = t.run('aws ec2 terminate-instances --instance-ids i-0123456789abcdef0');
    expect(r.err).toContain('(UnauthorizedOperation)');
    expect(r.err).toContain('with an explicit deny in an identity-based policy');
    t.vfs().writeFile('/home/student/bad.json', '{"Statement": [');
    expect(t.run('aws iam create-policy --policy-name Bad --policy-document file://bad.json').err).toContain('(MalformedPolicyDocument) when calling the CreatePolicy operation: This policy contains invalid Json');
    expect(json(t.run('aws iam list-user-policies --user-name student').out).PolicyNames).toEqual(['NoTerminate']);
  });

  it('roles: create, attach, assume with sts, act as the role, and get denied without trust', () => {
    const t = cloud();
    write(t, '/home/student/trust.json', TRUST);
    t.setup('aws s3 mb s3://app-logs');
    const role = json(t.run('aws iam create-role --role-name log-reader --assume-role-policy-document file://trust.json').out).Role;
    expect(role.Arn).toBe('arn:aws:iam::123456789012:role/log-reader');
    expect(role.AssumeRolePolicyDocument.Statement[0].Action).toBe('sts:AssumeRole');
    t.setup('aws iam attach-role-policy --role-name log-reader --policy-arn arn:aws:iam::aws:policy/AmazonS3ReadOnlyAccess');
    expect(t.run('aws iam attach-role-policy --role-name log-reader --policy-arn arn:aws:iam::aws:policy/Nope').err).toContain('(NoSuchEntity)');
    const out = json(t.run('aws sts assume-role --role-arn arn:aws:iam::123456789012:role/log-reader --role-session-name audit').out);
    expect(out.Credentials.AccessKeyId).toMatch(/^ASIA[A-Z0-9]{16}$/);
    expect(out.AssumedRoleUser.Arn).toBe('arn:aws:sts::123456789012:assumed-role/log-reader/audit');
    const c = out.Credentials;
    const as = `AWS_ACCESS_KEY_ID=${c.AccessKeyId} AWS_SECRET_ACCESS_KEY=${c.SecretAccessKey} AWS_SESSION_TOKEN=${c.SessionToken}`;
    expect(json(t.run(`${as} aws sts get-caller-identity`).out).Arn).toBe('arn:aws:sts::123456789012:assumed-role/log-reader/audit');
    expect(t.run(`${as} aws s3 ls`).code).toBe(0);
    expect(t.run(`${as} aws s3 mb s3://new-bucket-x`).err).toContain('User: arn:aws:sts::123456789012:assumed-role/log-reader/audit is not authorized to perform: s3:CreateBucket');
    // Without the session token, or after it expires, the credentials are rejected.
    expect(t.run(`AWS_ACCESS_KEY_ID=${c.AccessKeyId} AWS_SECRET_ACCESS_KEY=${c.SecretAccessKey} aws sts get-caller-identity`).err).toContain('(InvalidClientTokenId)');
    t.state.clock += 2 * 3600 * 1000;
    expect(t.run(`${as} aws s3 ls`).err).toContain('(ExpiredToken)');
    // dev isn't trusted.
    const keys = json(t.run('aws iam create-access-key --user-name dev').out).AccessKey;
    t.setup('aws iam put-user-policy --user-name dev --policy-name assume --policy-document \'{"Statement":[{"Effect":"Allow","Action":"sts:AssumeRole","Resource":"*"}]}\'');
    const r = t.run(`AWS_ACCESS_KEY_ID=${keys.AccessKeyId} AWS_SECRET_ACCESS_KEY=${keys.SecretAccessKey} aws sts assume-role --role-arn arn:aws:iam::123456789012:role/log-reader --role-session-name x`);
    expect(r.err).toContain('An error occurred (AccessDenied) when calling the AssumeRole operation: User: arn:aws:iam::123456789012:user/dev is not authorized to perform: sts:AssumeRole on resource: arn:aws:iam::123456789012:role/log-reader');
  });

  it('role profiles in ~/.aws/config assume the role automatically', () => {
    const t = cloud();
    write(t, '/home/student/trust.json', TRUST);
    t.setup('aws iam create-role --role-name ops --assume-role-policy-document file://trust.json', 'aws iam attach-role-policy --role-name ops --policy-arn arn:aws:iam::aws:policy/AmazonEC2ReadOnlyAccess');
    t.vfs().writeFile('/home/student/.aws/config', '[default]\nregion = us-east-1\n\n[profile ops]\nrole_arn = arn:aws:iam::123456789012:role/ops\nsource_profile = default\nrole_session_name = me\n');
    expect(json(t.run('aws sts get-caller-identity --profile ops').out).Arn).toBe('arn:aws:sts::123456789012:assumed-role/ops/me');
    expect(t.run('aws ec2 describe-vpcs --profile ops').code).toBe(0);
    expect(t.run('aws s3 ls --profile ops').err).toContain('is not authorized to perform: s3:ListAllMyBuckets');
  });

  it('simulate-principal-policy reports the decision per action and resource', () => {
    const t = cloud();
    write(t, '/home/student/read-logs.json', READ_LOGS);
    t.setup('aws iam put-user-policy --user-name dev --policy-name read-logs --policy-document file://read-logs.json');
    const res = json(t.run('aws iam simulate-principal-policy --policy-source-arn arn:aws:iam::123456789012:user/dev --action-names s3:GetObject s3:DeleteObject --resource-arns arn:aws:s3:::app-logs/x').out).EvaluationResults;
    expect(res.map((r: { EvalActionName: string; EvalDecision: string }) => [r.EvalActionName, r.EvalDecision])).toEqual([
      ['s3:GetObject', 'allowed'],
      ['s3:DeleteObject', 'implicitDeny'],
    ]);
    expect(t.run('aws iam simulate-principal-policy --policy-source-arn arn:aws:iam::123456789012:user/ghost --action-names s3:GetObject').err).toContain('(NoSuchEntity)');
    expect(t.run('aws iam get-role --role-name ghost').err).toContain('An error occurred (NoSuchEntity) when calling the GetRole operation: The role with name ghost cannot be found.');
  });
});
