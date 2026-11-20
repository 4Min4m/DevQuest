import { describe, expect, it } from 'vitest';
import { buildInitialState } from '../game/initialState';
import { withOnlyPacks } from './registry';
import { makeShell } from './testing';
import { ChartView, TopologyView, viewsFor } from './views';

const topo = (state: Parameters<typeof viewsFor>[0], id: string) => (viewsFor(state).find((v) => v.id === id) as TopologyView).build(state);

describe('views of the simulated world', () => {
  it('offers nothing on a plain machine and only loaded packs', () => {
    const t = makeShell();
    expect(viewsFor(t.state)).toEqual([]);
    t.setup('docker run -d --name web -p 8080:80 nginx');
    expect(viewsFor(t.state).map((v) => v.id)).toEqual(['docker']);
    expect(withOnlyPacks([], () => viewsFor(t.state))).toEqual([]);
  });

  it('draws Docker ports, containers, networks and volumes', () => {
    const t = makeShell();
    t.setup('docker network create shop', 'docker volume create data', 'docker run -d --name web -p 8080:80 --network shop nginx', 'docker run -d --name db --network shop -v data:/var/lib/postgresql/data -e POSTGRES_PASSWORD=x postgres');
    t.run('docker stop web');
    const [s] = topo(t.state, 'docker');
    expect(s.layers).toEqual(['Published ports', 'Containers', 'Networks & volumes']);
    const node = (label: string) => s.nodes.find((n) => n.label === label);
    expect(node('web')).toMatchObject({ kind: 'container', status: 'off' });
    expect(node('db')).toMatchObject({ kind: 'container', status: 'ok' });
    expect(node('shop')).toMatchObject({ kind: 'network', layer: 2 });
    expect(node('data')).toMatchObject({ kind: 'volume' });
    expect(node(':8080')).toMatchObject({ detail: '→ 80/tcp' });
    // The unused default bridge is not drawn.
    expect(node('bridge')).toBeUndefined();
    expect(s.edges).toHaveLength(4);
  });

  it('draws a namespace: ingress, services, pods and their workloads, with health', () => {
    const t = makeShell();
    t.setup('kubectl create deployment web --image=nginx --replicas=2', 'kubectl expose deployment web --port=80', 'kubectl create deployment broken --image=nginx:nope', 'kubectl create service clusterip orphan --tcp=80:80', 'sleep 60', 'kubectl get pods');
    const [s] = topo(t.state, 'kube');
    expect(s.title).toBe('namespace default');
    const byKind = (k: string) => s.nodes.filter((n) => n.kind === k);
    expect(byKind('Deployment').map((n) => [n.label, n.status, n.detail])).toEqual([
      ['broken', 'bad', '0/1 ready'],
      ['web', 'ok', '2/2 ready'],
    ]);
    expect(byKind('Pod').filter((n) => n.status === 'ok')).toHaveLength(2);
    expect(byKind('Pod').find((n) => n.label.startsWith('broken'))?.detail).toMatch(/^(ErrImagePull|ImagePullBackOff) · /);
    expect(byKind('Service').map((n) => [n.label, n.status])).toEqual([
      ['orphan', 'bad'],
      ['web', 'ok'],
    ]);
    // The built-in kubernetes Service is left out.
    expect(s.nodes.some((n) => n.label === 'kubernetes')).toBe(false);
    // web Service → 2 pods, every pod → its Deployment.
    expect(s.edges.filter((e) => e.from === 'Service/web')).toHaveLength(2);
    expect(s.edges.filter((e) => e.to === 'Deployment/web')).toHaveLength(2);
  });

  it('draws a VPC with gateways, subnets and instances, and public buckets', () => {
    const state = buildInitialState({ aws: {} });
    const t = makeShell(state);
    t.setup(
      'aws ec2 create-vpc --cidr-block 10.0.0.0/16 --tag-specifications "ResourceType=vpc,Tags=[{Key=Name,Value=shop}]" --query Vpc.VpcId --output text > vpc',
      'aws ec2 create-subnet --vpc-id $(cat vpc) --cidr-block 10.0.1.0/24 --query Subnet.SubnetId --output text > subnet',
      'aws ec2 run-instances --image-id ami-0e86e20dae9224db8 --instance-type t3.micro --subnet-id $(cat subnet) --tag-specifications "ResourceType=instance,Tags=[{Key=Name,Value=api}]" --query "Instances[0].InstanceId" --output text',
      'aws s3 mb s3://dq-assets',
    );
    const sections = topo(t.state, 'aws');
    const vpc = sections.find((s) => s.title.startsWith('VPC shop'));
    expect(vpc?.title).toBe('VPC shop (10.0.0.0/16)');
    expect(vpc?.nodes.find((n) => n.layer === 2)).toMatchObject({ kind: 'private subnet', detail: expect.stringContaining('10.0.1.0/24') });
    expect(vpc?.nodes.find((n) => n.label === 'api')).toMatchObject({ kind: 'instance · t3.micro', detail: expect.stringContaining('no public ports') });
    const s3 = sections.find((s) => s.title === 'S3');
    expect(s3?.nodes).toEqual([{ id: 'dq-assets', kind: 'bucket', label: 'dq-assets', layer: 1, status: undefined, detail: '0 objects · private' }]);
  });

  it('charts a PromQL query over time, with errors and a series limit', () => {
    const state = buildInitialState({
      observability: {
        series: [
          { name: 'up', labels: { job: 'apps', instance: 'checkout:8080' }, type: 'gauge', value: 1 },
          { name: 'up', labels: { job: 'apps', instance: 'payments:8080' }, type: 'gauge', value: 1, phases: [{ from: -600, value: 0 }] },
          { name: 'http_requests_total', labels: { service: 'checkout', status: '200' }, type: 'counter', rate: 40 },
          { name: 'http_requests_total', labels: { service: 'checkout', status: '500' }, type: 'counter', rate: 2 },
          ...['a', 'b', 'c', 'd'].map((service) => ({ name: 'http_request_duration_seconds', labels: { service }, type: 'histogram' as const, rate: 20, latency: { p50: 0.1, p99: 0.9 } })),
        ],
      },
    });
    const chart = viewsFor(state).find((v) => v.id === 'chart') as ChartView;
    expect(chart).toBeDefined();
    const up = chart.range(state, 'up', 900);
    expect(up.error).toBeUndefined();
    expect(up.series.length).toBeGreaterThan(0);
    expect(up.series[0].points.length).toBeGreaterThan(50);
    expect(up.series[0].points.every(([, v]) => v === 0 || v === 1)).toBe(true);
    const end = Math.floor(state.clock / 1000);
    expect(up.series[0].points[up.series[0].points.length - 1][0]).toBe(end);
    expect(chart.range(state, 'sum(rate(http_requests_total[5m]))', 3600).series).toHaveLength(1);
    expect(chart.range(state, 'rate(', 900).error).toBeTruthy();
    expect(chart.range(state, 'http_requests_total[5m]', 900).error).toMatch(/instant vector or a scalar/);
    expect(chart.suggestions(state)[0]).toMatch(/^sum\(rate\(.*_total\[5m\]\)\)$/);
    const many = chart.range(state, 'http_request_duration_seconds_bucket', 900);
    expect(many.series).toHaveLength(8);
    expect(many.hidden).toBeGreaterThan(0);
  });
});
