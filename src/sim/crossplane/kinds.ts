/** Crossplane's resource kinds (core, packages, the AWS S3 provider), their printers and admission rules. */
import { parse as parseYaml } from 'yaml';
import { putObj } from '../kube/cluster';
import { registerKind, type KindExt } from '../kube/extensions';
import { admit } from '../kube/manifest';
import type { J, KObj, KubeState } from '../kube/types';
import { condition, CROSSPLANE_VERSION } from './common';

const status = (o: KObj, type: string) => condition(o, type)?.status ?? '';

/** SYNCED / READY columns every Crossplane resource prints. */
export function crossplaneColumns(extra: (o: KObj) => [string, string][]): KindExt['columns'] {
  return (objs, age) => {
    const heads = objs.length ? extra(objs[0]).map(([h]) => h) : extra({ apiVersion: '', kind: '', metadata: { name: '' }, spec: {} } as KObj).map(([h]) => h);
    return { head: ['NAME', 'SYNCED', 'READY', ...heads, 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, status(o, 'Synced'), status(o, 'Ready'), ...extra(o).map(([, v]) => v), age(o)] })) };
  };
}

const managedColumns = crossplaneColumns((o) => [['EXTERNAL-NAME', o.metadata.annotations?.['crossplane.io/external-name'] ?? '']]);

const packageColumns: KindExt['columns'] = (objs, age) => ({
  head: ['NAME', 'INSTALLED', 'HEALTHY', 'PACKAGE', 'AGE'],
  rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, status(o, 'Installed'), status(o, 'Healthy'), o.spec.package ?? '', age(o)] })),
});

function requireRegion(o: J): string[] {
  return o.spec?.forProvider?.region ? [] : ['spec.forProvider.region: Required value'];
}

export const CORE_CRDS = ['compositeresourcedefinitions.apiextensions.crossplane.io', 'compositions.apiextensions.crossplane.io', 'providers.pkg.crossplane.io', 'functions.pkg.crossplane.io'];

let registered = false;

