/**
 * More AWS provider resources, for landing zones: NAT gateways, IAM roles and policies (with their
 * attachments) and AWS Budgets — on the same mock account the `aws` CLI uses.
 */
import { AwsError, authorize, type Caller } from '../aws/api';
import { iamOf, isAwsManaged, managedDocument, parsePolicy, PolicyError } from '../aws/iam';
import { token } from '../aws/iamcli';
import { iso } from '../aws/shapes';
import { createNatGateway, deleteNatGateway, natsOf, natState } from '../aws/vpc';
import { awsCall, diffTags, ProviderError, TAGS, tagsOf } from './kit';
import type { Attrs, ResourceType } from './kit';

// ------------------------------------------------------------------ NAT gateway

/** How long the provider waits for a new NAT gateway to become available. */
const NAT_CREATE_SECONDS = 95;

const natGateway: ResourceType = {
  label: 'EC2 NAT Gateway',
  schema: {
    allocation_id: { type: 'string', optional: true, forceNew: true },
    subnet_id: { type: 'string', required: true, forceNew: true },
    connectivity_type: { type: 'string', optional: true, computed: true, forceNew: true },
    id: { type: 'string', computed: true },
    network_interface_id: { type: 'string', computed: true },
    private_ip: { type: 'string', computed: true },
    public_ip: { type: 'string', computed: true },
    ...TAGS,
  },
  createSeconds: NAT_CREATE_SECONDS,
  create(p, cfg) {
    const c = p.aws();
    if (!cfg.allocation_id) throw new ProviderError('creating EC2 NAT Gateway: operation error EC2: CreateNatGateway, https response error StatusCode: 400, RequestID: 5e7a9c1b-3d5f-4a7b-9c1d-3e5f7a9b1c3d, api error InvalidParameter: An allocation ID is required for a public NAT gateway.');
    const n = awsCall('creating EC2 NAT Gateway', 'EC2', 'CreateNatGateway', () => createNatGateway(c, cfg.subnet_id as string, cfg.allocation_id as string, tagsOf(p, cfg)));
    // The provider waits until the gateway is available.
    c.state.clock = Math.max(c.state.clock, n.created + NAT_CREATE_SECONDS * 1000);
    return { ...this.read(p, { id: n.id })!, tags: cfg.tags ?? null };
  },
  read(p, prior) {
    const c = p.aws();
    const n = natsOf(c.aws).find((x) => x.id === prior.id);
    if (!n || natState(n, c.state.clock) === 'deleted') return null;
    return { allocation_id: n.allocationId, subnet_id: n.subnetId, connectivity_type: 'public', id: n.id, network_interface_id: `eni-0${n.id.slice(5, 21)}`, private_ip: n.privateIp, public_ip: n.publicIp, tags: diffTags(null, n.tags, p), tags_all: n.tags };
  },
  update(p, prior, cfg) {
    const n = natsOf(p.aws().aws).find((x) => x.id === prior.id)!;
    n.tags = tagsOf(p, cfg);
    return { ...this.read(p, prior)!, tags: cfg.tags ?? null };
  },
  delete(p, prior) {
    awsCall(`deleting EC2 NAT Gateway (${prior.id})`, 'EC2', 'DeleteNatGateway', () => deleteNatGateway(p.aws(), prior.id as string));
  },
};

// ------------------------------------------------------------------ IAM

/** Validate a policy document the way IAM does, reported as the provider would. */
function policyText(what: string, op: string, text: unknown): string {
  return awsCall(what, 'IAM', op, () => {
    try {
      parsePolicy(String(text));
    } catch (e) {
      throw new AwsError('MalformedPolicyDocument', e instanceof PolicyError ? e.message : 'Syntax errors in policy.', op);
    }
    return String(text);
  });
}

/** Compare policy JSON by meaning, not formatting (jsonencode vs a heredoc). */
const sameJson = (a: unknown, b: unknown) => {
  try {
    return JSON.stringify(JSON.parse(String(a))) === JSON.stringify(JSON.parse(String(b)));
  } catch {
    return a === b;
  }
};

const roleArn = (c: Caller, name: string) => `arn:aws:iam::${c.aws.account}:role/${name}`;

