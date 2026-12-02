import { describe, expect, it } from 'vitest';
import { MissionSession } from './session';
import type { Mission } from './types';
import { validate } from './validators';

const mission = (checks: Mission['validator']['checks'], solution: string[]): Mission => ({
  id: 'iam-test',
  title: 'IAM test',
  type: 'guided',
  prompt: 'p',
  hints: [],
  xp: 10,
  par: 10,
  solution,
  validator: { checks },
  initialState: {
    aws: {
      users: { student: ['*'], ci: [] },
      policies: { DeployApp: { Version: '2012-10-17', Statement: [{ Effect: 'Allow', Action: ['s3:PutObject'], Resource: 'arn:aws:s3:::app-releases/*' }] } },
      userPolicies: { ci: ['DeployApp'] },
      roles: [{ name: 'auditor', trust: ['student'], policies: ['ReadOnlyAccess'] }, { name: 'admin', trust: ['*'], policies: ['AdministratorAccess'] }],
    },
  },
});

describe('IAM in missions', () => {
  it('seeds policies, attachments and roles, and awsCan evaluates them', () => {
    const m = mission(
      [
        { type: 'awsCan', principal: 'user/ci', action: 's3:PutObject', resource: 'arn:aws:s3:::app-releases/v1.zip', allowed: true },
        { type: 'awsCan', principal: 'user/ci', action: 's3:DeleteBucket', resource: 'arn:aws:s3:::app-releases', allowed: false },
        { type: 'awsCan', principal: 'role/auditor', action: 'ec2:DescribeInstances', allowed: true },
        { type: 'awsCan', principal: 'role/auditor', action: 'ec2:TerminateInstances', allowed: false },
      ],
      [],
    );
    const s = new MissionSession(m);
    expect(validate(m.validator, s.context()).results.every((r) => r.passed)).toBe(true);
    expect(s.run('aws iam list-roles --query "Roles[].RoleName" --output text').result.output.map((o) => o.text).join('')).toBe('auditor\tadmin\n');
    const assumed = JSON.parse(s.run('aws sts assume-role --role-arn arn:aws:iam::123456789012:role/auditor --role-session-name me').result.output.map((o) => o.text).join(''));
    expect(assumed.AssumedRoleUser.Arn).toContain('assumed-role/auditor/me');
  });

  it('awsCan reacts to changes made in the terminal', () => {
    const m = mission([{ type: 'awsCan', principal: 'role/admin', action: 'iam:CreateUser', allowed: false }], []);
    const s = new MissionSession(m);
    expect(validate(m.validator, s.context()).results[0].passed).toBe(false);
    s.run('aws iam detach-role-policy --role-name admin --policy-arn arn:aws:iam::aws:policy/AdministratorAccess');
    s.run('aws iam attach-role-policy --role-name admin --policy-arn arn:aws:iam::aws:policy/PowerUserAccess');
    expect(validate(m.validator, s.context()).results[0].passed).toBe(true);
  });
});
