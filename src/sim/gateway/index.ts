/** The Gateway API on the simulated cluster (Envoy Gateway): wiring into the kube core and curl. */
import { registerHttpProvider } from '../net';
import { getObj } from '../kube/cluster';
import { reconcile } from '../kube/controllers';
import { registerController } from '../kube/extensions';
import type { KubeState } from '../kube/types';
import { resolveHost } from '../netsim/resolve';
import { gatewayController } from './controller';
import { gatewayAt, gatewayRequest } from './data';
import { EG_NS, gatewayInstalled, registerGatewayKinds } from './kinds';

function up(ks: KubeState): boolean {
  return (getObj(ks, 'Deployment', EG_NS, 'envoy-gateway')?.status?.readyReplicas ?? 0) > 0;
}

let wired = false;

export function wireGatewayApi(): void {
  if (wired) return;
  wired = true;
  registerGatewayKinds();
  registerController((_host, ks, now) => {
    if (gatewayInstalled(ks) && up(ks)) gatewayController(ks, now);
  });
  // curl from the workstation to a Gateway's address (by IP, --resolve, or a name in /etc/hosts).
  registerHttpProvider((state, req, opts) => {
    if (state.context || !state.kube || !gatewayInstalled(state.kube)) return undefined;
    const ip = req.resolved ?? (/^\d+\.\d+\.\d+\.\d+$/.test(req.host) ? req.host : resolveHost(state, req.host));
    if (!ip?.startsWith('172.18.255.')) return undefined;
    const ks = reconcile(state);
    const gw = gatewayAt(ks, ip);
    if (!gw) return { kind: 'error', code: 28, message: `Failed to connect to ${req.host} port ${req.port} after 133012 ms: Couldn't connect to server` };
    return gatewayRequest(ks, gw, req, { silent: !!opts.silent, client: state, now: state.clock });
  }, -4);
}

export { installGatewayApi, gatewayInstalled } from './kinds';
export { gatewayAt, gatewayRequest } from './data';
