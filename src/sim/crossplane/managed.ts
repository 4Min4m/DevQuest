/**
 * Managed resources of provider-aws-s3: Bucket and BucketVersioning, reconciled against the mock AWS
 * account through the same API the aws CLI and Terraform use. Errors read like the upjet providers'.
 */
import { AwsError, createBucket, deleteBucket, type Caller } from '../aws/api';
import { emit, getObj, listObjs, removeObj } from '../kube/cluster';
import type { J, KObj, KubeState } from '../kube/types';
import type { SimState } from '../state';
import { isTrue, setCondition } from './common';

const FINALIZER = 'finalizer.managedresource.crossplane.io';
const STATUS: Record<string, number> = { BucketAlreadyExists: 409, BucketAlreadyOwnedByYou: 409, InvalidBucketName: 400, NoSuchBucket: 404, BucketNotEmpty: 409, InvalidAccessKeyId: 403, SignatureDoesNotMatch: 403, AccessDenied: 403 };

export const externalName = (mr: KObj) => mr.metadata.annotations?.['crossplane.io/external-name'] ?? mr.metadata.name;

function decode(b64: string): string {
  try {
    return decodeURIComponent(escape(atob(b64)));
  } catch {
    return '';
  }
}

/** The provider's connection: ProviderConfig → credentials Secret → an AWS caller. */
function connect(host: SimState, ks: KubeState, mr: KObj): { caller: Caller } | { error: string } | { api: AwsError } {
  const pcName = mr.spec.providerConfigRef?.name ?? 'default';
  const pc = getObj(ks, 'ProviderConfig', undefined, pcName);
  const setup = 'connect failed: cannot get terraform setup: ';
  if (!pc) return { error: `${setup}cannot get referenced ProviderConfig: ProviderConfig.aws.upbound.io "${pcName}" not found` };
  const cr = pc.spec.credentials ?? {};
  if (cr.source !== 'Secret') return { error: `${setup}opsipelago: credentials source "${cr.source}" is not simulated (use Secret)` };
  const ref = cr.secretRef ?? {};
  const secret = getObj(ks, 'Secret', ref.namespace, ref.name ?? '');
  if (!secret) return { error: `${setup}cannot get credentials: cannot get credentials secret: Secret "${ref.name}" not found` };
  const raw = secret.data?.[ref.key ?? ''];
  if (raw === undefined) return { error: `${setup}cannot get credentials: cannot get credentials secret: secret "${ref.name}" has no key "${ref.key}"` };
  const ini = decode(raw);
  const field = (k: string) => new RegExp(`^\\s*${k}\\s*=\\s*(\\S+)`, 'm').exec(ini)?.[1];
  const id = field('aws_access_key_id');
  const sec = field('aws_secret_access_key');
  if (!id || !sec) return { error: `${setup}cannot get credentials: failed to retrieve aws credentials from aws config: failed to get shared config profile, default` };
  if (!host.aws) return { error: `${setup}opsipelago: this mission has no AWS account` };
  const key = host.aws.keys[id];
  if (!key || key.status === 'Inactive') return { api: new AwsError('InvalidAccessKeyId', 'The AWS Access Key Id you provided does not exist in our records.') };
  if (key.secret !== sec) return { api: new AwsError('SignatureDoesNotMatch', 'The request signature we calculated does not match the signature you provided. Check your key and signing method.') };
  return { caller: { aws: host.aws, user: key.user, region: mr.spec.forProvider?.region ?? 'us-east-1', state: host } };
}

function apiError(verb: string, what: string, name: string, op: string, e: AwsError): string {
  return `async ${verb} failed: failed to ${verb} the resource: [{0 ${verb === 'create' ? 'creating' : 'deleting'} ${what} (${name}): operation error S3: ${op}, https response error StatusCode: ${STATUS[e.code] ?? 400}, RequestID: 4X2M9KQ8T0ZB7Y3E, api error ${e.code}: ${e.message}  []}]`;
}

function fail(ks: KubeState, now: number, mr: KObj, message: string, event: string): void {
  setCondition(mr, now, 'Synced', 'False', 'ReconcileError', message);
  if (!mr.status.conditions.some((c: J) => c.type === 'Ready')) setCondition(mr, now, 'Ready', 'False', 'Creating');
  emit(ks, now, mr, 'Warning', event, message, `managed/${mr.kind.toLowerCase()}.s3.aws.upbound.io`);
}

function ok(mr: KObj, now: number): void {
  setCondition(mr, now, 'Ready', 'True', 'Available');
  setCondition(mr, now, 'Synced', 'True', 'ReconcileSuccess');
}

/** Resolve BucketVersioning's bucket: forProvider.bucket, bucketRef or bucketSelector. */
function resolveBucket(ks: KubeState, mr: KObj): string | { error: string } {
  const fp = mr.spec.forProvider ?? {};
  if (fp.bucket) return fp.bucket;
  const prefix = 'cannot resolve references: mg.Spec.ForProvider.Bucket: ';
  let target: KObj | undefined;
  if (fp.bucketRef?.name) {
    target = getObj(ks, 'Bucket', undefined, fp.bucketRef.name);
    if (!target) return { error: `${prefix}cannot get referenced resource: Bucket.s3.aws.upbound.io "${fp.bucketRef.name}" not found` };
  } else if (fp.bucketSelector) {
    const sel = fp.bucketSelector;
    const owner = mr.metadata.ownerReferences?.find((r) => r.controller)?.uid;
    target = listObjs(ks, 'Bucket').find((b) => (!sel.matchControllerRef || b.metadata.ownerReferences?.some((r) => r.controller && r.uid === owner)) && Object.entries(sel.matchLabels ?? {}).every(([k, v]) => b.metadata.labels?.[k] === v));
    if (!target) return { error: `${prefix}no resources matched selector` };
  } else return { error: `${prefix}referenced field was empty (referenced resource may not yet be ready)` };
  if (!isTrue(target, 'Ready')) return { error: `${prefix}referenced field was empty (referenced resource may not yet be ready)` };
  return externalName(target);
}

