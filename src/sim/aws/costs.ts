/**
 * What the mock account costs. Every resource bills by the hour from a price table; when a resource
 * stops or is deleted its usage so far is kept in a ledger, so Cost Explorer can still report it.
 */
import { ALB_HOURLY, EBS_GB_MONTH, HOURS_PER_MONTH, INSTANCE_TYPES, NAT_HOURLY, PUBLIC_IPV4_HOURLY, S3_GB_MONTH, SERVICE } from './prices';
import type { Address, AwsState, Instance, Tags, Volume } from './types';

export interface Charge {
  service: string;
  usageType: string;
  resource: string;
  tags: Tags;
  /** USD per hour. */
  rate: number;
  from: number;
  to: number;
}

const HOUR = 3600_000;

const instanceRate = (i: Instance) => INSTANCE_TYPES[i.type]?.hourly ?? 0;
const volumeRate = (v: Volume) => (v.size * (EBS_GB_MONTH[v.type] ?? 0.08)) / HOURS_PER_MONTH;

function running(i: Instance): boolean {
  return i.state === 'running' || i.state === 'pending';
}

function hasEip(aws: AwsState, i: Instance): boolean {
  return aws.addresses.some((a) => a.instanceId === i.id);
}

/** The charges of what exists now, from when it started billing until `now`. */
export function liveCharges(aws: AwsState, now: number): Charge[] {
  const out: Charge[] = [];
  for (const i of aws.instances) {
    if (!running(i)) continue;
    out.push({ service: SERVICE.ec2, usageType: `BoxUsage:${i.type}`, resource: i.id, tags: i.tags, rate: instanceRate(i), from: i.launched, to: now });
    if (i.publicIp && !hasEip(aws, i)) out.push({ service: SERVICE.ipv4, usageType: 'PublicIPv4:InUseAddress', resource: i.id, tags: i.tags, rate: PUBLIC_IPV4_HOURLY, from: i.launched, to: now });
  }
  for (const v of aws.volumes) out.push({ service: SERVICE.ebs, usageType: `EBS:VolumeUsage.${v.type}`, resource: v.id, tags: v.tags, rate: volumeRate(v), from: v.created, to: now });
  for (const n of aws.natGateways ?? []) {
    if (n.deleted === undefined) out.push({ service: SERVICE.ebs, usageType: 'NatGateway-Hours', resource: n.id, tags: n.tags, rate: NAT_HOURLY, from: n.created, to: now });
  }
  for (const lb of aws.elb?.lbs ?? []) out.push({ service: SERVICE.elb, usageType: 'LoadBalancerUsage', resource: lb.arn, tags: lb.tags, rate: ALB_HOURLY, from: lb.created, to: now });
  for (const a of aws.addresses) out.push({ service: SERVICE.ipv4, usageType: a.instanceId || a.associationId ? 'PublicIPv4:InUseAddress' : 'PublicIPv4:IdleAddress', resource: a.allocationId, tags: a.tags, rate: PUBLIC_IPV4_HOURLY, from: a.allocated ?? now, to: now });
  for (const b of Object.values(aws.buckets)) {
    const bytes = b.storedBytes ?? Object.values(b.objects).reduce((n, o) => n + o.body.length, 0);
    if (bytes) out.push({ service: SERVICE.s3, usageType: 'TimedStorage-ByteHrs', resource: b.name, tags: b.tags ?? {}, rate: (bytes / 1024 ** 3) * (S3_GB_MONTH / HOURS_PER_MONTH), from: b.created, to: now });
  }
  return out;
}

function ledger(aws: AwsState): Charge[] {
  return (aws.ledger ??= []);
}

/** An instance stops or terminates: keep what it ran. */
export function closeInstance(aws: AwsState, i: Instance, now: number): void {
  if (!running(i)) return;
  ledger(aws).push({ service: SERVICE.ec2, usageType: `BoxUsage:${i.type}`, resource: i.id, tags: { ...i.tags }, rate: instanceRate(i), from: i.launched, to: now });
  if (i.publicIp && !hasEip(aws, i)) ledger(aws).push({ service: SERVICE.ipv4, usageType: 'PublicIPv4:InUseAddress', resource: i.id, tags: { ...i.tags }, rate: PUBLIC_IPV4_HOURLY, from: i.launched, to: now });
}

export function closeVolume(aws: AwsState, v: Volume, now: number): void {
  ledger(aws).push({ service: SERVICE.ebs, usageType: `EBS:VolumeUsage.${v.type}`, resource: v.id, tags: { ...v.tags }, rate: volumeRate(v), from: v.created, to: now });
}

export function closeAddress(aws: AwsState, a: Address, now: number): void {
  ledger(aws).push({ service: SERVICE.ipv4, usageType: 'PublicIPv4:IdleAddress', resource: a.allocationId, tags: { ...a.tags }, rate: PUBLIC_IPV4_HOURLY, from: a.allocated ?? now, to: now });
}

/** A NAT gateway is deleted: keep what it ran. */
export function closeNat(aws: AwsState, n: { id: string; created: number; tags: Tags }, now: number): void {
  ledger(aws).push({ service: SERVICE.ebs, usageType: 'NatGateway-Hours', resource: n.id, tags: { ...n.tags }, rate: NAT_HOURLY, from: n.created, to: now });
}

/** A load balancer is deleted: keep what it ran. */
export function closeLoadBalancer(aws: AwsState, lb: { arn: string; created: number; tags: Tags }, now: number): void {
  ledger(aws).push({ service: SERVICE.elb, usageType: 'LoadBalancerUsage', resource: lb.arn, tags: { ...lb.tags }, rate: ALB_HOURLY, from: lb.created, to: now });
}

export function allCharges(aws: AwsState, now: number): Charge[] {
  return [...ledger(aws), ...liveCharges(aws, now)];
}

/** USD charged in [from, to). */
export function costIn(charges: Charge[], from: number, to: number): number {
  let usd = 0;
  for (const c of charges) {
    const s = Math.max(from, c.from);
    const e = Math.min(to, c.to);
    if (e > s) usd += ((e - s) / HOUR) * c.rate;
  }
  return usd;
}

/** What the account costs per month if nothing changes (the hourly run rate × 730). */
export function monthlyRunRate(aws: AwsState, now: number): number {
  return liveCharges(aws, now).reduce((n, c) => n + c.rate, 0) * HOURS_PER_MONTH;
}

/** The resources' tag value for grouping by tag ("" when missing). */
export function tagValue(c: Charge, key: string): string {
  return c.tags[key] ?? '';
}
