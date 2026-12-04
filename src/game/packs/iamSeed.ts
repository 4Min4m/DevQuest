/** IAM in a mission's starting state: customer managed policies, user attachments and roles. */
import { AWS_MANAGED, iamOf } from '../../sim/aws/iam';
import type { SimState } from '../../sim/state';
import type { InitialStateSpec } from '../types';

export function seedIam(state: SimState, spec: NonNullable<InitialStateSpec['aws']>): void {
  const aws = state.aws;
  if (!aws || (!spec.policies && !spec.userPolicies && !spec.userInline && !spec.roles)) return;
  const iam = iamOf(aws);
  const created = state.clock - 30 * 86400_000;
  const arnOf = (name: string) => {
    if (name.startsWith('arn:')) return name;
    if (name in AWS_MANAGED) return `arn:aws:iam::aws:policy/${name}`;
    if (!spec.policies?.[name]) throw new Error(`initialState.aws: unknown policy '${name}' (define it under policies)`);
    return `arn:aws:iam::${aws.account}:policy/${name}`;
  };
  let n = 0;
  const id = (prefix: string) => `${prefix}${String(++n).padStart(4, '0')}EXAMPLE7Q2MKD`.slice(0, prefix.length + 17);
  for (const [name, doc] of Object.entries(spec.policies ?? {})) {
    iam.policies[name] = { name, arn: `arn:aws:iam::${aws.account}:policy/${name}`, id: id('ANPA'), document: JSON.stringify(doc), created };
  }
  for (const [user, names] of Object.entries(spec.userPolicies ?? {})) iam.userAttached[user] = names.map(arnOf);
  for (const [user, docs] of Object.entries(spec.userInline ?? {})) iam.userInline[user] = Object.fromEntries(Object.entries(docs).map(([k, d]) => [k, JSON.stringify(d)]));
  for (const r of spec.roles ?? []) {
    const principals = (r.trust ?? []).map((u) => (u === '*' ? `arn:aws:iam::${aws.account}:root` : `arn:aws:iam::${aws.account}:user/${u}`));
    const trust = { Version: '2012-10-17', Statement: principals.length ? [{ Effect: 'Allow', Principal: { AWS: principals.length === 1 ? principals[0] : principals }, Action: 'sts:AssumeRole' }] : [] };
    iam.roles[r.name] = {
      name: r.name,
      arn: `arn:aws:iam::${aws.account}:role/${r.name}`,
      id: id('AROA'),
      created,
      trust: JSON.stringify(trust),
      attached: (r.policies ?? []).map(arnOf),
      inline: Object.fromEntries(Object.entries(r.inline ?? {}).map(([k, d]) => [k, JSON.stringify(d)])),
      description: r.description,
    };
  }
}
