/**
 * EC2 launch templates and Amazon EC2 Auto Scaling. A group keeps its desired number of instances from a
 * launch template, spread over its subnets' Availability Zones, registered in its target groups. A
 * controller (`reconcileAsgs`, run after every command that moves the clock) replaces instances that are
 * stopped, terminated or — with ELB health checks, after the grace period — unhealthy in a target group;
 * applies target-tracking policies on the simulated CPU demand (`aws.demand`); and rolls instance
 * refreshes. Every change is recorded as a scaling activity with AWS's wording.
 */
import { awsStepsActive, runAwsSteps } from './steps';
import type { SimState } from '../state';
import { AwsError, authorize, type Caller, newId, runInstances, setInstanceState, settle, subnetOf } from './api';
import { deregisterTargets, elbOf, registerTargets, targetHealth } from './elb';
import { iso } from './shapes';
import type { AwsState, Instance, Tags } from './types';

// ------------------------------------------------------------------ launch templates

export interface LtData {
  ImageId?: string;
  InstanceType?: string;
  KeyName?: string;
  SecurityGroupIds?: string[];
  /** Base64, as the API takes it. */
  UserData?: string;
  TagSpecifications?: { ResourceType?: string; Tags?: { Key: string; Value: string }[] }[];
  NetworkInterfaces?: { DeviceIndex?: number; AssociatePublicIpAddress?: boolean; Groups?: string[] }[];
}

export interface LtVersion {
  number: number;
  description?: string;
  data: LtData;
  created: number;
}

export interface LaunchTemplate {
  id: string;
  name: string;
  created: number;
  createdBy: string;
  defaultVersion: number;
  versions: LtVersion[];
  tags: Tags;
  region: string;
}

const KNOWN_LT_KEYS = new Set(['ImageId', 'InstanceType', 'KeyName', 'SecurityGroupIds', 'UserData', 'TagSpecifications', 'NetworkInterfaces']);

export const templatesOf = (aws: AwsState): LaunchTemplate[] => (aws.launchTemplates ??= []);

function checkData(data: LtData, op: string): void {
  for (const k of Object.keys(data)) {
    if (!KNOWN_LT_KEYS.has(k)) throw new AwsError('InvalidParameterValue', `opsipelago: launch template field '${k}' is not simulated (${[...KNOWN_LT_KEYS].join(', ')})`, op);
  }
  if (data.UserData !== undefined) {
    const ok = /^[A-Za-z0-9+/]*={0,2}$/.test(data.UserData) && data.UserData.length % 4 === 0;
    if (!ok) throw new AwsError('InvalidUserData.Malformed', 'Invalid BASE64 encoding of user data.', op);
  }
}

export function ltOf(c: Caller, ref: { id?: string; name?: string }, op: string): LaunchTemplate {
  const lt = templatesOf(c.aws).find((t) => t.region === c.region && (ref.id ? t.id === ref.id : t.name === ref.name));
  if (!lt) {
    if (ref.id) throw new AwsError('InvalidLaunchTemplateId.NotFound', `The specified launch template, with template ID ${ref.id}, does not exist.`, op);
    throw new AwsError('InvalidLaunchTemplateName.NotFoundException', `The specified launch template, with template name ${ref.name}, does not exist.`, op);
  }
  return lt;
}

export function createLaunchTemplate(c: Caller, name: string, data: LtData, description?: string, tags: Tags = {}): LaunchTemplate {
  const op = 'CreateLaunchTemplate';
  authorize(c, 'ec2:CreateLaunchTemplate', op);
  if (!/^[a-zA-Z0-9().\-/_]{3,128}$/.test(name)) throw new AwsError('InvalidLaunchTemplateName.MalformedException', 'A launch template name must be between 3 and 128 characters, and may contain letters, numbers, and the following characters: - ( ) . / _.', op);
  if (templatesOf(c.aws).some((t) => t.name === name && t.region === c.region)) throw new AwsError('InvalidLaunchTemplateName.AlreadyExistsException', `Launch template name already in use.`, op);
  checkData(data, op);
  const lt: LaunchTemplate = { id: newId(c.aws, 'lt'), name, created: c.state.clock, createdBy: `arn:aws:iam::${c.aws.account}:user/${c.user}`, defaultVersion: 1, versions: [{ number: 1, description, data: structuredClone(data), created: c.state.clock }], tags, region: c.region };
  templatesOf(c.aws).push(lt);
  return lt;
}

export function createLaunchTemplateVersion(c: Caller, ref: { id?: string; name?: string }, data: LtData, sourceVersion?: string, description?: string): { lt: LaunchTemplate; v: LtVersion } {
  const op = 'CreateLaunchTemplateVersion';
  authorize(c, 'ec2:CreateLaunchTemplateVersion', op);
  const lt = ltOf(c, ref, op);
  checkData(data, op);
  const base = sourceVersion ? versionOf(lt, sourceVersion, op).data : {};
  const v: LtVersion = { number: Math.max(...lt.versions.map((x) => x.number)) + 1, description, data: { ...structuredClone(base), ...structuredClone(data) }, created: c.state.clock };
  lt.versions.push(v);
  return { lt, v };
}

