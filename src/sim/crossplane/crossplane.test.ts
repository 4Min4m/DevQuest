import { describe, expect, it } from 'vitest';
import { buildInitialState } from '../../game/initialState';
import { createShell } from '../index';
import { Vfs } from '../vfs/vfs';
import { identityOf } from '../shell/identity';

function world(spec: Parameters<typeof buildInitialState>[0]) {
  const sh = createShell(buildInitialState(spec));
  const run = (line: string) => {
    const r = sh.run(line);
    return { out: r.output.filter((c) => c.stream === 'stdout').map((c) => c.text).join(''), err: r.output.filter((c) => c.stream === 'stderr').map((c) => c.text).join(''), code: r.exitCode };
  };
  const write = (path: string, text: string) => new Vfs(sh.state.fs, identityOf(sh.state), () => sh.state.clock).writeFile(path, text);
  return { sh, run, write, state: sh.state };
}

const BUCKET = 'apiVersion: s3.aws.upbound.io/v1beta1\nkind: Bucket\nmetadata:\n  name: acme-team-a-logs\nspec:\n  forProvider:\n    region: us-east-1\n    tags:\n      team: a\n';

export const XRD = `apiVersion: apiextensions.crossplane.io/v1
kind: CompositeResourceDefinition
metadata:
  name: xbuckets.platform.acme.io
spec:
  group: platform.acme.io
  names: {kind: XBucket, plural: xbuckets}
  claimNames: {kind: BucketClaim, plural: bucketclaims}
  versions:
  - name: v1alpha1
    served: true
    referenceable: true
    schema:
      openAPIV3Schema:
        type: object
        properties:
          spec:
            type: object
            properties:
              team: {type: string}
              versioning: {type: boolean, default: true}
              region: {type: string, enum: [us-east-1, eu-west-1], default: us-east-1}
            required: [team]
          status:
            type: object
            properties:
              bucketName: {type: string}
`;
export const COMP = `apiVersion: apiextensions.crossplane.io/v1
kind: Composition
metadata:
  name: xbuckets-aws
spec:
  compositeTypeRef: {apiVersion: platform.acme.io/v1alpha1, kind: XBucket}
  mode: Pipeline
  pipeline:
  - step: patch-and-transform
    functionRef: {name: function-patch-and-transform}
    input:
      apiVersion: pt.fn.crossplane.io/v1beta1
      kind: Resources
      resources:
      - name: bucket
        base:
          apiVersion: s3.aws.upbound.io/v1beta1
          kind: Bucket
          spec:
            forProvider: {region: us-east-1}
        patches:
        - fromFieldPath: spec.region
          toFieldPath: spec.forProvider.region
        - fromFieldPath: spec.team
          toFieldPath: spec.forProvider.tags.team
        - fromFieldPath: spec.claimRef.name
          toFieldPath: metadata.annotations[crossplane.io/external-name]
          transforms:
          - type: string
            string: {type: Format, fmt: "acme-%s"}
        - type: ToCompositeFieldPath
          fromFieldPath: status.atProvider.id
          toFieldPath: status.bucketName
      - name: versioning
        base:
          apiVersion: s3.aws.upbound.io/v1beta1
          kind: BucketVersioning
          spec:
            forProvider:
              region: us-east-1
              bucketSelector: {matchControllerRef: true}
              versioningConfiguration: [{status: Enabled}]
`;
const CLAIM = (extra = '') => `apiVersion: platform.acme.io/v1alpha1\nkind: BucketClaim\nmetadata:\n  name: payments-invoices\n  namespace: payments\nspec:\n  team: payments\n${extra}`;

const NS = 'apiVersion: v1\nkind: Namespace\nmetadata:\n  name: payments\n';
const platform = (extra: Record<string, unknown> = {}) => world({ aws: {}, crossplane: { provider: true, providerConfig: true, manifests: [XRD, COMP].join('---\n'), ...extra }, kubeManifests: NS });

describe('Crossplane packages', () => {
  it('providers install their CRDs and dependencies; unknown packages fail to unpack', () => {
    const w = world({ aws: {}, crossplane: true });
    expect(w.run('kubectl get buckets').err).toBe('error: the server doesn\'t have a resource type "buckets"\n');
    w.write('/home/student/p.yaml', 'apiVersion: pkg.crossplane.io/v1\nkind: Provider\nmetadata:\n  name: provider-aws-s3\nspec:\n  package: xpkg.upbound.io/upbound/provider-aws-s3:v1.16.0\n');
    expect(w.run('kubectl apply -f p.yaml').out).toBe('provider.pkg.crossplane.io/provider-aws-s3 created\n');
    expect(w.run('kubectl get providers').out).toMatch(/provider-aws-s3 +xpkg\.upbound\.io/);
    w.run('sleep 30');
    const list = w.run('kubectl get providers').out;
    expect(list).toMatch(/provider-aws-s3 +True +True +xpkg\.upbound\.io\/upbound\/provider-aws-s3:v1\.16\.0/);
    expect(list).toMatch(/upbound-provider-family-aws +True +True/);
    expect(w.run('kubectl get buckets').err).toBe('No resources found\n');
    w.write('/home/student/q.yaml', 'apiVersion: pkg.crossplane.io/v1\nkind: Provider\nmetadata:\n  name: typo\nspec:\n  package: xpkg.upbound.io/upbound/provider-aws-s4:v1.16.0\n');
    w.run('kubectl apply -f q.yaml; sleep 10');
    expect(w.run('kubectl describe provider typo').out).toMatch(/Reason: +UnpackPackage\n.*\n +Message: +cannot unpack package: failed to fetch package digest from remote: GET https:\/\/xpkg\.upbound\.io\/v2\/upbound\/provider-aws-s4\/manifests\/v1\.16\.0: MANIFEST_UNKNOWN/);
  });
});

