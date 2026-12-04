import type { SimState } from '../state';
import { section, Status, TopoEdge, TopoNode, TopologyView, TopoSection } from '../views';
import { publicRead, routeTableFor } from './api';
import type { AwsState, Instance, Vpc } from './types';
import { describeHealth, elbOf, lbsOfTg, lbState } from './elb';
import { dbStatus, snapshotStatus } from './rds';

const nameOf = (tags: Record<string, string>, fallback: string) => tags.Name ?? fallback;

const instanceStatus = (i: Instance): Status => (i.state === 'running' ? 'ok' : i.state === 'pending' || i.state === 'stopping' ? 'warn' : 'off');

/** Ports a security group opens to the world, e.g. "22, 80". */
function openPorts(aws: AwsState, inst: Instance): string {
  const ports = new Set<string>();
  for (const id of inst.sgIds) {
    for (const r of aws.securityGroups.find((g) => g.id === id)?.ingress ?? []) {
      if (!r.cidrs.includes('0.0.0.0/0')) continue;
      ports.add(r.protocol === '-1' ? 'all' : r.from === r.to ? String(r.from) : `${r.from}-${r.to}`);
    }
  }
  return ports.size ? `open: ${[...ports].join(', ')}` : 'no public ports';
}

function vpcSection(aws: AwsState, vpc: Vpc): TopoSection | null {
  const instances = aws.instances.filter((i) => i.vpcId === vpc.id && i.state !== 'terminated');
  if (vpc.isDefault && !instances.length) return null;
  const nodes: TopoNode[] = [{ id: 'internet', kind: '', label: 'Internet', layer: 0 }];
  const edges: TopoEdge[] = [];
  for (const g of aws.igws.filter((x) => x.vpcId === vpc.id)) {
    nodes.push({ id: g.id, kind: 'internet gateway', label: nameOf(g.tags, g.id), layer: 1, status: 'ok' });
    edges.push({ from: 'internet', to: g.id });
  }
  for (const s of aws.subnets.filter((x) => x.vpcId === vpc.id)) {
    const route = routeTableFor(aws, s.id)?.routes.find((r) => r.dest === '0.0.0.0/0');
    const isPublic = !!route && nodes.some((n) => n.id === route.target);
    if (!isPublic && !instances.some((i) => i.subnetId === s.id) && vpc.isDefault) continue;
    nodes.push({ id: s.id, kind: isPublic ? 'public subnet' : 'private subnet', label: nameOf(s.tags, s.id), layer: 2, status: isPublic ? 'ok' : undefined, detail: `${s.cidr} · ${s.az}` });
    if (isPublic && route) edges.push({ from: route.target, to: s.id });
  }
  for (const i of instances) {
    if (!nodes.some((n) => n.id === i.subnetId)) continue;
    nodes.push({
      id: i.id,
      kind: `instance · ${i.type}`,
      label: nameOf(i.tags, i.id),
      layer: 3,
      status: instanceStatus(i),
      detail: `${i.state} · ${i.publicIp ?? i.privateIp} · ${openPorts(aws, i)}`,
    });
    edges.push({ from: i.subnetId, to: i.id, dashed: i.state !== 'running' });
  }
  return section(`VPC ${nameOf(vpc.tags, vpc.id)} (${vpc.cidr})${vpc.isDefault ? ' · default' : ''}`, ['', 'Gateways', 'Subnets', 'Instances'], nodes, edges);
}