/** `$Latest`, `$Default` or a number. */
export function versionOf(lt: LaunchTemplate, version: string | number | undefined, op: string): LtVersion {
  const latest = Math.max(...lt.versions.map((x) => x.number));
  const n = version === undefined || version === '$Default' ? lt.defaultVersion : version === '$Latest' ? latest : Number(version);
  const v = lt.versions.find((x) => x.number === n);
  if (!v) throw new AwsError('InvalidLaunchTemplateId.VersionNotFound', `Could not find launch template version ${String(version)} for template ${lt.id}.`, op);
  return v;
}

export function modifyLaunchTemplate(c: Caller, ref: { id?: string; name?: string }, defaultVersion: string): LaunchTemplate {
  const op = 'ModifyLaunchTemplate';
  authorize(c, 'ec2:ModifyLaunchTemplate', op);
  const lt = ltOf(c, ref, op);
  lt.defaultVersion = versionOf(lt, defaultVersion, op).number;
  return lt;
}

export function deleteLaunchTemplate(c: Caller, ref: { id?: string; name?: string }): LaunchTemplate {
  const op = 'DeleteLaunchTemplate';
  authorize(c, 'ec2:DeleteLaunchTemplate', op);
  const lt = ltOf(c, ref, op);
  c.aws.launchTemplates = templatesOf(c.aws).filter((t) => t !== lt);
  return lt;
}

export function ltShape(lt: LaunchTemplate) {
  return { LaunchTemplateId: lt.id, LaunchTemplateName: lt.name, CreateTime: iso(lt.created).replace('+00:00', '.000Z'), CreatedBy: lt.createdBy, DefaultVersionNumber: lt.defaultVersion, LatestVersionNumber: Math.max(...lt.versions.map((v) => v.number)), ...(Object.keys(lt.tags).length ? { Tags: Object.entries(lt.tags).map(([Key, Value]) => ({ Key, Value })) } : {}) };
}

export function ltVersionShape(lt: LaunchTemplate, v: LtVersion) {
  return { LaunchTemplateId: lt.id, LaunchTemplateName: lt.name, VersionNumber: v.number, ...(v.description ? { VersionDescription: v.description } : {}), CreateTime: iso(v.created).replace('+00:00', '.000Z'), CreatedBy: lt.createdBy, DefaultVersion: v.number === lt.defaultVersion, LaunchTemplateData: v.data };
}

// ------------------------------------------------------------------ Auto Scaling groups

export interface AsgInstance {
  id: string;
  version: number;
  az: string;
  launched: number;
}

export interface Activity {
  id: string;
  description: string;
  cause: string;
  start: number;
  end: number;
  status: 'Successful' | 'Failed';
  statusMessage?: string;
  details: string;
}

export interface ScalingPolicy {
  name: string;
  arn: string;
  metric: 'ASGAverageCPUUtilization';
  target: number;
  disableScaleIn: boolean;
  alarm: string;
  highSince?: number;
  lowSince?: number;
}

export interface InstanceRefresh {
  id: string;
  status: 'Pending' | 'InProgress' | 'Successful' | 'Cancelled';
  minHealthy: number;
  start: number;
  end?: number;
  percent: number;
  /** Launch template version the instances are refreshed to. */
  version: number;
  /** Seconds a new instance warms up before the refresh moves on (default: the health check grace period). */
  warmup: number;
}

export interface AsgTag {
  key: string;
  value: string;
  propagate: boolean;
}

export interface AutoScalingGroup {
  name: string;
  arn: string;
  lt: { id: string; name: string; version: string };
  min: number;
  max: number;
  desired: number;
  subnets: string[];
  targetGroups: string[];
  healthCheckType: 'EC2' | 'ELB';
  grace: number;
  tags: AsgTag[];
  instances: AsgInstance[];
  activities: Activity[];
  policies: ScalingPolicy[];
  refreshes: InstanceRefresh[];
  created: number;
  region: string;
  /** Cause of the next capacity change (set when the desired capacity changes). */
  cause?: string;
  /** Last failed launch (retried a minute later). */
  failedAt?: number;
}

export const asgsOf = (aws: AwsState): AutoScalingGroup[] => (aws.asgs ??= []);

