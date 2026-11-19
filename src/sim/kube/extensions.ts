/**
 * Extension points for simulators that live in other packs (Crossplane): extra resource kinds with their
 * printers and validation, kinds that appear at run time (from objects in the cluster), and controllers
 * that join the tick loop. The kube core only calls these hooks; it never imports those simulators.
 */
import { RESOURCES, type ResourceInfo } from './cluster';
import type { J, KObj, KubeState } from './types';
import type { SimState } from '../state';

export interface KindExt {
  info: ResourceInfo;
  /** `kubectl get` columns (NAME first). */
  columns?: (objs: KObj[], age: (o: KObj) => string, wide: boolean) => { head: string[]; rows: { obj: KObj; cells: string[] }[] };
  /** Admission errors ("spec.x: Required value"), checked with access to the cluster. */
  validate?: (o: J, ks: KubeState) => string[];
  /** Fields the kind's schema doesn't know (strict decoding); also a place to apply schema defaults. */
  unknown?: (o: J, ks: KubeState) => string[];
  /** Older API versions also served. */
  altVersions?: string[];
}

const kinds = new Map<string, KindExt>();

export function registerKind(ext: KindExt): void {
  kinds.set(ext.info.kind, ext);
  const i = RESOURCES.findIndex((r) => r.kind === ext.info.kind);
  if (i >= 0) RESOURCES[i] = ext.info;
  else RESOURCES.push(ext.info);
}

export function extKind(kind: string): KindExt | undefined {
  return kinds.get(kind);
}

type KindSource = (ks: KubeState) => void;
const sources: KindSource[] = [];

/** A function that registers kinds defined by objects in the cluster (e.g. Crossplane XRDs). */
export function registerKindSource(fn: KindSource): void {
  if (!sources.includes(fn)) sources.push(fn);
}

export function syncKinds(ks: KubeState): void {
  for (const fn of sources) fn(ks);
}

export type Controller = (host: SimState, ks: KubeState, now: number) => void;
const controllers: Controller[] = [];

export function registerController(fn: Controller): void {
  if (!controllers.includes(fn)) controllers.push(fn);
}

export function runExtensions(host: SimState, ks: KubeState, now: number): void {
  for (const c of controllers) c(host, ks, now);
}