const iamRole: ResourceType = {
  label: 'IAM Role',
  schema: {
    name: { type: 'string', required: true, forceNew: true },
    assume_role_policy: { type: 'string', required: true },
    description: { type: 'string', optional: true },
    max_session_duration: { type: 'number', optional: true, default: 3600 },
    path: { type: 'string', optional: true, default: '/', forceNew: true },
    arn: { type: 'string', computed: true },
    id: { type: 'string', computed: true },
    unique_id: { type: 'string', computed: true },
    create_date: { type: 'string', computed: true },
    ...TAGS,
  },
  create(p, cfg) {
    const c = p.aws();
    const name = String(cfg.name);
    const what = `creating IAM Role (${name})`;
    awsCall(what, 'IAM', 'CreateRole', () => authorize(c, 'iam:CreateRole', 'CreateRole', roleArn(c, name)));
    const trust = policyText(what, 'CreateRole', cfg.assume_role_policy);
    const iam = iamOf(c.aws);
    if (iam.roles[name]) awsCall(what, 'IAM', 'CreateRole', () => { throw new AwsError('EntityAlreadyExists', `Role with name ${name} already exists.`, 'CreateRole'); });
    iam.roles[name] = { name, arn: roleArn(c, name), id: token(c.aws, 'AROA', 17), created: c.state.clock, trust, attached: [], inline: {}, description: (cfg.description as string) ?? undefined, maxSession: Number(cfg.max_session_duration ?? 3600), tags: tagsOf(p, cfg) };
    return { ...this.read(p, { name, assume_role_policy: cfg.assume_role_policy })!, tags: cfg.tags ?? null };
  },
  read(p, prior) {
    const c = p.aws();
    const r = iamOf(c.aws).roles[String(prior.name ?? prior.id)];
    if (!r) return null;
    return {
      name: r.name,
      // Keep the configured formatting when the meaning is unchanged (no perpetual diff).
      assume_role_policy: sameJson(prior.assume_role_policy, r.trust) ? prior.assume_role_policy : r.trust,
      description: r.description ?? null,
      max_session_duration: r.maxSession ?? 3600,
      path: '/',
      arn: r.arn,
      id: r.name,
      unique_id: r.id,
      create_date: iso(r.created),
      tags: diffTags(null, r.tags ?? {}, p),
      tags_all: r.tags ?? {},
    };
  },
  update(p, prior, cfg) {
    const c = p.aws();
    const r = iamOf(c.aws).roles[String(prior.name)];
    r.trust = policyText(`updating IAM Role (${r.name}) assume role policy`, 'UpdateAssumeRolePolicy', cfg.assume_role_policy);
    r.description = (cfg.description as string) ?? undefined;
    r.maxSession = Number(cfg.max_session_duration ?? 3600);
    r.tags = tagsOf(p, cfg);
    return { ...this.read(p, { name: r.name, assume_role_policy: cfg.assume_role_policy })!, tags: cfg.tags ?? null };
  },
  delete(p, prior) {
    const c = p.aws();
    const name = String(prior.name);
    const r = iamOf(c.aws).roles[name];
    if (!r) return;
    if (r.attached.length) throw new ProviderError(`deleting IAM Role (${name}): DeleteConflict: Cannot delete entity, must detach all policies first.`);
    delete iamOf(c.aws).roles[name];
  },
};

