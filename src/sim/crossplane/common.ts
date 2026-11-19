/** Shared Crossplane helpers: conditions, field paths, the package catalog. */
import { iso } from '../kube/cluster';
import type { J, KObj } from '../kube/types';

export const CROSSPLANE_VERSION = 'v1.18.0';

/** Set a status condition, keeping lastTransitionTime when the status doesn't change. */
export function setCondition(o: KObj, now: number, type: string, status: 'True' | 'False' | 'Unknown', reason: string, message?: string): void {
  o.status ??= {};
  const conds: J[] = (o.status.conditions ??= []);
  const old = conds.find((c) => c.type === type);
  const next: J = { type, status, reason, lastTransitionTime: old && old.status === status ? old.lastTransitionTime : iso(now), ...(message ? { message } : {}) };
  if (old) {
    Object.assign(old, next);
    if (!message) delete old.message;
  } else conds.push(next);
}

export function condition(o: KObj | undefined, type: string): J | undefined {
  return (o?.status?.conditions ?? []).find((c: J) => c.type === type);
}

export const isTrue = (o: KObj | undefined, type: string) => condition(o, type)?.status === 'True';

/** "spec.parameters.size" / "metadata.annotations[crossplane.io/external-name]" / "spec.tags[0]" → value. */
export function splitPath(path: string): string[] {
  const out: string[] = [];
  for (const m of path.matchAll(/([^.[\]]+)|\[([^\]]+)\]/g)) out.push((m[1] ?? m[2]).replace(/^["']|["']$/g, ''));
  return out;
}

export function getPath(obj: J, path: string): unknown {
  let cur: unknown = obj;
  for (const k of splitPath(path)) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as J)[/^\d+$/.test(k) && Array.isArray(cur) ? Number(k) : k];
  }
  return cur;
}

export function setPath(obj: J, path: string, value: unknown): void {
  const keys = splitPath(path);
  let cur = obj;
  keys.forEach((k, i) => {
    const key: string | number = /^\d+$/.test(k) && Array.isArray(cur) ? Number(k) : k;
    if (i === keys.length - 1) cur[key] = value;
    else {
      if (cur[key] === undefined || cur[key] === null || typeof cur[key] !== 'object') cur[key] = /^\d+$/.test(keys[i + 1]) ? [] : {};
      cur = cur[key];
    }
  });
}

export interface PackageInfo {
  kind: 'Provider' | 'Function';
  /** CRDs the package installs once healthy. */
  crds: string[];
  /** Another provider it depends on (installed automatically). */
  dependsOn?: { name: string; package: string };
}

/** Packages DevOps Quest can "pull" (repository without the tag). */
export const PACKAGES: Record<string, PackageInfo> = {
  'xpkg.upbound.io/upbound/provider-aws-s3': { kind: 'Provider', crds: ['buckets.s3.aws.upbound.io', 'bucketversionings.s3.aws.upbound.io'], dependsOn: { name: 'upbound-provider-family-aws', package: 'xpkg.upbound.io/upbound/provider-family-aws:v1.16.0' } },
  'xpkg.upbound.io/upbound/provider-family-aws': { kind: 'Provider', crds: ['providerconfigs.aws.upbound.io'] },
  'xpkg.upbound.io/crossplane-contrib/function-patch-and-transform': { kind: 'Function', crds: [] },
};

export function packageOf(ref: string | undefined): { repo: string; tag: string } | null {
  if (!ref) return null;
  const m = /^(.+?)(?::([^:/]+))?$/.exec(ref);
  return m ? { repo: m[1], tag: m[2] ?? '' } : null;
}