/** Internet → load balancers (listeners) → target groups → targets with their health. */
function lbSection(state: SimState, aws: AwsState): TopoSection | null {
  const e = elbOf(aws);
  if (!e.lbs.length && !e.tgs.length) return null;
  const nodes: TopoNode[] = [{ id: 'internet', kind: '', label: 'Internet', layer: 0 }];
  const edges: TopoEdge[] = [];
  for (const lb of e.lbs) {
    const ports = e.listeners.filter((l) => l.lbArn === lb.arn).map((l) => `:${l.port}`);
    const st = lbState(lb, state.clock);
    nodes.push({ id: lb.arn, kind: `load balancer · ${lb.scheme}`, label: lb.name, layer: 1, status: st === 'active' ? 'ok' : 'warn', detail: `${st} · ${ports.length ? 'listeners ' + ports.join(' ') : 'no listeners'}` });
    if (lb.scheme === 'internet-facing') edges.push({ from: 'internet', to: lb.arn });
  }
  for (const tg of e.tgs) {
    const rows = describeHealth(state, tg);
    const healthy = rows.filter((r) => r.h.state === 'healthy').length;
    const unhealthy = rows.filter((r) => r.h.state === 'unhealthy').length;
    const inUse = rows.filter((r) => r.h.state !== 'unused').length;
    const status = !inUse ? undefined : healthy === rows.length ? 'ok' : unhealthy && !healthy ? 'bad' : 'warn';
    nodes.push({ id: tg.arn, kind: 'target group', label: tg.name, layer: 2, status, detail: `HTTP:${tg.port} · health ${tg.health.path} · ${healthy}/${rows.length} healthy` });
    for (const lb of lbsOfTg(aws, tg.arn)) edges.push({ from: lb.arn, to: tg.arn });
    for (const { t, h } of rows) {
      const inst = aws.instances.find((i) => i.id === t.id);
      const id = `${tg.arn}/${t.id}`;
      const group = inst?.tags['aws:autoscaling:groupName'];
      nodes.push({ id, kind: `target${group ? ' · asg ' + group : ''}`, label: inst ? nameOf(inst.tags, inst.id) : t.id, layer: 3, status: h.state === 'healthy' ? 'ok' : h.state === 'unhealthy' ? 'bad' : h.state === 'unused' ? 'off' : 'warn', detail: `${h.state}${h.reason ? ' · ' + h.reason : ''}` });
      edges.push({ from: tg.arn, to: id, dashed: h.state !== 'healthy' });
    }
  }
  return section('Load balancing', ['', 'Load balancers', 'Target groups', 'Targets'], nodes, edges);
}

/** RDS: subnet groups → DB instances → snapshots. */
function dbSection(state: SimState, aws: AwsState): TopoSection | null {
  const r = aws.rds;
  if (!r || (!r.instances.length && !r.snapshots.length)) return null;
  const nodes: TopoNode[] = [];
  const edges: TopoEdge[] = [];
  for (const g of r.subnetGroups.filter((g) => r.instances.some((d) => d.subnetGroup === g.name))) {
    nodes.push({ id: `sg:${g.name}`, kind: 'DB subnet group', label: g.name, layer: 0, detail: `${g.subnetIds.length} subnets · ${g.vpcId}` });
  }
  for (const d of r.instances) {
    const st = dbStatus(d, state.clock);
    const status: Status = st === 'available' ? 'ok' : st === 'stopped' ? 'off' : st === 'failed' ? 'bad' : 'warn';
    nodes.push({ id: `db:${d.id}`, kind: `postgres ${d.engineVersion} · ${d.cls}`, label: d.id, layer: 1, status, detail: `${st} · ${d.primary.az}${d.standby ? ' (standby ' + d.standby.az + ')' : ''} · ${d.publicly ? 'public' : 'private'}` });
    edges.push({ from: `sg:${d.subnetGroup}`, to: `db:${d.id}` });
  }
  for (const sn of r.snapshots) {
    nodes.push({ id: `snap:${sn.id}`, kind: `${sn.type} snapshot`, label: sn.id, layer: 2, status: snapshotStatus(sn, state.clock) === 'available' ? 'ok' : 'warn', detail: `${sn.instance} · ${sn.storage} GiB` });
    if (r.instances.some((d) => d.id === sn.instance)) edges.push({ from: `db:${sn.instance}`, to: `snap:${sn.id}` });
  }
  return section('Databases (RDS)', ['Subnet groups', 'DB instances', 'Snapshots'], nodes, edges);
}

/** Per VPC: internet → gateway → subnets → instances; load balancing; plus the S3 buckets. */
export const awsView: TopologyView = {
  kind: 'topology',
  id: 'aws',
  title: 'AWS',
  icon: '☁',
  available: (state: SimState) => !!state.aws && awsView.build(state).length > 0,
  build(state) {
    const aws = state.aws;
    if (!aws) return [];
    const sections = aws.vpcs.map((v) => vpcSection(aws, v)).filter((s): s is TopoSection => s !== null);
    const lbs = lbSection(state, aws);
    if (lbs) sections.push(lbs);
    const dbs = dbSection(state, aws);
    if (dbs) sections.push(dbs);
    const buckets = Object.values(aws.buckets);
    if (buckets.length) {
      const nodes: TopoNode[] = buckets.map((b) => {
        const open = publicRead(b);
        return {
          id: b.name,
          kind: 'bucket',
          label: b.name,
          layer: 1,
          status: open ? ('warn' as const) : undefined,
          detail: `${Object.keys(b.objects).length} objects · ${open ? 'public read' : 'private'}${b.website ? ' · website' : ''}`,
        };
      });
      const open = nodes.filter((n) => n.status === 'warn');
      if (open.length) nodes.push({ id: 'internet', kind: '', label: 'Internet', layer: 0 });
      sections.push(section('S3', ['', 'Buckets'], nodes, open.map((n) => ({ from: 'internet', to: n.id }))));
    }
    return sections;
  },
};