const iamPolicy: ResourceType = {
  label: 'IAM Policy',
  schema: {
    name: { type: 'string', required: true, forceNew: true },
    policy: { type: 'string', required: true },
    description: { type: 'string', optional: true, forceNew: true },
    path: { type: 'string', optional: true, default: '/', forceNew: true },
    arn: { type: 'string', computed: true },
    id: { type: 'string', computed: true },
    policy_id: { type: 'string', computed: true },
    ...TAGS,
  },
  create(p, cfg) {
    const c = p.aws();
    const name = String(cfg.name);
    const what = `creating IAM Policy (${name})`;
    awsCall(what, 'IAM', 'CreatePolicy', () => authorize(c, 'iam:CreatePolicy', 'CreatePolicy'));
    const document = policyText(what, 'CreatePolicy', cfg.policy);
    const iam = iamOf(c.aws);
    if (iam.policies[name]) awsCall(what, 'IAM', 'CreatePolicy', () => { throw new AwsError('EntityAlreadyExists', `A policy called ${name} already exists. Duplicate names are not allowed.`, 'CreatePolicy'); });
    iam.policies[name] = { name, arn: `arn:aws:iam::${c.aws.account}:policy/${name}`, id: token(c.aws, 'ANPA', 17), document, created: c.state.clock, description: (cfg.description as string) ?? undefined, tags: tagsOf(p, cfg) };
    return { ...this.read(p, { name, policy: cfg.policy })!, tags: cfg.tags ?? null };
  },
  read(p, prior) {
    const pol = iamOf(p.aws().aws).policies[String(prior.name)];
    if (!pol) return null;
    return { name: pol.name, policy: sameJson(prior.policy, pol.document) ? prior.policy : pol.document, description: pol.description ?? null, path: '/', arn: pol.arn, id: pol.arn, policy_id: pol.id, tags: diffTags(null, pol.tags ?? {}, p), tags_all: pol.tags ?? {} };
  },
  update(p, prior, cfg) {
    const c = p.aws();
    const pol = iamOf(c.aws).policies[String(prior.name)];
    pol.document = policyText(`updating IAM Policy (${pol.arn})`, 'CreatePolicyVersion', cfg.policy);
    pol.tags = tagsOf(p, cfg);
    return { ...this.read(p, { name: pol.name, policy: cfg.policy })!, tags: cfg.tags ?? null };
  },
  delete(p, prior) {
    const c = p.aws();
    const iam = iamOf(c.aws);
    const arn = String(prior.arn);
    const used = Object.values(iam.roles).some((r) => r.attached.includes(arn)) || Object.values(iam.userAttached).some((l) => l.includes(arn));
    if (used) throw new ProviderError(`deleting IAM Policy (${arn}): operation error IAM: DeletePolicy, https response error StatusCode: 409, RequestID: 3c5e7a9b-1d3f-4b5c-8e7a-9b1c3d5e7f9a, DeleteConflict: Cannot delete a policy attached to entities.`);
    delete iam.policies[String(prior.name)];
  },
};

const rolePolicyAttachment: ResourceType = {
  label: 'IAM Role Policy Attachment',
  schema: { role: { type: 'string', required: true, forceNew: true }, policy_arn: { type: 'string', required: true, forceNew: true }, id: { type: 'string', computed: true } },
  create(p, cfg) {
    const c = p.aws();
    const role = String(cfg.role);
    const arn = String(cfg.policy_arn);
    const what = `attaching IAM Policy (${arn}) to IAM Role (${role})`;
    const r = iamOf(c.aws).roles[role];
    awsCall(what, 'IAM', 'AttachRolePolicy', () => {
      if (!r) throw new AwsError('NoSuchEntity', `The role with name ${role} cannot be found.`, 'AttachRolePolicy');
      authorize(c, 'iam:AttachRolePolicy', 'AttachRolePolicy', r.arn);
      if (!isAwsManaged(arn) && !managedDocument(c.aws, arn)) throw new AwsError('NoSuchEntity', `Policy ${arn} does not exist or is not attachable.`, 'AttachRolePolicy');
    });
    if (!r.attached.includes(arn)) r.attached.push(arn);
    return { role, policy_arn: arn, id: `${role}-${String(p.seed >>> 0).padStart(10, '0').slice(0, 10)}${String(c.state.clock).slice(-8)}` };
  },
  read(p, prior) {
    const r = iamOf(p.aws().aws).roles[String(prior.role)];
    return r?.attached.includes(String(prior.policy_arn)) ? { ...prior } : null;
  },
  delete(p, prior) {
    const r = iamOf(p.aws().aws).roles[String(prior.role)];
    if (r) r.attached = r.attached.filter((a) => a !== prior.policy_arn);
  },
};

// ------------------------------------------------------------------ Budgets

const TIME_UNITS = ['DAILY', 'MONTHLY', 'QUARTERLY', 'ANNUALLY'];

