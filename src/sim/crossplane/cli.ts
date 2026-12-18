/** The `crossplane` CLI: `crossplane beta trace` (the resource tree with status) and `--version`. */
import { clusterOf, getObj, resourceFor } from '../kube/cluster';
import { reconcile } from '../kube/controllers';
import { syncKinds } from '../kube/extensions';
import type { J, KObj, KubeState } from '../kube/types';
import type { CommandDef } from '../shell/types';
import { condition, CROSSPLANE_VERSION } from './common';

function children(ks: KubeState, o: KObj): KObj[] {
  if (o.spec?.resourceRef) {
    const r = o.spec.resourceRef;
    const xr = getObj(ks, r.kind, undefined, r.name);
    return xr ? [xr] : [];
  }
  return ((o.spec?.resourceRefs ?? []) as J[]).map((r) => getObj(ks, r.kind, undefined, r.name)).filter((x): x is KObj => !!x);
}

function statusText(o: KObj): string {
  const synced = condition(o, 'Synced');
  if (synced?.status === 'False') return `${synced.reason}: ${synced.message ?? ''}`.trim();
  if (o.metadata.deletionTimestamp) return 'Deleting';
  const ready = condition(o, 'Ready');
  if (!ready) return synced ? synced.reason : 'Creating';
  return ready.message ? `${ready.reason}: ${ready.message}` : ready.reason;
}

export const crossplaneCli: CommandDef = {
  name: 'crossplane',
  summary: 'the Crossplane CLI (beta trace)',
  run(ctx) {
    const args = ctx.args;
    if (args[0] === '--version' || args[0] === 'version') {
      ctx.out(`Client Version: ${CROSSPLANE_VERSION}\n`);
      return 0;
    }
    if (args[0] !== 'beta' || args[1] !== 'trace') {
      if (!args.length || args[0] === '--help') {
        ctx.out('Usage: crossplane <command>\n\nCommands (simulated):\n  beta trace <resource> [<name>]    Trace a Crossplane resource to get a detailed output of its relationships.\n  version                           Print the client and server version information for the current context.\n');
        return 0;
      }
      ctx.err(`opsipelago: crossplane ${args.slice(0, 2).join(' ')} is not simulated (try crossplane beta trace)\n`);
      return 1;
    }
    const rest = args.slice(2);
    let ns = 'default';
    const pos: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '-n' || rest[i] === '--namespace') ns = rest[++i];
      else if (rest[i].startsWith('--namespace=')) ns = rest[i].slice(12);
      else if (rest[i].startsWith('-')) {
        ctx.err(`opsipelago: crossplane beta trace ${rest[i]} is not simulated\n`);
        return 1;
      } else pos.push(rest[i]);
    }
    let [type, name] = pos;
    if (type?.includes('/')) [type, name] = type.split('/');
    if (!type || !name) {
      ctx.err('crossplane: error: expected "<resource> <name>"\n');
      return 1;
    }
    const host = ctx.state.context?.host ?? ctx.state;
    const ks = clusterOf(host);
    reconcile(host);
    syncKinds(ks);
    const res = resourceFor(type);
    if (!res || (res.crd && !(ks.crds ?? []).includes(res.crd))) {
      ctx.err(`crossplane: error: cannot get mapping for resource: no matches for kind "${type}" in group ""\n`);
      return 1;
    }
    const root = getObj(ks, res.kind, res.namespaced ? ns : undefined, name);
    if (!root) {
      ctx.err(`crossplane: error: cannot get requested resource: ${res.plural}.${res.apiVersion.split('/')[0]} "${name}" not found\n`);
      return 1;
    }
    const rows: string[][] = [['NAME', 'SYNCED', 'READY', 'STATUS']];
    const walk = (o: KObj, prefix: string, childPrefix: string) => {
      const label = `${prefix}${o.kind}/${o.metadata.name}${o.metadata.namespace ? ` (${o.metadata.namespace})` : ''}`;
      rows.push([label, condition(o, 'Synced')?.status ?? '-', condition(o, 'Ready')?.status ?? '-', statusText(o)]);
      const kids = children(ks, o);
      kids.forEach((k, i) => {
        const last = i === kids.length - 1;
        walk(k, childPrefix + (last ? '└─ ' : '├─ '), childPrefix + (last ? '   ' : '│  '));
      });
    };
    walk(root, '', '');
    const w = [0, 1, 2].map((i) => Math.max(...rows.map((r) => [...r[i]].length)) + 3);
    ctx.out(rows.map((r) => r.map((c, i) => (i === 3 ? c : c + ' '.repeat(w[i] - [...c].length))).join('').trimEnd() + '\n').join(''));
    return 0;
  },
};
