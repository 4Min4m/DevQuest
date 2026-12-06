import { A, CallError, Container, Header, KV, res, Status, Table, tag, type Ctx, type Page } from './common';

type Tags = { Key: string; Value: string }[];
interface Vpc {
  VpcId: string;
  CidrBlock: string;
  IsDefault: boolean;
  State: string;
  Tags?: Tags;
}
interface Subnet {
  SubnetId: string;
  VpcId: string;
  CidrBlock: string;
  AvailabilityZone: string;
  AvailableIpAddressCount: number;
  MapPublicIpOnLaunch: boolean;
  Tags?: Tags;
}
interface RouteTable {
  RouteTableId: string;
  VpcId: string;
  Routes: { DestinationCidrBlock: string; GatewayId?: string; NatGatewayId?: string; State: string }[];
  Associations: { Main: boolean; SubnetId?: string }[];
  Tags?: Tags;
}
interface Igw {
  InternetGatewayId: string;
  Attachments: { VpcId: string; State: string }[];
  Tags?: Tags;
}
interface Nat {
  NatGatewayId: string;
  SubnetId: string;
  VpcId: string;
  State: string;
  NatGatewayAddresses: { PublicIp?: string; PrivateIp?: string }[];
  Tags?: Tags;
}

const nameOr = (tags: Tags | undefined) => tag(tags) || '–';