/** Providers poll every managed resource for drift once a minute (the providers' default `--poll=1m`). */
export const POLL_INTERVAL = 60_000;

/**
 * Should the provider look at this resource now? Watch events (a new or changed spec, a deletion)
 * and failed syncs are handled right away; a resource that is in sync is only re-observed when its
 * poll interval has passed, so drift made outside Kubernetes lasts up to a minute.
 */
export function dueForSync(ks: KubeState, now: number, mr: KObj): boolean {
  const last = ks.xpSync?.[mr.metadata.uid ?? mr.metadata.name];
  if (!last || mr.metadata.deletionTimestamp || !isTrue(mr, 'Synced') || !isTrue(mr, 'Ready')) return true;
  return last.spec !== JSON.stringify(mr.spec) || now - last.at >= POLL_INTERVAL;
}

function synced(ks: KubeState, now: number, mr: KObj): void {
  (ks.xpSync ??= {})[mr.metadata.uid ?? mr.metadata.name] = { at: now, spec: JSON.stringify(mr.spec) };
}

export function reconcileManaged(host: SimState, ks: KubeState, now: number, mr: KObj): void {
  if (!dueForSync(ks, now, mr)) return;
  const terminating = !!mr.metadata.deletionTimestamp;
  if (!terminating && !(mr.metadata.finalizers ?? []).includes(FINALIZER)) mr.metadata.finalizers = [...(mr.metadata.finalizers ?? []), FINALIZER];
  const conn = connect(host, ks, mr);
  if ('error' in conn) {
    if (terminating && !mr.metadata.annotations?.['crossplane.io/external-name']) return removeObj(ks, mr);
    return fail(ks, now, mr, conn.error, 'CannotConnectToProvider');
  }
  const fp = mr.spec.forProvider ?? {};
  if (mr.kind === 'Bucket') {
    const name = externalName(mr);
    const what = 'S3 Bucket';
    if (terminating) {
      if (mr.spec.deletionPolicy !== 'Orphan' && host.aws?.buckets[name]) {
        if ('api' in conn) return fail(ks, now, mr, apiError('delete', what, name, 'DeleteBucket', conn.api), 'CannotDeleteExternalResource');
        try {
          deleteBucket(conn.caller, name);
        } catch (e) {
          if (e instanceof AwsError) return fail(ks, now, mr, apiError('delete', what, name, 'DeleteBucket', e), 'CannotDeleteExternalResource');
          throw e;
        }
      }
      return removeObj(ks, mr);
    }
    let b = host.aws?.buckets[name];
    if (!b) {
      if ('api' in conn) return fail(ks, now, mr, apiError('create', what, name, 'CreateBucket', conn.api), 'CannotCreateExternalResource');
      try {
        b = createBucket(conn.caller, name, fp.region);
      } catch (e) {
        if (e instanceof AwsError) return fail(ks, now, mr, apiError('create', what, name, 'CreateBucket', e), 'CannotCreateExternalResource');
        throw e;
      }
      mr.metadata.annotations = { ...(mr.metadata.annotations ?? {}), 'crossplane.io/external-name': name };
      emit(ks, now, mr, 'Normal', 'CreatedExternalResource', 'Successfully requested creation of external resource', 'managed/bucket.s3.aws.upbound.io');
    }
    const tags = { ...(fp.tags ?? {}), 'crossplane-kind': 'bucket.s3.aws.upbound.io', 'crossplane-name': mr.metadata.name, 'crossplane-providerconfig': mr.spec.providerConfigRef?.name ?? 'default' };
    if (JSON.stringify(b.tags ?? {}) !== JSON.stringify(tags)) b.tags = tags;
    mr.status.atProvider = { arn: `arn:aws:s3:::${name}`, bucketDomainName: `${name}.s3.amazonaws.com`, id: name, region: b.region, tags: fp.tags ?? {}, tagsAll: tags };
    synced(ks, now, mr);
    return ok(mr, now);
  }
  if (mr.kind === 'BucketVersioning') {
    const bucket = resolveBucket(ks, mr);
    if (typeof bucket !== 'string') {
      if (terminating) return removeObj(ks, mr);
      return fail(ks, now, mr, bucket.error, 'CannotResolveResourceReferences');
    }
    const b = host.aws?.buckets[bucket];
    if (terminating) {
      if (b && mr.spec.deletionPolicy !== 'Orphan') b.versioning = 'Suspended';
      return removeObj(ks, mr);
    }
    if (!fp.bucket) mr.spec.forProvider = { ...fp, bucket };
    if ('api' in conn) return fail(ks, now, mr, apiError('create', 'S3 Bucket Versioning', bucket, 'PutBucketVersioning', conn.api), 'CannotCreateExternalResource');
    if (!b) return fail(ks, now, mr, apiError('create', 'S3 Bucket Versioning', bucket, 'PutBucketVersioning', new AwsError('NoSuchBucket', 'The specified bucket does not exist')), 'CannotCreateExternalResource');
    const want = fp.versioningConfiguration?.[0]?.status ?? 'Enabled';
    if (b.versioning !== want) b.versioning = want;
    mr.metadata.annotations = { ...(mr.metadata.annotations ?? {}), 'crossplane.io/external-name': bucket };
    mr.status.atProvider = { id: bucket, versioningConfiguration: [{ status: want }] };
    synced(ks, now, mr);
    return ok(mr, now);
  }
}