const budget: ResourceType = {
  label: 'Budget',
  schema: {
    name: { type: 'string', required: true, forceNew: true },
    budget_type: { type: 'string', required: true },
    limit_amount: { type: 'string', required: true },
    limit_unit: { type: 'string', required: true },
    time_unit: { type: 'string', required: true },
    notification: {
      type: 'set',
      optional: true,
      block: {
        comparison_operator: { type: 'string', required: true },
        threshold: { type: 'number', required: true },
        threshold_type: { type: 'string', required: true },
        notification_type: { type: 'string', required: true },
        subscriber_email_addresses: { type: 'set', optional: true },
      },
    },
    id: { type: 'string', computed: true },
    arn: { type: 'string', computed: true },
    account_id: { type: 'string', computed: true },
  },
  create(p, cfg) {
    const c = p.aws();
    const name = String(cfg.name);
    const what = `creating Budget (${name})`;
    awsCall(what, 'Budgets', 'CreateBudget', () => {
      authorize(c, 'budgets:ModifyBudget', 'CreateBudget');
      if (cfg.budget_type !== 'COST') throw new AwsError('InvalidParameterException', `opsipelago: budget type ${String(cfg.budget_type)} is not simulated (COST)`, 'CreateBudget');
      if (!TIME_UNITS.includes(String(cfg.time_unit))) throw new AwsError('InvalidParameterException', `1 validation error detected: Value '${String(cfg.time_unit)}' at 'budget.timeUnit' failed to satisfy constraint: Member must satisfy enum value set: [DAILY, MONTHLY, QUARTERLY, ANNUALLY]`, 'CreateBudget');
      if ((c.aws.budgets ?? []).some((x) => x.name === name)) throw new AwsError('DuplicateRecordException', `Error creating budget: the budget ${name} already exists`, 'CreateBudget');
    });
    (c.aws.budgets ??= []).push({ name, created: c.state.clock, ...fields(cfg) });
    return this.read(p, { name, limit_amount: cfg.limit_amount })!;
  },
  read(p, prior) {
    const c = p.aws();
    const bud = (c.aws.budgets ?? []).find((x) => x.name === prior.name);
    if (!bud) return null;
    const amount = Number(prior.limit_amount) === bud.limit ? prior.limit_amount : bud.limit.toFixed(1);
    return {
      name: bud.name,
      budget_type: 'COST',
      limit_amount: amount,
      limit_unit: bud.unit,
      time_unit: bud.timeUnit,
      notification: bud.notifications.map((n) => ({ comparison_operator: 'GREATER_THAN', threshold: n.threshold, threshold_type: 'PERCENTAGE', notification_type: n.type, subscriber_email_addresses: n.email ? [n.email] : [] })),
      id: `${c.aws.account}:${bud.name}`,
      arn: `arn:aws:budgets::${c.aws.account}:budget/${bud.name}`,
      account_id: c.aws.account,
    };
  },
  update(p, prior, cfg) {
    const bud = (p.aws().aws.budgets ?? []).find((x) => x.name === prior.name)!;
    Object.assign(bud, fields(cfg));
    return this.read(p, { name: bud.name, limit_amount: cfg.limit_amount })!;
  },
  delete(p, prior) {
    const c = p.aws();
    c.aws.budgets = (c.aws.budgets ?? []).filter((x) => x.name !== prior.name);
  },
};

function fields(cfg: Attrs) {
  const notes = (cfg.notification as Attrs[] | undefined) ?? [];
  return {
    limit: Number(cfg.limit_amount),
    unit: String(cfg.limit_unit),
    timeUnit: String(cfg.time_unit) as 'MONTHLY',
    notifications: notes.map((n) => ({ threshold: Number(n.threshold), type: String(n.notification_type), email: ((n.subscriber_email_addresses as string[] | undefined) ?? [])[0] })),
  };
}

export const AWS_EXTRA: Record<string, ResourceType> = {
  aws_nat_gateway: natGateway,
  aws_iam_role: iamRole,
  aws_iam_policy: iamPolicy,
  aws_iam_role_policy_attachment: rolePolicyAttachment,
  aws_budgets_budget: budget,
};
