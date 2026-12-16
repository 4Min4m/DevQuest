/** `istioctl`: install, version, analyze, proxy-status for the simulated mesh. */
import type { CommandDef } from '../shell/types';
import { clusterOf, getObj, listObjs } from './cluster';
import { advance, reconcile } from './controllers';
import { destinationRuleFor, hasSidecar, injectionEnabled, installIstio, istioInstalled, ISTIO_VERSION, PROFILES, serviceForHost } from './mesh';
import { humanDuration } from './quantity';
import { parseIso } from './cluster';
import type { J, KObj, KubeState } from './types';

const BOAT = `        |\\
        | \\
        |  \\
        |   \\
      /||    \\
     / ||     \\
    /  ||      \\
   /   ||       \\
  /    ||        \\
 /     ||         \\
/______||__________\\
____________________
  \\__       _____/
     \\_____/
`;

const HELP = `Istio configuration command line utility for service operators to
debug and diagnose their Istio mesh.

Usage:
  istioctl [command]

Available Commands (simulated):
  analyze        Analyze Istio configuration and print validation messages
  install        Applies an Istio manifest, installing or reconfiguring Istio on a cluster.
  proxy-status   Retrieves the synchronization status of each Envoy in the mesh
  version        Prints out build version information
`;

interface Issue {
  level: 'Error' | 'Warning' | 'Info';
  code: string;
  resource: string;
  message: string;
}

/** The analyzers Opsipelago implements (a subset of `istioctl analyze`). */
export function analyze(ks: KubeState, namespaces: string[]): Issue[] {
  const issues: Issue[] = [];
  for (const ns of namespaces) {
    const nsObj = getObj(ks, 'Namespace', undefined, ns);
    const label = nsObj?.metadata.labels?.['istio-injection'];
    if (!label && !['kube-system', 'kube-public', 'kube-node-lease', 'local-path-storage'].includes(ns)) {
      issues.push({ level: 'Info', code: 'IST0102', resource: `Namespace ${ns}`, message: `The namespace is not enabled for Istio injection. Run 'kubectl label namespace ${ns} istio-injection=enabled' to enable it, or 'kubectl label namespace ${ns} istio-injection=disabled' to explicitly mark it as not needing injection.` });
    }
    if (injectionEnabled(ks, ns)) {
      for (const p of listObjs(ks, 'Pod', ns)) {
        if (p.metadata.deletionTimestamp || hasSidecar(p) || (p.spec.restartPolicy ?? 'Always') !== 'Always') continue;
        if ((p.metadata.labels?.['sidecar.istio.io/inject'] ?? p.metadata.annotations?.['sidecar.istio.io/inject']) === 'false') continue;
        issues.push({ level: 'Warning', code: 'IST0103', resource: `Pod ${ns}/${p.metadata.name}`, message: `The pod ${ns}/${p.metadata.name} is missing the Istio proxy. This can often be resolved by restarting or redeploying the workload.` });
      }
    }
    for (const vs of listObjs(ks, 'VirtualService', ns)) {
      for (const r of vs.spec.http ?? []) {
        for (const d of r.route ?? []) {
          const host = d.destination?.host;
          if (!host) continue;
          const svc = serviceForHost(ks, host, ns);
          const where = `VirtualService ${ns}/${vs.metadata.name}`;
          if (!svc) {
            issues.push({ level: 'Error', code: 'IST0101', resource: where, message: `Referenced host not found: "${host}"` });
            continue;
          }
          if (d.destination.subset && !(destinationRuleFor(ks, svc)?.spec.subsets ?? []).some((s: J) => s.name === d.destination.subset)) {
            issues.push({ level: 'Error', code: 'IST0101', resource: where, message: `Referenced host+subset in destinationrule not found: "${host}+${d.destination.subset}"` });
          }
        }
      }
    }
    for (const dr of listObjs(ks, 'DestinationRule', ns)) {
      const svc = serviceForHost(ks, dr.spec.host ?? '', ns);
      if (!svc) continue;
      for (const sub of dr.spec.subsets ?? []) {
        const any = listObjs(ks, 'Pod', svc.metadata.namespace).some((p) => Object.entries(svc.spec.selector ?? {}).every(([k, v]) => p.metadata.labels?.[k] === v) && Object.entries(sub.labels ?? {}).every(([k, v]) => p.metadata.labels?.[k] === v));
        if (!any) issues.push({ level: 'Warning', code: 'IST0173', resource: `DestinationRule ${ns}/${dr.metadata.name}`, message: `The Subset ${sub.name} defined in the DestinationRule does not select any pods.` });
      }
    }
  }
  const rank = { Error: 0, Warning: 1, Info: 2 };
  return issues.sort((a, b) => rank[a.level] - rank[b.level]);
}

function flagValue(args: string[], ...names: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    for (const n of names) {
      if (args[i] === n) return args[i + 1];
      if (args[i].startsWith(n + '=')) return args[i].slice(n.length + 1);
    }
  }
  return undefined;
}

