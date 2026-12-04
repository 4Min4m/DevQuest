/**
 * VPC networking beyond the basics: NAT gateways, and the paths traffic can take — an instance going
 * out to the internet (public IP + internet gateway route, or a NAT gateway in a public subnet), and
 * one instance reaching another by its private IP inside the VPC (security group by CIDR or by group).
 */
import { authorize, AwsError, Caller, inCidr, newId, routeTableFor } from './api';
import { closeNat } from './costs';
import { iso, tagList } from './shapes';
import type { AwsState, Instance, SgRule, Tags } from './types';

export interface NatGateway {
  id: string;
  subnetId: string;
  vpcId: string;
  allocationId: string;
  publicIp: string;
  privateIp: string;
  created: number;
  deleted?: number;
  tags: Tags;
  region: string;
}

/** A NAT gateway is `pending` for its first minute, then `available`; `deleted` once deleted. */
export function natState(n: NatGateway, now: number): 'pending' | 'available' | 'deleted' {
  if (n.deleted !== undefined) return 'deleted';
  return now - n.created >= 60_000 ? 'available' : 'pending';
}

export const natsOf = (aws: AwsState): NatGateway[] => (aws.natGateways ??= []);

export function createNatGateway(c: Caller, subnetId: string, allocationId: string, tags: Tags = {}): NatGateway {
  const op = 'CreateNatGateway';
  authorize(c, 'ec2:CreateNatGateway', op);
  const subnet = c.aws.subnets.find((s) => s.id === subnetId);
  if (!subnet) throw new AwsError('InvalidSubnetID.NotFound', `The subnet ID '${subnetId}' does not exist`, op);
  const eip = c.aws.addresses.find((a) => a.allocationId === allocationId);
  if (!eip) throw new AwsError('InvalidAllocationID.NotFound', `The allocation ID '${allocationId}' does not exist`, op);
  if (eip.instanceId || natsOf(c.aws).some((n) => n.allocationId === allocationId && n.deleted === undefined)) throw new AwsError('Resource.AlreadyAssociated', `Elastic IP address [${allocationId}] is already associated`, op);
  const [a, b] = subnet.cidr.split('/')[0].split('.').map(Number);
  const nat: NatGateway = { id: newId(c.aws, 'nat'), subnetId, vpcId: subnet.vpcId, allocationId, publicIp: eip.publicIp, privateIp: `${a}.${b}.${subnet.cidr.split('.')[2]}.${200 + (natsOf(c.aws).length % 50)}`, created: c.state.clock, tags, region: c.region };
  eip.associationId = `eipassoc-0${nat.id.slice(5, 21)}`;
  natsOf(c.aws).push(nat);
  return nat;
}

export function deleteNatGateway(c: Caller, id: string): NatGateway {
  const op = 'DeleteNatGateway';
  authorize(c, 'ec2:DeleteNatGateway', op);
  const nat = natsOf(c.aws).find((n) => n.id === id && n.deleted === undefined);
  if (!nat) throw new AwsError('NatGatewayNotFound', `The Nat Gateway ${id} was not found`, op);
  nat.deleted = c.state.clock;
  closeNat(c.aws, nat, c.state.clock);
  const eip = c.aws.addresses.find((a) => a.allocationId === nat.allocationId);
  if (eip) delete eip.associationId;
  return nat;
}

export function natShape(n: NatGateway, now: number) {
  const state = natState(n, now);
  return {
    CreateTime: iso(n.created),
    ...(n.deleted !== undefined ? { DeleteTime: iso(n.deleted) } : {}),
    NatGatewayAddresses: [{ AllocationId: n.allocationId, NetworkInterfaceId: `eni-0${n.id.slice(5, 21)}`, PrivateIp: n.privateIp, PublicIp: n.publicIp, IsPrimary: true, Status: state === 'deleted' ? 'succeeded' : 'succeeded' }],
    NatGatewayId: n.id,
    State: state,
    SubnetId: n.subnetId,
    VpcId: n.vpcId,
    ConnectivityType: 'public',
    ...(tagList(n.tags) ? { Tags: tagList(n.tags) } : {}),
  };
}

