/** cert-manager on the simulated cluster: wiring of the kinds and controllers into the kube core. */
import { getObj } from '../kube/cluster';
import { reconcile } from '../kube/controllers';
import { registerController } from '../kube/extensions';
import type { KObj, KubeState } from '../kube/types';
import { registerTick } from '../registry';
import type { SimState } from '../state';
import { challengeController, orderController, orderFor } from './acme';
import { certificateController, collect, ingressShim, requestController } from './certificates';
import { CM_NS } from './common';
import { certManagerInstalled, registerCertManagerKinds } from './kinds';
import { findIssuer, issuerController } from './issuers';

function up(ks: KubeState): boolean {
  return (getObj(ks, 'Deployment', CM_NS, 'cert-manager')?.status?.readyReplicas ?? 0) > 0;
}

export function certManagerController(host: SimState, ks: KubeState, now: number): void {
  if (!certManagerInstalled(ks) || !up(ks)) return;
  issuerController(ks, now);
  ingressShim(ks, now);
  certificateController(ks, now);
  requestController(ks, now, (cr, issuer, req) => orderFor(ks, now, cr, issuer, req));
  orderController(host, ks, now, (o: KObj) => findIssuer(ks, o));
  challengeController(host, ks, now);
  collect(ks);
}

let wired = false;

export function wireCertManager(): void {
  if (wired) return;
  wired = true;
  registerCertManagerKinds();
  registerController(certManagerController);
  // Issuance keeps going between commands (curl sees the new certificate after `sleep`).
  registerTick((state) => {
    const host = state.context?.host ?? state;
    if (host.kube && certManagerInstalled(host.kube)) reconcile(host);
  });
}

export { installCertManager, certManagerInstalled } from './kinds';
export { isrgRootPem, LE_PROD, LE_STAGING } from './issuers';
export { CLUSTER_PUBLIC_IP } from './acme';
