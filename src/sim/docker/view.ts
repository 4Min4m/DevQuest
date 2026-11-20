import type { SimState } from '../state';
import { section, TopoEdge, TopoNode, TopologyView } from '../views';

/** Host ports → containers → the networks and volumes they use. */
export const dockerView: TopologyView = {
  kind: 'topology',
  id: 'docker',
  title: 'Docker',
  icon: '🐳',
  available: (state: SimState) => (state.docker?.containers.length ?? 0) > 0,
  build(state) {
    const docker = state.docker;
    if (!docker) return [];
    const nodes: TopoNode[] = [];
    const edges: TopoEdge[] = [];
    for (const c of docker.containers) {
      const id = `c:${c.id}`;
      const running = c.status === 'running';
      nodes.push({
        id,
        kind: 'container',
        label: c.name,
        layer: 1,
        status: running ? 'ok' : c.status === 'restarting' ? 'bad' : c.status === 'exited' && c.exitCode !== 0 ? 'bad' : 'off',
        detail: running ? c.image : `${c.image} · ${c.status}${c.status === 'exited' ? ` (${c.exitCode})` : ''}`,
      });
      for (const p of c.ports) {
        const port = `p:${p.hostPort}`;
        if (!nodes.some((n) => n.id === port)) nodes.push({ id: port, kind: 'host port', label: `:${p.hostPort}`, layer: 0, status: running ? 'ok' : 'off', detail: `→ ${p.containerPort}/tcp` });
        edges.push({ from: port, to: id, dashed: !running });
      }
      for (const name of Object.keys(c.networks)) edges.push({ from: id, to: `n:${name}` });
      for (const m of c.mounts) edges.push({ from: id, to: `v:${m.source}` });
    }
    const used = new Set(edges.map((e) => e.to));
    for (const n of docker.networks) {
      if (n.builtin && !used.has(`n:${n.name}`)) continue;
      nodes.push({ id: `n:${n.name}`, kind: 'network', label: n.name, layer: 2, detail: n.driver === 'bridge' ? `${n.subnet}.0/16` : n.driver });
    }
    for (const v of docker.volumes) nodes.push({ id: `v:${v.name}`, kind: 'volume', label: v.anonymous ? v.name.slice(0, 12) : v.name, layer: 2 });
    for (const c of docker.containers) {
      for (const m of c.mounts) {
        if (m.type === 'bind' && !nodes.some((n) => n.id === `v:${m.source}`)) nodes.push({ id: `v:${m.source}`, kind: 'bind mount', label: m.source, layer: 2 });
      }
    }
    return [section('Docker host', ['Published ports', 'Containers', 'Networks & volumes'], nodes, edges)];
  },
};