// ------------------------------------------------------------------ paths

export const tcpRule = (r: SgRule, port: number) => r.protocol === '-1' || ((r.protocol === 'tcp' || r.protocol === '6') && port >= r.from && port <= r.to);

/** The internet route of a subnet: `igw` (attached gateway), `nat` (available NAT gateway with its own way out) or a reason. */
export function defaultRoute(aws: AwsState, subnetId: string, vpcId: string, now: number, depth = 0): { via: 'igw' | 'nat' } | { reason: string } {
  const def = routeTableFor(aws, subnetId)?.routes.find((r) => r.dest === '0.0.0.0/0');
  if (!def) return { reason: 'the subnet has no route to 0.0.0.0/0' };
  if (def.target.startsWith('igw-')) {
    return aws.igws.some((g) => g.id === def.target && g.vpcId === vpcId) ? { via: 'igw' } : { reason: 'the 0.0.0.0/0 route points to an internet gateway that is not attached to the VPC' };
  }
  if (def.target.startsWith('nat-')) {
    const nat = natsOf(aws).find((n) => n.id === def.target);
    if (!nat || natState(nat, now) === 'deleted') return { reason: 'the 0.0.0.0/0 route points to a NAT gateway that no longer exists (blackhole)' };
    if (natState(nat, now) !== 'available') return { reason: 'the NAT gateway is still pending' };
    if (depth) return { reason: 'the NAT gateway is in a subnet that routes to another NAT gateway' };
    const up = defaultRoute(aws, nat.subnetId, nat.vpcId, now, 1);
    if ('reason' in up || up.via !== 'igw') return { reason: 'the NAT gateway sits in a subnet without a route to an internet gateway (put it in a public subnet)' };
    return { via: 'nat' };
  }
  return { reason: `the 0.0.0.0/0 route points to ${def.target}` };
}

/** Can the instance open connections to the internet (port 80/443)? A reason when it can't, null when it can. */
export function egressPath(aws: AwsState, inst: Instance, now: number, port = 443): string | null {
  if (inst.state !== 'running' && inst.state !== 'pending') return `the instance is ${inst.state}`;
  const out = inst.sgIds.some((id) => aws.securityGroups.find((g) => g.id === id)?.egress.some((r) => tcpRule(r, port) && r.cidrs.some((c) => c === '0.0.0.0/0')));
  if (!out) return `no security group rule allows outbound tcp/${port} to 0.0.0.0/0`;
  const route = defaultRoute(aws, inst.subnetId, inst.vpcId, now);
  if ('reason' in route) return route.reason;
  if (route.via === 'igw' && !inst.publicIp) return 'the instance has no public IP, so the internet gateway cannot route it (use a NAT gateway for private subnets)';
  return null;
}

/** Can `from` open tcp/`port` to `to` by its private IP? A reason when it can't, null when it can. */
export function privatePath(aws: AwsState, from: Instance, to: Instance, port: number): string | null {
  if (to.state !== 'running') return `the instance is ${to.state}`;
  if (from.vpcId !== to.vpcId) return 'the instances are in different VPCs';
  const ok = to.sgIds.some((id) => aws.securityGroups.find((g) => g.id === id)?.ingress.some((r) => tcpRule(r, port) && (r.cidrs.some((c) => inCidr(from.privateIp, c)) || r.groups.some((gid) => from.sgIds.includes(gid)))));
  return ok ? null : `no security group rule on the target allows tcp/${port} from ${from.privateIp}`;
}

/** The instance a source address belongs to (its private or public IP). */
export const instanceByIp = (aws: AwsState, ip: string | undefined) => (ip ? aws.instances.find((i) => i.state !== 'terminated' && (i.privateIp === ip || i.publicIp === ip)) : undefined);