const uuid = (aws: AwsState) => {
  const h = newId(aws, 'x', 33).slice(3);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

const at = (ms: number) => iso(ms).replace('+00:00', 'Z');

export function asgOf(c: Caller, name: string, op: string): AutoScalingGroup {
  const g = asgsOf(c.aws).find((x) => x.name === name && x.region === c.region);
  if (!g) throw new AwsError('ValidationError', `AutoScalingGroup name not found - AutoScalingGroup '${name}' not found`, op);
  return g;
}

function checkSizes(min: number, max: number, desired: number, op: string): void {
  if (max < min) throw new AwsError('ValidationError', `Max bound, ${max}, must be greater than or equal to min bound, ${min}`, op);
  if (desired < min || desired > max) throw new AwsError('ValidationError', `Desired capacity:${desired} must be between the specified min size:${min} and max size:${max}`, op);
}

export interface AsgOptions {
  name: string;
  lt: { id?: string; name?: string; version?: string };
  min: number;
  max: number;
  desired?: number;
  subnets: string[];
  targetGroups?: string[];
  healthCheckType?: string;
  grace?: number;
  tags?: AsgTag[];
}

export function createAsg(c: Caller, o: AsgOptions): AutoScalingGroup {
  const op = 'CreateAutoScalingGroup';
  authorize(c, 'autoscaling:CreateAutoScalingGroup', op);
  if (asgsOf(c.aws).some((g) => g.name === o.name && g.region === c.region)) throw new AwsError('AlreadyExists', `AutoScalingGroup by this name already exists - A group with the name ${o.name} already exists`, op);
  let lt: LaunchTemplate;
  try {
    lt = ltOf(c, o.lt, op);
    versionOf(lt, o.lt.version ?? '$Default', op);
  } catch (e) {
    if (e instanceof AwsError) throw new AwsError('ValidationError', `You must use a valid fully-formed launch template. ${e.message}`, op);
    throw e;
  }
  if (!o.subnets.length) throw new AwsError('ValidationError', 'At least one Availability Zone or VPC Subnet is required.', op);
  const subnets = o.subnets.map((id) => {
    try {
      return subnetOf(c, id, op);
    } catch {
      throw new AwsError('ValidationError', `The subnet ID '${id}' does not exist`, op);
    }
  });
  if (new Set(subnets.map((s) => s.vpcId)).size > 1) throw new AwsError('ValidationError', 'The specified subnets must all be in the same VPC', op);
  const desired = o.desired ?? o.min;
  checkSizes(o.min, o.max, desired, op);
  const type = (o.healthCheckType ?? 'EC2').toUpperCase();
  if (type !== 'EC2' && type !== 'ELB') throw new AwsError('ValidationError', `Health check type ${o.healthCheckType} is not valid. Valid values are EC2 and ELB.`, op);
  for (const arn of o.targetGroups ?? []) {
    const tg = elbOf(c.aws).tgs.find((t) => t.arn === arn);
    if (!tg) throw new AwsError('ValidationError', `Provided Target Groups may not be valid. Please ensure they exist and try again.`, op);
    if (tg.vpcId !== subnets[0].vpcId) throw new AwsError('ValidationError', `Target group ${arn} is not in the VPC of the group's subnets`, op);
  }
  const id = uuid(c.aws);
  const g: AutoScalingGroup = {
    name: o.name,
    arn: `arn:aws:autoscaling:${c.region}:${c.aws.account}:autoScalingGroup:${id}:autoScalingGroupName/${o.name}`,
    lt: { id: lt.id, name: lt.name, version: o.lt.version ?? '$Default' },
    min: o.min,
    max: o.max,
    desired,
    subnets: subnets.map((s) => s.id),
    targetGroups: [...(o.targetGroups ?? [])],
    healthCheckType: type as 'EC2' | 'ELB',
    grace: o.grace ?? 0,
    tags: o.tags ?? [],
    instances: [],
    activities: [],
    policies: [],
    refreshes: [],
    created: c.state.clock,
    region: c.region,
    cause: `At ${at(c.state.clock)} a user request created an AutoScalingGroup changing the desired capacity from 0 to ${desired}.`,
  };
  asgsOf(c.aws).push(g);
  reconcileAsgs(c.state);
  return g;
}

export interface AsgUpdate {
  min?: number;
  max?: number;
  desired?: number;
  lt?: { id?: string; name?: string; version?: string };
  healthCheckType?: string;
  grace?: number;
  subnets?: string[];
}

export function updateAsg(c: Caller, name: string, u: AsgUpdate): AutoScalingGroup {
  const op = 'UpdateAutoScalingGroup';
  authorize(c, 'autoscaling:UpdateAutoScalingGroup', op);
  const g = asgOf(c, name, op);
  const min = u.min ?? g.min;
  const max = u.max ?? g.max;
  // Like AWS: changing only min or max pulls the desired capacity inside the new bounds.
  const desired = u.desired ?? Math.min(max, Math.max(min, g.desired));
  checkSizes(min, max, desired, op);
  if (u.lt) {
    const lt = ltOf(c, u.lt.id || u.lt.name ? u.lt : { id: g.lt.id }, op);
    versionOf(lt, u.lt.version ?? '$Default', op);
    g.lt = { id: lt.id, name: lt.name, version: u.lt.version ?? '$Default' };
  }
  if (u.healthCheckType) {
    const t = u.healthCheckType.toUpperCase();
    if (t !== 'EC2' && t !== 'ELB') throw new AwsError('ValidationError', `Health check type ${u.healthCheckType} is not valid. Valid values are EC2 and ELB.`, op);
    g.healthCheckType = t;
  }
  if (u.grace !== undefined) g.grace = u.grace;
  if (u.subnets) g.subnets = u.subnets.map((id) => subnetOf(c, id, op).id);
  if (desired !== g.desired) g.cause = `At ${at(c.state.clock)} a user request update of AutoScalingGroup constraints to min: ${min}, max: ${max}, desired: ${desired} changing the desired capacity from ${g.desired} to ${desired}.`;
  Object.assign(g, { min, max, desired });
  reconcileAsgs(c.state);
  return g;
}

export function setDesiredCapacity(c: Caller, name: string, desired: number): void {
  const op = 'SetDesiredCapacity';
  authorize(c, 'autoscaling:SetDesiredCapacity', op);
  const g = asgOf(c, name, op);
  if (desired < g.min) throw new AwsError('ValidationError', `New SetDesiredCapacity value ${desired} is below min value ${g.min} for the AutoScalingGroup.`, op);
  if (desired > g.max) throw new AwsError('ValidationError', `New SetDesiredCapacity value ${desired} is above max value ${g.max} for the AutoScalingGroup.`, op);
  if (desired !== g.desired) g.cause = `At ${at(c.state.clock)} a user request explicitly set group desired capacity changing the desired capacity from ${g.desired} to ${desired}.`;
  g.desired = desired;
  reconcileAsgs(c.state);
}

export function deleteAsg(c: Caller, name: string, force: boolean): void {
  const op = 'DeleteAutoScalingGroup';
  authorize(c, 'autoscaling:DeleteAutoScalingGroup', op);
  const g = asgOf(c, name, op);
  if (g.instances.length && !force) throw new AwsError('ResourceInUse', 'You cannot delete an AutoScalingGroup while there are instances or pending Spot instance request(s) still in the group.', op);
  const svc = serviceCaller(c.state, c.aws, g.region);
  for (const m of [...g.instances]) removeInstance(svc, g, m, 'terminate');
  c.aws.asgs = asgsOf(c.aws).filter((x) => x !== g);
}

export function terminateInAsg(c: Caller, instanceId: string, decrement: boolean): Activity {
  const op = 'TerminateInstanceInAutoScalingGroup';
  authorize(c, 'autoscaling:TerminateInstanceInAutoScalingGroup', op);
  const g = asgsOf(c.aws).find((x) => x.instances.some((m) => m.id === instanceId));
  if (!g) throw new AwsError('ValidationError', `Instance Id not found - No managed instance found for instance ID: ${instanceId}`, op);
  if (decrement && g.desired - 1 < g.min) throw new AwsError('ValidationError', `Currently, desiredSize equals minSize (${g.min}). Terminating instance without replacement will violate group's min size constraint. Either set shouldDecrementDesiredCapacity flag to false or lower group's min size.`, op);
  const before = g.instances.length;
  const svc = serviceCaller(c.state, c.aws, g.region);
  const m = g.instances.find((x) => x.id === instanceId)!;
  const cause = decrement
    ? `At ${at(c.state.clock)} instance ${instanceId} was taken out of service in response to a user request, shrinking the capacity from ${before} to ${before - 1}.`
    : `At ${at(c.state.clock)} instance ${instanceId} was taken out of service in response to a user request.`;
  if (decrement) g.desired--;
  return removeInstance(svc, g, m, 'terminate', cause);
}

export function setTargetGroups(c: Caller, name: string, arns: string[], attach: boolean): void {
  const op = attach ? 'AttachLoadBalancerTargetGroups' : 'DetachLoadBalancerTargetGroups';
  authorize(c, `autoscaling:${op}`, op);
  const g = asgOf(c, name, op);
  const svc = serviceCaller(c.state, c.aws, g.region);
  for (const arn of arns) {
    if (!elbOf(c.aws).tgs.some((t) => t.arn === arn)) throw new AwsError('ValidationError', 'Provided Target Groups may not be valid. Please ensure they exist and try again.', op);
    if (attach && !g.targetGroups.includes(arn)) {
      g.targetGroups.push(arn);
      const live = g.instances.filter((m) => liveInstance(c.aws, m.id));
      if (live.length) registerTargets(svc, arn, live.map((m) => ({ id: m.id })));
    }
    if (!attach && g.targetGroups.includes(arn)) {
      g.targetGroups = g.targetGroups.filter((x) => x !== arn);
      for (const m of g.instances) deregisterQuietly(svc, arn, m.id);
    }
  }
}

// ------------------------------------------------------------------ policies and refreshes

export function putScalingPolicy(c: Caller, group: string, name: string, cfg: { metric?: string; target: number; disableScaleIn?: boolean }, type = 'TargetTrackingScaling'): ScalingPolicy {
  const op = 'PutScalingPolicy';
  authorize(c, 'autoscaling:PutScalingPolicy', op);
  const g = asgOf(c, group, op);
  if (type !== 'TargetTrackingScaling') throw new AwsError('ValidationError', `opsipelago: policy type ${type} is not simulated (TargetTrackingScaling)`, op);
  const metric = cfg.metric ?? '';
  if (metric !== 'ASGAverageCPUUtilization') throw new AwsError('ValidationError', `opsipelago: predefined metric '${metric || 'custom'}' is not simulated (ASGAverageCPUUtilization)`, op);
  if (!(cfg.target > 0)) throw new AwsError('ValidationError', 'TargetValue must be greater than 0', op);
  const existing = g.policies.find((p) => p.name === name);
  const id = existing ? existing.arn.split(':')[6] : uuid(c.aws);
  const pol: ScalingPolicy = { name, arn: `arn:aws:autoscaling:${c.region}:${c.aws.account}:scalingPolicy:${id}:autoScalingGroupName/${g.name}:policyName/${name}`, metric: 'ASGAverageCPUUtilization', target: cfg.target, disableScaleIn: !!cfg.disableScaleIn, alarm: existing?.alarm ?? uuid(c.aws) };
  g.policies = [...g.policies.filter((p) => p.name !== name), pol];
  return pol;
}

export function deletePolicy(c: Caller, group: string, name: string): void {
  const op = 'DeletePolicy';
  authorize(c, 'autoscaling:DeletePolicy', op);
  const g = asgOf(c, group, op);
  if (!g.policies.some((p) => p.name === name)) throw new AwsError('ValidationError', `Policy name not found - Policy '${name}' not found`, op);
  g.policies = g.policies.filter((p) => p.name !== name);
}

export const alarmNames = (g: AutoScalingGroup, p: ScalingPolicy) => [`TargetTracking-${g.name}-AlarmHigh-${p.alarm}`, `TargetTracking-${g.name}-AlarmLow-${p.alarm.split('').reverse().join('')}`];

export function startInstanceRefresh(c: Caller, group: string, minHealthy = 90, warmup?: number): InstanceRefresh {
  const op = 'StartInstanceRefresh';
  authorize(c, 'autoscaling:StartInstanceRefresh', op);
  const g = asgOf(c, group, op);
  if (g.refreshes.some((r) => r.status === 'Pending' || r.status === 'InProgress')) throw new AwsError('InstanceRefreshInProgress', `An Instance Refresh is already in progress and blocks the execution of this Instance Refresh.`, op);
  if (minHealthy < 0 || minHealthy > 100) throw new AwsError('ValidationError', 'MinHealthyPercentage must be between 0 and 100', op);
  const lt = ltOf(c, { id: g.lt.id }, op);
  const r: InstanceRefresh = { id: uuid(c.aws), status: 'Pending', minHealthy, start: c.state.clock, percent: 0, version: versionOf(lt, g.lt.version, op).number, warmup: warmup ?? g.grace };
  g.refreshes.unshift(r);
  reconcileAsgs(c.state);
  return r;
}

export function cancelInstanceRefresh(c: Caller, group: string): InstanceRefresh {
  const op = 'CancelInstanceRefresh';
  authorize(c, 'autoscaling:CancelInstanceRefresh', op);
  const g = asgOf(c, group, op);
  const r = g.refreshes.find((x) => x.status === 'Pending' || x.status === 'InProgress');
  if (!r) throw new AwsError('ActiveInstanceRefreshNotFound', `No in progress or pending Instance Refresh found for Auto Scaling group ${group}`, op);
  r.status = 'Cancelled';
  r.end = c.state.clock;
  return r;
}

// ------------------------------------------------------------------ the controller

/** The Auto Scaling service acts as its service-linked role (not subject to the learner's IAM policies). */
function serviceCaller(state: SimState, aws: AwsState, region: string): Caller {
  return { aws, user: 'AWSServiceRoleForAutoScaling', region, state };
}

const liveInstance = (aws: AwsState, id: string): Instance | undefined => {
  const i = aws.instances.find((x) => x.id === id);
  return i && (i.state === 'running' || i.state === 'pending') ? i : undefined;
};

function deregisterQuietly(c: Caller, arn: string, id: string): void {
  try {
    deregisterTargets(c, arn, [{ id }]);
  } catch {
    /* not registered */
  }
}

function activity(c: Caller, g: AutoScalingGroup, a: Omit<Activity, 'id' | 'start' | 'end' | 'status'> & { status?: Activity['status'] }): Activity {
  const act: Activity = { id: uuid(c.aws), start: c.state.clock, end: c.state.clock + 30_000, status: 'Successful', ...a };
  g.activities.unshift(act);
  if (g.activities.length > 100) g.activities.length = 100;
  return act;
}

function removeInstance(c: Caller, g: AutoScalingGroup, m: AsgInstance, how: 'terminate' | 'gone', cause?: string): Activity {
  for (const arn of g.targetGroups) deregisterQuietly(c, arn, m.id);
  if (how === 'terminate') {
    const i = c.aws.instances.find((x) => x.id === m.id);
    if (i && i.state !== 'terminated' && i.state !== 'shutting-down') setInstanceState(c, [m.id], 'terminate');
  }
  g.instances = g.instances.filter((x) => x !== m);
  const before = g.instances.length + 1;
  return activity(c, g, {
    description: `Terminating EC2 instance: ${m.id}`,
    cause: cause ?? `At ${at(c.state.clock)} an instance was taken out of service in response to a difference between desired and actual capacity, shrinking the capacity from ${before} to ${before - 1}.`,
    details: JSON.stringify({ 'Subnet ID': c.aws.instances.find((x) => x.id === m.id)?.subnetId ?? '', 'Availability Zone': m.az }),
  });
}

/** Whether a member counts as ready: InService, and healthy in every target group with ELB health checks. */
function ready(world: SimState, g: AutoScalingGroup, m: AsgInstance): boolean {
  const aws = world.aws!;
  const i = aws.instances.find((x) => x.id === m.id);
  if (!i || i.state !== 'running') return false;
  if (g.healthCheckType !== 'ELB') return true;
  return g.targetGroups.every((arn) => {
    const tg = elbOf(aws).tgs.find((t) => t.arn === arn);
    const t = tg?.targets.find((x) => x.id === m.id && x.deregistered === undefined);
    return !tg || (t && targetHealth(world, tg, t).state === 'healthy');
  });
}

function launch(c: Caller, g: AutoScalingGroup, n: number, bootLater: boolean): void {
  const before = g.instances.length;
  const lt = templatesOf(c.aws).find((t) => t.id === g.lt.id);
  for (let k = 0; k < n; k++) {
    // Balance across Availability Zones: the subnet whose AZ has the fewest instances.
    const subnets = g.subnets.map((id) => c.aws.subnets.find((s) => s.id === id)).filter((s): s is NonNullable<typeof s> => !!s);
    const count = (az: string) => g.instances.filter((m) => m.az === az).length;
    const subnet = [...subnets].sort((a, b) => count(a.az) - count(b.az))[0];
    const cause = `${g.cause ? g.cause + '  ' : ''}At ${at(c.state.clock)} an instance was started in response to a difference between desired and actual capacity, increasing the capacity from ${before} to ${before + n}.`;
    try {
      if (!lt) throw new AwsError('InvalidLaunchTemplateId.NotFound', `The specified launch template, with template ID ${g.lt.id}, does not exist.`, 'RunInstances');
      if (!subnet) throw new AwsError('InvalidSubnetID.NotFound', `The subnet ID '${g.subnets[0]}' does not exist`, 'RunInstances');
      const v = versionOf(lt, g.lt.version, 'RunInstances');
      const d = v.data;
      if (!d.ImageId) throw new AwsError('MissingParameter', 'The request must contain the parameter ImageId', 'RunInstances');
      if (!d.InstanceType) throw new AwsError('MissingParameter', 'The request must contain the parameter InstanceType', 'RunInstances');
      const tags: Tags = {};
      for (const spec of d.TagSpecifications ?? []) if (!spec.ResourceType || spec.ResourceType === 'instance') for (const t of spec.Tags ?? []) tags[t.Key] = t.Value;
      for (const t of g.tags) if (t.propagate) tags[t.key] = t.value;
      tags['aws:autoscaling:groupName'] = g.name;
      const nic = d.NetworkInterfaces?.[0];
      const [inst] = runInstances(c, {
        ami: d.ImageId,
        type: d.InstanceType,
        keyName: d.KeyName,
        sgIds: d.SecurityGroupIds ?? nic?.Groups ?? [],
        subnetId: subnet.id,
        publicIp: nic?.AssociatePublicIpAddress,
        userData: d.UserData ? atob(d.UserData) : undefined,
        bootLater,
        tags,
      });
      g.instances.push({ id: inst.id, version: v.number, az: inst.az, launched: c.state.clock });
      for (const arn of g.targetGroups) {
        try {
          registerTargets(c, arn, [{ id: inst.id }]);
        } catch {
          /* the target group was deleted */
        }
      }
      activity(c, g, { description: `Launching a new EC2 instance: ${inst.id}`, cause, details: JSON.stringify({ 'Subnet ID': subnet.id, 'Availability Zone': subnet.az }) });
    } catch (e) {
      if (!(e instanceof AwsError)) throw e;
      g.failedAt = c.state.clock;
      activity(c, g, { description: 'Launching a new EC2 instance.  Status Reason: ' + e.message + ' Launching EC2 instance failed.', cause, status: 'Failed', statusMessage: `${e.message} Launching EC2 instance failed.`, details: JSON.stringify({ 'Subnet ID': subnet?.id ?? '', 'Availability Zone': subnet?.az ?? '' }) });
      break;
    }
  }
  g.cause = undefined;
}

/** Which member to terminate on scale-in: the AZ with the most instances, then the oldest template version, then the oldest. */
function victim(g: AutoScalingGroup): AsgInstance {
  const count = (az: string) => g.instances.filter((m) => m.az === az).length;
  return [...g.instances].sort((a, b) => count(b.az) - count(a.az) || a.version - b.version || a.launched - b.launched)[0];
}

const SCALE_OUT_MS = 3 * 60_000;
const SCALE_IN_MS = 15 * 60_000;

/** Average CPU of the group's running instances (simulated demand spread evenly). */
export function averageCpu(aws: AwsState, g: AutoScalingGroup): number {
  const n = g.instances.filter((m) => aws.instances.find((x) => x.id === m.id)?.state === 'running').length;
  const demand = aws.demand?.[g.name] ?? 0;
  return n ? Math.min(100, demand / n) : 0;
}

function track(c: Caller, g: AutoScalingGroup): void {
  const now = c.state.clock;
  const demand = c.aws.demand?.[g.name] ?? 0;
  const cpu = averageCpu(c.aws, g);
  for (const p of g.policies) {
    const want = Math.min(g.max, Math.max(g.min, Math.ceil(demand / p.target)));
    if (cpu > p.target) {
      p.lowSince = undefined;
      p.highSince ??= now;
      if (now - p.highSince >= SCALE_OUT_MS && want > g.desired) {
        g.cause = `At ${at(now)} a monitor alarm ${alarmNames(g, p)[0]} in state ALARM triggered policy ${p.name} changing the desired capacity from ${g.desired} to ${want}.`;
        g.desired = want;
        p.highSince = undefined;
      }
    } else if (cpu < p.target * 0.9 && !p.disableScaleIn) {
      p.highSince = undefined;
      p.lowSince ??= now;
      if (now - p.lowSince >= SCALE_IN_MS && want < g.desired) {
        g.cause = `At ${at(now)} a monitor alarm ${alarmNames(g, p)[1]} in state ALARM triggered policy ${p.name} changing the desired capacity from ${g.desired} to ${want}.`;
        g.desired = want;
        p.lowSince = undefined;
      }
    } else {
      p.highSince = undefined;
      p.lowSince = undefined;
    }
  }
}

function refresh(c: Caller, world: SimState, g: AutoScalingGroup): void {
  const r = g.refreshes.find((x) => x.status === 'Pending' || x.status === 'InProgress');
  if (!r) return;
  // New instances warm up before the refresh moves on; the old ones are already in service.
  const warm = (m: AsgInstance) => ready(world, g, m) && (m.version !== r.version || c.state.clock - m.launched >= r.warmup * 1000);
  const fresh = g.instances.filter((m) => m.version === r.version && warm(m));
  r.percent = g.desired ? Math.min(100, Math.floor((100 * fresh.length) / g.desired)) : 100;
  const old = g.instances.filter((m) => m.version !== r.version);
  if (!old.length && fresh.length >= g.desired) {
    r.status = 'Successful';
    r.percent = 100;
    r.end = c.state.clock;
    return;
  }
  r.status = 'InProgress';
  // Wait for replacements to come up before taking more out of service.
  if (g.instances.length < g.desired || g.instances.some((m) => !warm(m))) return;
  const keep = Math.ceil((g.desired * r.minHealthy) / 100);
  const n = Math.min(old.length, Math.max(1, g.instances.length - keep));
  for (const m of [...old].sort((a, b) => a.launched - b.launched).slice(0, n)) {
    removeInstance(c, g, m, 'terminate', `At ${at(c.state.clock)} an instance was taken out of service in response to an instance refresh.`);
  }
  g.cause = `At ${at(c.state.clock)} an instance was started in response to an instance refresh.`;
}

let busy = false;
let deferBoot = false;

/** Run `f` with user-data of new instances deferred to the end of the command (Terraform applies). */
export function deferUserData<T>(f: () => T): T {
  const prev = deferBoot;
  deferBoot = true;
  try {
    return f();
  } finally {
    deferBoot = prev;
  }
}

/**
 * One pass of the Auto Scaling controller over every group. `bootLater`: user-data runs at the end of
 * the calling command (Terraform applies), like cloud-init a few seconds after launch.
 */
/** The controller looks at the world this often; a long `sleep` is replayed in steps of this size. */
const STEP_MS = 15_000;
/** At most this many steps are replayed (8 hours); anything longer jumps. */
const MAX_STEPS = 1920;

export function reconcileAsgs(world: SimState, bootLater = deferBoot): void {
  const aws = world.aws;
  if (!aws || busy) return;
  const now = world.clock;
  const last = aws.asgClock ?? now;
  aws.asgClock = now;
  const groups = !!aws.asgs?.length;
  if (!groups && !awsStepsActive(aws)) return;
  busy = true;
  const once = () => {
    if (groups) reconcileOnce(world, aws, bootLater);
    runAwsSteps(world, aws);
  };
  try {
    // Replay the time since the last look, so health checks, replacements, scaling, metrics and alarms
    // happen when they would have.
    if (now - last > STEP_MS && now - last <= STEP_MS * MAX_STEPS) {
      for (let t = last + STEP_MS; t < now; t += STEP_MS) {
        world.clock = t;
        once();
      }
      world.clock = now;
    }
    once();
  } finally {
    world.clock = now;
    busy = false;
  }
}

function reconcileOnce(world: SimState, aws: AwsState, bootLater: typeof deferBoot): void {
  {
    for (const g of aws.asgs!) {
      const c = serviceCaller(world, aws, g.region);
      settle(c);
      const now = world.clock;
      // EC2 health: instances that were stopped or terminated outside the group are replaced.
      for (const m of [...g.instances]) {
        const i = aws.instances.find((x) => x.id === m.id);
        if (i && (i.state === 'running' || i.state === 'pending')) continue;
        const why = `At ${at(now)} an instance was taken out of service in response to an EC2 health check indicating it has been terminated or stopped.`;
        removeInstance(c, g, m, i && (i.state === 'stopped' || i.state === 'stopping') ? 'terminate' : 'gone', why);
      }
      // ELB health, after the grace period.
      if (g.healthCheckType === 'ELB') {
        for (const m of [...g.instances]) {
          if (now - m.launched < g.grace * 1000) continue;
          const bad = g.targetGroups.some((arn) => {
            const tg = elbOf(aws).tgs.find((t) => t.arn === arn);
            const t = tg?.targets.find((x) => x.id === m.id && x.deregistered === undefined);
            return !!tg && !!t && targetHealth(world, tg, t).state === 'unhealthy';
          });
          if (bad) removeInstance(c, g, m, 'terminate', `At ${at(now)} an instance was taken out of service in response to an ELB system health check failure.`);
        }
      }
      track(c, g);
      refresh(c, world, g);
      const n = g.instances.length;
      if (n < g.desired && (g.failedAt === undefined || now - g.failedAt >= 60_000)) {
        g.failedAt = undefined;
        launch(c, g, g.desired - n, bootLater);
      } else if (n > g.desired) {
        const cause = g.cause;
        for (let k = 0; k < n - g.desired; k++) {
          const before = g.instances.length;
          removeInstance(c, g, victim(g), 'terminate', `${cause ? cause + '  ' : ''}At ${at(now)} an instance was taken out of service in response to a difference between desired and actual capacity, shrinking the capacity from ${before} to ${before - 1}.`);
        }
        g.cause = undefined;
      }
    }
  }
}

// ------------------------------------------------------------------ API shapes

export function lifecycle(aws: AwsState, m: AsgInstance): 'Pending' | 'InService' {
  return aws.instances.find((x) => x.id === m.id)?.state === 'running' ? 'InService' : 'Pending';
}

export function asgShape(aws: AwsState, g: AutoScalingGroup) {
  const azs = [...new Set(g.subnets.map((id) => aws.subnets.find((s) => s.id === id)?.az ?? ''))].sort();
  return {
    AutoScalingGroupName: g.name,
    AutoScalingGroupARN: g.arn,
    LaunchTemplate: { LaunchTemplateId: g.lt.id, LaunchTemplateName: g.lt.name, Version: g.lt.version },
    MinSize: g.min,
    MaxSize: g.max,
    DesiredCapacity: g.desired,
    DefaultCooldown: 300,
    AvailabilityZones: azs,
    LoadBalancerNames: [] as string[],
    TargetGroupARNs: [...g.targetGroups],
    HealthCheckType: g.healthCheckType,
    HealthCheckGracePeriod: g.grace,
    Instances: g.instances.map((m) => instanceShape(aws, g, m)),
    CreatedTime: iso(g.created).replace('+00:00', '.000Z'),
    SuspendedProcesses: [] as unknown[],
    VPCZoneIdentifier: g.subnets.join(','),
    EnabledMetrics: [] as unknown[],
    Tags: g.tags.map((t) => ({ ResourceId: g.name, ResourceType: 'auto-scaling-group', Key: t.key, Value: t.value, PropagateAtLaunch: t.propagate })),
    TerminationPolicies: ['Default'],
    NewInstancesProtectedFromScaleIn: false,
    ServiceLinkedRoleARN: `arn:aws:iam::${aws.account}:role/aws-service-role/autoscaling.amazonaws.com/AWSServiceRoleForAutoScaling`,
    CapacityRebalance: false,
  };
}

export function instanceShape(aws: AwsState, g: AutoScalingGroup, m: AsgInstance) {
  const i = aws.instances.find((x) => x.id === m.id);
  return { InstanceId: m.id, InstanceType: i?.type ?? '', AvailabilityZone: m.az, LifecycleState: lifecycle(aws, m), HealthStatus: 'Healthy', LaunchTemplate: { LaunchTemplateId: g.lt.id, LaunchTemplateName: g.lt.name, Version: String(m.version) }, ProtectedFromScaleIn: false };
}

export function activityShape(g: AutoScalingGroup, a: Activity) {
  return { ActivityId: a.id, AutoScalingGroupName: g.name, Description: a.description, Cause: a.cause, StartTime: iso(a.start).replace('+00:00', '.000Z'), EndTime: iso(a.end).replace('+00:00', '.000Z'), StatusCode: a.status, ...(a.statusMessage ? { StatusMessage: a.statusMessage } : {}), Progress: 100, Details: a.details, AutoScalingGroupARN: g.arn };
}

export function policyShape(g: AutoScalingGroup, p: ScalingPolicy, region: string, account: string) {
  return {
    AutoScalingGroupName: g.name,
    PolicyName: p.name,
    PolicyARN: p.arn,
    PolicyType: 'TargetTrackingScaling',
    StepAdjustments: [] as unknown[],
    Alarms: alarmNames(g, p).map((n) => ({ AlarmName: n, AlarmARN: `arn:aws:cloudwatch:${region}:${account}:alarm:${n}` })),
    TargetTrackingConfiguration: { PredefinedMetricSpecification: { PredefinedMetricType: p.metric }, TargetValue: p.target, DisableScaleIn: p.disableScaleIn },
    Enabled: true,
  };
}

export function refreshShape(g: AutoScalingGroup, r: InstanceRefresh) {
  return { InstanceRefreshId: r.id, AutoScalingGroupName: g.name, Status: r.status, StartTime: iso(r.start).replace('+00:00', 'Z'), ...(r.end !== undefined ? { EndTime: iso(r.end).replace('+00:00', 'Z') } : {}), PercentageComplete: r.percent, InstancesToUpdate: g.instances.filter((m) => m.version !== r.version).length, Preferences: { MinHealthyPercentage: r.minHealthy, InstanceWarmup: r.warmup, SkipMatching: false } };
}
