/** The Crossplane controllers in the cluster's tick loop: packages, XRDs, claims, composites, managed resources. */
import { parse as parseYaml } from 'yaml';
import { DEFAULT_KEY } from '../aws/api';
import { emit, getObj, listObjs, parseIso, putObj } from '../kube/cluster';
import { registerController, registerKindSource } from '../kube/extensions';
import { reconcile } from '../kube/controllers';
import { registerTick } from '../registry';
import { admit } from '../kube/manifest';
import type { KObj, KubeState } from '../kube/types';
import type { SimState } from '../state';
import { isTrue, PACKAGES, packageOf, setCondition } from './common';
import { claimController, compositeController, syncXrdKinds, xrdController } from './compose';
import { crossplaneInstalled, installCrossplane, MANAGED_KINDS, registerCrossplaneKinds } from './kinds';
import { reconcileManaged } from './managed';

const SEC = 1000;

function crossplaneUp(ks: KubeState): boolean {
  return (getObj(ks, 'Deployment', 'crossplane-system', 'crossplane')?.status?.readyReplicas ?? 0) > 0;
}

/** Providers and Functions: pulled, installed, then healthy; providers bring their CRDs (and dependencies). */
function packageController(ks: KubeState, now: number): void {
  for (const kind of ['Provider', 'Function']) {
    for (const pkg of listObjs(ks, kind)) {
      const ref = packageOf(pkg.spec.package);
      const info = ref ? PACKAGES[ref.repo] : undefined;
      const age = now - parseIso(pkg.metadata.creationTimestamp);
      if (!info || info.kind !== kind || !ref?.tag) {
        setCondition(pkg, now, 'Installed', 'False', 'UnpackPackage', `cannot unpack package: failed to fetch package digest from remote: GET https://${(ref?.repo ?? '').split('/')[0]}/v2/${(ref?.repo ?? '').split('/').slice(1).join('/')}/manifests/${ref?.tag || 'latest'}: MANIFEST_UNKNOWN: manifest unknown`);
        setCondition(pkg, now, 'Healthy', 'Unknown', 'UnknownPackageRevisionHealth');
        continue;
      }
      if (age < 5 * SEC) continue;
      if (!isTrue(pkg, 'Installed')) {
        setCondition(pkg, now, 'Installed', 'True', 'ActivePackageRevision');
        setCondition(pkg, now, 'Healthy', 'Unknown', 'UnknownPackageRevisionHealth');
        pkg.status.currentIdentifier = pkg.spec.package;
        pkg.status.currentRevision = `${pkg.metadata.name}-${(pkg.metadata.uid ?? '').slice(0, 12)}`;
        if (info.dependsOn && !listObjs(ks, 'Provider').some((p) => packageOf(p.spec.package)?.repo === packageOf(info.dependsOn!.package)?.repo)) {
          const r = admit(ks, { apiVersion: 'pkg.crossplane.io/v1', kind: 'Provider', metadata: { name: info.dependsOn.name }, spec: { package: info.dependsOn.package } }, now, { source: 'dependency', mode: 'apply' });
          putObj(ks, r.obj);
        }
      }
      if (age >= 15 * SEC && !isTrue(pkg, 'Healthy')) {
        setCondition(pkg, now, 'Healthy', 'True', 'HealthyPackageRevision');
        ks.crds = [...new Set([...(ks.crds ?? []), ...info.crds])];
        emit(ks, now, pkg, 'Normal', 'InstallPackageRevision', 'Successfully installed package revision', `packages/${kind.toLowerCase()}.pkg.crossplane.io`);
      }
    }
  }
}

function providerHealthy(ks: KubeState, kind: string): boolean {
  const crd = kind === 'Bucket' ? 'buckets.s3.aws.upbound.io' : 'bucketversionings.s3.aws.upbound.io';
  return (ks.crds ?? []).includes(crd);
}

export function crossplaneController(host: SimState, ks: KubeState, now: number): void {
  if (!crossplaneInstalled(ks) || !crossplaneUp(ks)) return;
  packageController(ks, now);
  xrdController(ks, now);
  claimController(ks, now);
  compositeController(ks, now);
  for (const kind of MANAGED_KINDS) {
    if (!providerHealthy(ks, kind)) continue;
    for (const mr of listObjs(ks, kind)) reconcileManaged(host, ks, now, mr as KObj);
  }
}

let wired = false;

export function wireCrossplane(): void {
  if (wired) return;
  wired = true;
  registerCrossplaneKinds();
  registerKindSource(syncXrdKinds);
  registerController(crossplaneController);
  // Crossplane keeps reconciling between kubectl commands (the aws CLI sees drift being repaired).
  registerTick((state) => {
    const host = state.context?.host ?? state;
    if (host.kube && crossplaneInstalled(host.kube)) reconcile(host);
  });
}

const b64 = (s: string) => btoa(s);

/** A ready platform: provider-aws-s3, function-patch-and-transform, credentials and the default ProviderConfig. */
export function installPlatformBasics(ks: KubeState, now: number, creds = `[default]\naws_access_key_id = ${DEFAULT_KEY.id}\naws_secret_access_key = ${DEFAULT_KEY.secret}\n`): void {
  const docs = [
    'apiVersion: pkg.crossplane.io/v1\nkind: Provider\nmetadata:\n  name: provider-aws-s3\nspec:\n  package: xpkg.upbound.io/upbound/provider-aws-s3:v1.16.0\n',
    'apiVersion: pkg.crossplane.io/v1\nkind: Function\nmetadata:\n  name: function-patch-and-transform\nspec:\n  package: xpkg.upbound.io/crossplane-contrib/function-patch-and-transform:v0.7.0\n',
    `apiVersion: v1\nkind: Secret\nmetadata:\n  name: aws-secret\n  namespace: crossplane-system\ntype: Opaque\ndata:\n  credentials: ${b64(creds)}\n`,
  ];
  for (const text of docs) {
    const r = admit(ks, parseYaml(text), now, { source: 'platform', mode: 'apply' });
    if (r.action === 'created') putObj(ks, r.obj);
  }
}

export const PROVIDER_CONFIG = 'apiVersion: aws.upbound.io/v1beta1\nkind: ProviderConfig\nmetadata:\n  name: default\nspec:\n  credentials:\n    source: Secret\n    secretRef:\n      namespace: crossplane-system\n      name: aws-secret\n      key: credentials\n';

export { installCrossplane };