describe('managed resources', () => {
  it('a Bucket needs a ProviderConfig, then creates the S3 bucket with tags', () => {
    const w = world({ aws: {}, crossplane: { provider: true } });
    w.write('/home/student/b.yaml', BUCKET);
    w.run('kubectl apply -f b.yaml; sleep 5');
    expect(w.run('kubectl get buckets').out).toMatch(/^NAME +SYNCED +READY +EXTERNAL-NAME +AGE\nacme-team-a-logs +False +False +\d+s\n$/);
    expect(w.run('kubectl describe bucket acme-team-a-logs').out).toMatch(/CannotConnectToProvider .*connect failed: cannot get terraform setup: cannot get referenced ProviderConfig: ProviderConfig\.aws\.upbound\.io "default" not found/);
    w.write('/home/student/pc.yaml', 'apiVersion: aws.upbound.io/v1beta1\nkind: ProviderConfig\nmetadata:\n  name: default\nspec:\n  credentials:\n    source: Secret\n    secretRef:\n      namespace: crossplane-system\n      name: aws-secret\n      key: credentials\n');
    w.run('kubectl apply -f pc.yaml; sleep 3');
    expect(w.run('kubectl get bucket acme-team-a-logs').out).toMatch(/acme-team-a-logs +True +True +acme-team-a-logs/);
    expect(JSON.parse(w.run('aws s3api get-bucket-tagging --bucket acme-team-a-logs').out).TagSet).toContainEqual({ Key: 'team', Value: 'a' });
    expect(w.run('kubectl apply -f b.yaml').out).toBe('bucket.s3.aws.upbound.io/acme-team-a-logs unchanged\n');
  });

  it('repairs drift, honours deletionPolicy and reports AWS errors', () => {
    const w = world({ aws: {}, crossplane: { provider: true, providerConfig: true } });
    w.write('/home/student/b.yaml', BUCKET);
    w.run('kubectl apply -f b.yaml; sleep 3');
    w.run('aws s3 rb s3://acme-team-a-logs');
    // Drift outside Kubernetes lasts until the provider's next poll (1 minute).
    expect(w.run('sleep 2; aws s3 ls').out).not.toMatch(/acme-team-a-logs/);
    expect(w.run('kubectl get bucket acme-team-a-logs').out).toMatch(/acme-team-a-logs +True +True/);
    expect(w.run('sleep 60; aws s3 ls').out).toMatch(/acme-team-a-logs/);
    // A spec change is a watch event: reconciled at once.
    w.run('kubectl patch bucket acme-team-a-logs --type=merge -p \'{"spec":{"forProvider":{"tags":{"team":"b"}}}}\'');
    expect(w.run('sleep 1; aws s3api get-bucket-tagging --bucket acme-team-a-logs').out).toMatch(/"Value": "b"/);
    w.write('/home/student/taken.yaml', BUCKET.replace('acme-team-a-logs', 'logs'));
    w.run('kubectl apply -f taken.yaml; sleep 3');
    expect(w.run('kubectl describe bucket logs').out).toMatch(/async create failed: failed to create the resource: \[\{0 creating S3 Bucket \(logs\): operation error S3: CreateBucket, https response error StatusCode: 409, RequestID: \w+, api error BucketAlreadyExists: The requested bucket name is not available/);
    w.run('kubectl patch bucket acme-team-a-logs --type=merge -p \'{"spec":{"deletionPolicy":"Orphan"}}\'');
    w.run('kubectl delete bucket acme-team-a-logs logs; sleep 3');
    expect(w.run('kubectl get buckets').err).toBe('No resources found\n');
    expect(w.run('aws s3 ls').out).toMatch(/acme-team-a-logs/);
  });

  it('bad credentials surface as the provider error', () => {
    const w = world({ aws: {}, crossplane: { provider: true, providerConfig: true } });
    w.run('kubectl delete secret aws-secret -n crossplane-system');
    w.run("kubectl create secret generic aws-secret -n crossplane-system --from-literal=credentials='[default]\naws_access_key_id = AKIAWRONGKEY000000000\naws_secret_access_key = nope'");
    w.write('/home/student/b.yaml', BUCKET);
    w.run('kubectl apply -f b.yaml; sleep 3');
    expect(w.run('kubectl describe bucket acme-team-a-logs').out).toMatch(/StatusCode: 403, .*api error InvalidAccessKeyId: The AWS Access Key Id you provided does not exist in our records\./);
    expect(w.run('aws s3 ls').out).toBe('');
  });
});

describe('compositions', () => {
  it('a claim becomes an XR and composed resources; trace shows the tree; deleting the claim cleans up AWS', () => {
    const w = platform();
    expect(w.run('kubectl get xrd').out).toMatch(/xbuckets\.platform\.acme\.io +True +True/);
    w.write('/home/student/claim.yaml', CLAIM());
    expect(w.run('kubectl apply -f claim.yaml').out).toBe('bucketclaim.platform.acme.io/payments-invoices created\n');
    w.run('sleep 5');
    expect(w.run('kubectl get bucketclaim -n payments').out).toMatch(/^NAME +SYNCED +READY +CONNECTION-SECRET +AGE\npayments-invoices +True +True +\d+s\n$/);
    expect(w.run('kubectl get xbuckets').out).toMatch(/payments-invoices-\w{5} +True +True +xbuckets-aws/);
    const trace = w.run('crossplane beta trace bucketclaim payments-invoices -n payments').out;
    expect(trace).toMatch(/^NAME +SYNCED +READY +STATUS\nBucketClaim\/payments-invoices \(payments\) +True +True +Available\n└─ XBucket\/payments-invoices-\w{5} +True +True +Available\n   ├─ Bucket\/payments-invoices-\w{5}-\w{5} +True +True +Available\n   └─ BucketVersioning\/payments-invoices-\w{5}-\w{5} +True +True +Available\n$/);
    expect(w.run('kubectl get bucketclaim payments-invoices -n payments -o jsonpath={.status.bucketName}').out).toBe('acme-payments-invoices');
    expect(JSON.parse(w.run('aws s3api get-bucket-versioning --bucket acme-payments-invoices').out)).toEqual({ Status: 'Enabled' });
    w.run('kubectl delete bucketclaim payments-invoices -n payments; sleep 5');
    expect(w.run('aws s3 ls').out).toBe('');
    expect(w.run('kubectl get xbuckets,buckets').err).toBe('No resources found\n');
  });

  it('validates claims against the XRD schema (enum, required, unknown fields, defaults)', () => {
    const w = platform();
    w.write('/home/student/a.yaml', CLAIM('  region: mars-1\n'));
    expect(w.run('kubectl apply -f a.yaml').err).toBe('The BucketClaim "payments-invoices" is invalid: spec.region: Unsupported value: "mars-1": supported values: "us-east-1", "eu-west-1"\n');
    w.write('/home/student/b.yaml', CLAIM().replace('  team: payments\n', '  versioning: false\n'));
    expect(w.run('kubectl apply -f b.yaml').err).toBe('The BucketClaim "payments-invoices" is invalid: spec.team: Required value\n');
    w.write('/home/student/c.yaml', CLAIM('  colour: red\n'));
    expect(w.run('kubectl apply -f c.yaml').err).toMatch(/strict decoding error: unknown field "spec.colour"/);
    w.write('/home/student/d.yaml', CLAIM());
    w.run('kubectl apply -f d.yaml');
    expect(w.run('kubectl get bucketclaim payments-invoices -n payments -o jsonpath={.spec.region}/{.spec.versioning}').out).toBe('us-east-1/true');
  });

  it('XRD names must match; missing functions and compositions are reported', () => {
    const w = world({ aws: {}, crossplane: { provider: true, providerConfig: true }, kubeManifests: NS });
    w.write('/home/student/x.yaml', XRD.replace('name: xbuckets.platform.acme.io', 'name: buckets'));
    expect(w.run('kubectl apply -f x.yaml').err).toMatch(/metadata.name: Invalid value: "buckets": must be spec.names.plural\+"\."\+spec.group/);
    w.write('/home/student/xrd.yaml', XRD);
    w.write('/home/student/claim.yaml', CLAIM());
    w.run('kubectl apply -f xrd.yaml; sleep 1; kubectl apply -f claim.yaml; sleep 2');
    expect(w.run('crossplane beta trace bucketclaim payments-invoices -n payments').out).toMatch(/XBucket\/payments-invoices-\w{5} +False +False +ReconcileError: cannot select Composition: no compatible Compositions found/);
    w.write('/home/student/comp.yaml', COMP.replace('name: function-patch-and-transform', 'name: function-pt'));
    w.run('kubectl apply -f comp.yaml; sleep 2');
    expect(w.run('crossplane beta trace xbucket ' + w.run('kubectl get xbucket -o name').out.trim().split('/')[1]).out).toMatch(/cannot run Composition pipeline step "patch-and-transform": cannot get Function "function-pt"/);
    expect(w.run('crossplane beta trace bucketclaim nope -n payments').err).toMatch(/bucketclaims\.platform\.acme\.io "nope" not found/);
    expect(w.run('crossplane xpkg build').err).toMatch(/not simulated/);
  });
});