export function Vpc({ p, ctx }: { p: Page; ctx: Ctx }) {
  const vpcs = res<{ Vpcs: Vpc[] }>(p, 'vpcs')?.Vpcs ?? [];
  const subnets = res<{ Subnets: Subnet[] }>(p, 'subnets')?.Subnets ?? [];
  const rts = res<{ RouteTables: RouteTable[] }>(p, 'routeTables')?.RouteTables ?? [];
  const igws = res<{ InternetGateways: Igw[] }>(p, 'igws')?.InternetGateways ?? [];
  const nats = res<{ NatGateways: Nat[] }>(p, 'nats')?.NatGateways ?? [];
  const rtOf = (subnet: string, vpc: string) => rts.find((r) => r.Associations.some((a) => a.SubnetId === subnet)) ?? rts.find((r) => r.VpcId === vpc && r.Associations.some((a) => a.Main));
  const rtLink = (r: RouteTable | undefined) => (r ? <A to={`/vpc/route-tables/${r.RouteTableId}`} ctx={ctx}>{r.RouteTableId}{tag(r.Tags) ? ` / ${tag(r.Tags)}` : ''}</A> : '–');
  switch (p.view) {
    case 'vpcs':
      return (
        <div className="aws-page">
          <Header title="Your VPCs" count={vpcs.length} description="Creating VPCs in the console is not simulated: use aws ec2 create-vpc or Terraform." />
          <CallError p={p} k="vpcs" what="VPCs" />
          <Table label="VPCs" items={vpcs} rowKey={(v) => v.VpcId} columns={[{ header: 'Name', cell: (v) => nameOr(v.Tags), text: (v) => tag(v.Tags) }, { header: 'VPC ID', cell: (v) => v.VpcId, text: (v) => v.VpcId }, { header: 'State', cell: (v) => <Status value={v.State} /> }, { header: 'IPv4 CIDR', cell: (v) => v.CidrBlock }, { header: 'Main route table', cell: (v) => rtLink(rts.find((r) => r.VpcId === v.VpcId && r.Associations.some((a) => a.Main))) }, { header: 'Default VPC', cell: (v) => (v.IsDefault ? 'Yes' : 'No') }]} />
        </div>
      );
    case 'subnets':
      return (
        <div className="aws-page">
          <Header title="Subnets" count={subnets.length} />
          <CallError p={p} k="subnets" what="subnets" />
          <Table
            label="subnets"
            items={subnets}
            rowKey={(s) => s.SubnetId}
            columns={[
              { header: 'Name', cell: (s) => nameOr(s.Tags), text: (s) => tag(s.Tags) },
              { header: 'Subnet ID', cell: (s) => s.SubnetId, text: (s) => s.SubnetId },
              { header: 'VPC', cell: (s) => s.VpcId, text: (s) => s.VpcId },
              { header: 'IPv4 CIDR', cell: (s) => s.CidrBlock },
              { header: 'Available IPv4 addresses', cell: (s) => s.AvailableIpAddressCount },
              { header: 'Availability Zone', cell: (s) => s.AvailabilityZone },
              { header: 'Route table', cell: (s) => rtLink(rtOf(s.SubnetId, s.VpcId)) },
              { header: 'Auto-assign public IPv4 address', cell: (s) => (s.MapPublicIpOnLaunch ? 'Yes' : 'No') },
            ]}
          />
        </div>
      );
    case 'route-tables': {
      const rt = p.id ? rts.find((r) => r.RouteTableId === p.id) : undefined;
      if (rt) {
        const explicit = rt.Associations.filter((a) => a.SubnetId).map((a) => a.SubnetId!);
        const main = rt.Associations.some((a) => a.Main);
        const implicit = main ? subnets.filter((s) => s.VpcId === rt.VpcId && !rts.some((r) => r.Associations.some((a) => a.SubnetId === s.SubnetId))).map((s) => s.SubnetId) : [];
        return (
          <div className="aws-page">
            <nav className="aws-crumbs" aria-label="Breadcrumbs">
              <A to="/vpc/route-tables" ctx={ctx}>
                Route tables
              </A>{' '}
              › {rt.RouteTableId}
            </nav>
            <Header title={`${rt.RouteTableId}${tag(rt.Tags) ? ` / ${tag(rt.Tags)}` : ''}`} />
            <Container title="Details">
              <KV items={[['Route table ID', rt.RouteTableId], ['Main', main ? 'Yes' : 'No'], ['VPC', rt.VpcId], ['Explicit subnet associations', explicit.join(', ') || '–']]} />
            </Container>
            <Container title="Routes" count={rt.Routes.length}>
              <Table label="routes" filter={false} items={rt.Routes} rowKey={(r) => r.DestinationCidrBlock} columns={[{ header: 'Destination', cell: (r) => r.DestinationCidrBlock }, { header: 'Target', cell: (r) => r.NatGatewayId ?? r.GatewayId ?? '–' }, { header: 'Status', cell: (r) => <Status value={r.State} label={r.State === 'active' ? 'Active' : 'Blackhole'} /> }]} />
            </Container>
            <Container title="Subnet associations">
              <KV items={[['Explicit subnet associations', explicit.join(', ') || 'None'], ['Subnets without explicit associations (use the main route table)', main ? implicit.join(', ') || 'None' : '–']]} />
            </Container>
          </div>
        );
      }
      return (
        <div className="aws-page">
          <Header title="Route tables" count={rts.length} />
          <CallError p={p} k="routeTables" what="route tables" />
          <Table
            label="route tables"
            items={rts}
            rowKey={(r) => r.RouteTableId}
            columns={[
              { header: 'Name', cell: (r) => nameOr(r.Tags), text: (r) => tag(r.Tags) },
              { header: 'Route table ID', cell: (r) => <A to={`/vpc/route-tables/${r.RouteTableId}`} ctx={ctx}>{r.RouteTableId}</A>, text: (r) => r.RouteTableId },
              { header: 'Explicit subnet associations', cell: (r) => r.Associations.filter((a) => a.SubnetId).map((a) => a.SubnetId).join(', ') || '–' },
              { header: 'Main', cell: (r) => (r.Associations.some((a) => a.Main) ? 'Yes' : 'No') },
              { header: 'VPC', cell: (r) => r.VpcId },
              { header: 'Default route', cell: (r) => r.Routes.find((x) => x.DestinationCidrBlock === '0.0.0.0/0')?.[r.Routes.find((x) => x.DestinationCidrBlock === '0.0.0.0/0')?.NatGatewayId ? 'NatGatewayId' : 'GatewayId'] ?? 'None' },
            ]}
          />
        </div>
      );
    }
    case 'internet-gateways':
      return (
        <div className="aws-page">
          <Header title="Internet gateways" count={igws.length} />
          <CallError p={p} k="igws" what="internet gateways" />
          <Table label="internet gateways" items={igws} rowKey={(g) => g.InternetGatewayId} columns={[{ header: 'Name', cell: (g) => nameOr(g.Tags) }, { header: 'Internet gateway ID', cell: (g) => g.InternetGatewayId, text: (g) => g.InternetGatewayId }, { header: 'State', cell: (g) => <Status value={g.Attachments.length ? 'attached' : 'detached'} label={g.Attachments.length ? 'Attached' : 'Detached'} /> }, { header: 'VPC ID', cell: (g) => g.Attachments[0]?.VpcId ?? '–' }]} />
        </div>
      );
    case 'nat-gateways':
      return (
        <div className="aws-page">
          <Header title="NAT gateways" count={nats.length} description="A NAT gateway is billed by the hour while it exists, plus data processed." />
          <CallError p={p} k="nats" what="NAT gateways" />
          <Table label="NAT gateways" items={nats} rowKey={(n) => n.NatGatewayId} columns={[{ header: 'Name', cell: (n) => nameOr(n.Tags) }, { header: 'NAT gateway ID', cell: (n) => n.NatGatewayId, text: (n) => n.NatGatewayId }, { header: 'State', cell: (n) => <Status value={n.State} /> }, { header: 'Primary public IPv4 address', cell: (n) => n.NatGatewayAddresses[0]?.PublicIp ?? '–' }, { header: 'Subnet', cell: (n) => n.SubnetId }, { header: 'VPC', cell: (n) => n.VpcId }]} />
        </div>
      );
    default: {
      const sgs = (res<{ SecurityGroups: unknown[] }>(p, 'securityGroups')?.SecurityGroups ?? []).length;
      const items: [string, number, string][] = [
        ['VPCs', vpcs.length, '/vpc/vpcs'],
        ['Subnets', subnets.length, '/vpc/subnets'],
        ['Route tables', rts.length, '/vpc/route-tables'],
        ['Internet gateways', igws.length, '/vpc/internet-gateways'],
        ['NAT gateways', nats.filter((n) => n.State !== 'deleted').length, '/vpc/nat-gateways'],
        ['Security groups', sgs, '/ec2/security-groups'],
      ];
      return (
        <div className="aws-page">
          <Header title="VPC dashboard" />
          <CallError p={p} k="vpcs" what="VPCs" />
          <Container title={`Resources by Region: ${p.regions.find((r) => r.id === p.region)?.name ?? p.region}`}>
            <div className="aws-resource-grid">
              {items.map(([label, n, to]) => (
                <A key={label} to={to} ctx={ctx}>
                  <span>{label}</span>
                  <strong>{n}</strong>
                </A>
              ))}
            </div>
          </Container>
        </div>
      );
    }
  }
}