export function registerCrossplaneKinds(): void {
  if (registered) return;
  registered = true;
  registerKind({
    info: { kind: 'CompositeResourceDefinition', plural: 'compositeresourcedefinitions', singular: 'compositeresourcedefinition', short: ['xrd', 'xrds'], apiVersion: 'apiextensions.crossplane.io/v1', namespaced: false, crd: CORE_CRDS[0] },
    columns: (objs, age) => ({ head: ['NAME', 'ESTABLISHED', 'OFFERED', 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, status(o, 'Established'), status(o, 'Offered'), age(o)] })) }),
    validate: (o) => {
      const s = o.spec ?? {};
      const errs: string[] = [];
      if (!s.group) errs.push('spec.group: Required value');
      if (!s.names?.kind || !s.names?.plural) errs.push('spec.names: Required value');
      if (!(s.versions ?? []).length) errs.push('spec.versions: Required value');
      if (s.group && s.names?.plural && o.metadata.name !== `${s.names.plural}.${s.group}`) errs.push(`metadata.name: Invalid value: "${o.metadata.name}": must be spec.names.plural+"."+spec.group`);
      if (s.claimNames && s.claimNames.kind === s.names?.kind) errs.push('spec.claimNames.kind: Invalid value: "' + s.claimNames.kind + '": must differ from spec.names.kind');
      return errs;
    },
  });
  registerKind({
    info: { kind: 'Composition', plural: 'compositions', singular: 'composition', short: ['comp'], apiVersion: 'apiextensions.crossplane.io/v1', namespaced: false, crd: CORE_CRDS[1] },
    columns: (objs, age) => ({ head: ['NAME', 'XR-KIND', 'XR-APIVERSION', 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, o.spec.compositeTypeRef?.kind ?? '', o.spec.compositeTypeRef?.apiVersion ?? '', age(o)] })) }),
    validate: (o) => {
      const s = o.spec ?? {};
      const errs: string[] = [];
      if (!s.compositeTypeRef?.apiVersion || !s.compositeTypeRef?.kind) errs.push('spec.compositeTypeRef: Required value');
      if (s.mode === 'Pipeline' && !(s.pipeline ?? []).length) errs.push('spec.pipeline: Required value: an array of pipeline steps is required in Pipeline mode');
      if (s.mode !== undefined && !['Pipeline', 'Resources'].includes(s.mode)) errs.push(`spec.mode: Unsupported value: "${s.mode}": supported values: "Resources", "Pipeline"`);
      return errs;
    },
  });
  registerKind({ info: { kind: 'Provider', plural: 'providers', singular: 'provider', short: [], apiVersion: 'pkg.crossplane.io/v1', namespaced: false, crd: CORE_CRDS[2] }, columns: packageColumns, validate: (o) => (o.spec?.package ? [] : ['spec.package: Required value']) });
  registerKind({ info: { kind: 'Function', plural: 'functions', singular: 'function', short: [], apiVersion: 'pkg.crossplane.io/v1', namespaced: false, crd: CORE_CRDS[3] }, altVersions: ['pkg.crossplane.io/v1beta1'], columns: packageColumns, validate: (o) => (o.spec?.package ? [] : ['spec.package: Required value']) });
  registerKind({
    info: { kind: 'ProviderConfig', plural: 'providerconfigs', singular: 'providerconfig', short: [], apiVersion: 'aws.upbound.io/v1beta1', namespaced: false, crd: 'providerconfigs.aws.upbound.io' },
    columns: (objs, age) => ({ head: ['NAME', 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, age(o)] })) }),
    validate: (o) => (o.spec?.credentials?.source ? [] : ['spec.credentials.source: Required value']),
  });
  registerKind({ info: { kind: 'Bucket', plural: 'buckets', singular: 'bucket', short: [], apiVersion: 's3.aws.upbound.io/v1beta1', namespaced: false, crd: 'buckets.s3.aws.upbound.io' }, altVersions: ['s3.aws.upbound.io/v1beta2'], columns: managedColumns, validate: requireRegion });
  registerKind({ info: { kind: 'BucketVersioning', plural: 'bucketversionings', singular: 'bucketversioning', short: [], apiVersion: 's3.aws.upbound.io/v1beta1', namespaced: false, crd: 'bucketversionings.s3.aws.upbound.io' }, columns: managedColumns, validate: requireRegion });
}

export const MANAGED_KINDS = ['Bucket', 'BucketVersioning'];

const deployment = (name: string, image: string) => `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${name}
  namespace: crossplane-system
  labels: {app: ${name}, release: crossplane}
spec:
  replicas: 1
  selector:
    matchLabels: {app: ${name}}
  template:
    metadata:
      labels: {app: ${name}, release: crossplane}
    spec:
      containers:
      - name: ${name === 'crossplane' ? 'universal-crossplane' : name}
        image: ${image}
`;

const IMAGE = `xpkg.upbound.io/crossplane/crossplane:${CROSSPLANE_VERSION}`;

/** Install Crossplane (helm install crossplane crossplane-stable/crossplane -n crossplane-system). */
export function installCrossplane(ks: KubeState, now: number): void {
  registerCrossplaneKinds();
  ks.crds = [...new Set([...(ks.crds ?? []), ...CORE_CRDS])];
  ks.images[IMAGE] = { listen: [8080], logs: ['{"level":"info","ts":"2026-11-03T09:00:00Z","logger":"crossplane","msg":"Starting","version":"' + CROSSPLANE_VERSION + '"}'], memMi: 60, cpuM: 4 };
  for (const text of ['apiVersion: v1\nkind: Namespace\nmetadata:\n  name: crossplane-system\n', deployment('crossplane', IMAGE), deployment('crossplane-rbac-manager', IMAGE)]) {
    const r = admit(ks, parseYaml(text), now, { source: 'crossplane', mode: 'apply' });
    if (r.action === 'created') putObj(ks, r.obj);
  }
}

export function crossplaneInstalled(ks: KubeState): boolean {
  return (ks.crds ?? []).includes(CORE_CRDS[0]);
}