function proxies(ks: KubeState): KObj[] {
  return listObjs(ks, 'Pod').filter((p) => !p.metadata.deletionTimestamp && p.status?.phase === 'Running' && (hasSidecar(p) || /^istio-(ingress|egress)gateway-/.test(p.metadata.name)));
}

export const istioctl: CommandDef = {
  name: 'istioctl',
  summary: 'configure and debug the (simulated) Istio service mesh',
  run(ctx) {
    const [sub, ...args] = ctx.args;
    if (!sub || sub === 'help' || sub === '--help' || sub === '-h') {
      ctx.out(HELP);
      return 0;
    }
    const host = ctx.state.context?.host ?? ctx.state;
    const ks = clusterOf(host);
    reconcile(host);
    switch (sub) {
      case 'version': {
        if (args.includes('--remote=false') || args.includes('--short')) {
          ctx.out(`${ISTIO_VERSION}\n`);
          return 0;
        }
        if (!istioInstalled(ks)) {
          ctx.out(`Istio is not present in the cluster: no running Istio pods in namespace "istio-system"\nclient version: ${ISTIO_VERSION}\n`);
          return 0;
        }
        ctx.out(`client version: ${ISTIO_VERSION}\ncontrol plane version: ${ISTIO_VERSION}\ndata plane version: ${ISTIO_VERSION} (${proxies(ks).length} proxies)\n`);
        return 0;
      }
      case 'install': {
        const set = flagValue(args, '--set', '-s');
        const profile = set?.startsWith('profile=') ? set.slice(8) : flagValue(args, '--profile') ?? 'default';
        if (!PROFILES[profile]) {
          ctx.err(`Error: generate config: could not read profile "${profile}": profile does not exist\n`);
          return 1;
        }
        if (!args.includes('-y') && !args.includes('--skip-confirmation')) {
          ctx.out(`This will install the Istio ${ISTIO_VERSION} profile "${profile}" into the cluster. Proceed? (y/N) `);
          ctx.note('opsipelago: istioctl cannot read an answer here — run it again with -y.\n');
          ctx.err('Cancelled.\n');
          return 1;
        }
        installIstio(ks, host.clock, profile);
        advance(host, 25_000);
        const parts = PROFILES[profile];
        ctx.out(BOAT + '\n✔ Istio core installed ⛵️\n✔ Istiod installed 🧠\n' + (parts.includes('egress') ? '✔ Egress gateways installed 🛫\n' : '') + (parts.includes('ingress') ? '✔ Ingress gateways installed 🛬\n' : '') + '✔ Installation complete\n');
        return 0;
      }
      case 'analyze': {
        const all = args.includes('-A') || args.includes('--all-namespaces');
        const ns = flagValue(args, '-n', '--namespace') ?? ks.namespace;
        const namespaces = all ? listObjs(ks, 'Namespace').map((n) => n.metadata.name).filter((n) => n !== 'istio-system') : [ns];
        const issues = analyze(ks, namespaces);
        const what = all ? 'all namespaces' : `namespace: ${ns}`;
        if (!issues.length) {
          ctx.err(`✔ No validation issues found when analyzing ${what}.\n`);
          return 0;
        }
        for (const i of issues) ctx.out(`${i.level} [${i.code}] (${i.resource}) ${i.message}\n`);
        if (issues.some((i) => i.level === 'Error')) {
          ctx.err(`Error: Analyzers found issues when analyzing ${what}.\nSee https://istio.io/v1.24/docs/reference/config/analysis for more information about causing any of these issues.\n`);
          return 79;
        }
        return 0;
      }
      case 'proxy-status':
      case 'ps': {
        if (!istioInstalled(ks)) {
          ctx.err('Error: unable to find any Istiod instances\n');
          return 1;
        }
        const istiod = listObjs(ks, 'Pod', 'istio-system').find((p) => p.metadata.name.startsWith('istiod-'))?.metadata.name ?? 'istiod';
        const rows = proxies(ks).map((p) => {
          const since = humanDuration(host.clock - parseIso(p.status?.startTime ?? p.metadata.creationTimestamp));
          const s = `SYNCED (${since})`;
          return [`${p.metadata.name}.${p.metadata.namespace}`, 'Kubernetes', s, s, s, s, 'IGNORED', istiod, ISTIO_VERSION];
        });
        const all = [['NAME', 'CLUSTER', 'CDS', 'LDS', 'EDS', 'RDS', 'ECDS', 'ISTIOD', 'VERSION'], ...rows];
        const w = all[0].map((_, i) => Math.max(...all.map((r) => r[i].length)) + 5);
        ctx.out(all.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(w[i]))).join('').trimEnd() + '\n').join(''));
        return 0;
      }
      default:
        ctx.err(`opsipelago: istioctl ${sub} is not simulated (try install, version, analyze, proxy-status)\n`);
        return 1;
    }
  },
};
