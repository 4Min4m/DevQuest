import type { SimState } from '../state';
import { section, Status, TopoEdge, TopoNode, TopologyView, TopoSection } from '../views';
import { publicRead, routeTableFor } from './api';
import type { AwsState, Instance, Vpc } from './types';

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

/** Per VPC: internet → gateway → subnets → instances; plus the S3 buckets. */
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
