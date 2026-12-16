/**
 * Composition: XRDs define a composite resource kind (cluster-scoped) and a claim kind (namespaced);
 * a claim creates its XR, and the XR's Composition (a function-patch-and-transform pipeline, or the
 * older `mode: Resources`) renders the managed resources, patching fields between them.
 */
import { emit, getObj, listObjs, putObj, removeObj, suffix } from '../kube/cluster';
import { extKind, registerKind } from '../kube/extensions';
import { admit, AdmissionError } from '../kube/manifest';
import type { J, KObj, KubeState } from '../kube/types';
import { condition, getPath, isTrue, PACKAGES, packageOf, setCondition, setPath } from './common';
import { crossplaneColumns as crossplaneColumnsFor } from './kinds';
import { applyDefaults, unknownSchemaFields, validateSchema } from './schema';

/** The served + referenceable version of an XRD, with its schema. */
function versionOf(xrd: KObj): J | undefined {
  const vs: J[] = xrd.spec.versions ?? [];
  return vs.find((v) => v.referenceable) ?? vs.find((v) => v.served) ?? vs[0];
}

const specSchema = (xrd: KObj) => versionOf(xrd)?.schema?.openAPIV3Schema?.properties?.spec;
const statusSchema = (xrd: KObj) => versionOf(xrd)?.schema?.openAPIV3Schema?.properties?.status;

/** Fields Crossplane adds to every XR / claim spec. */
const XR_FIELDS = ['compositionRef', 'compositionSelector', 'compositionUpdatePolicy', 'compositionRevisionRef', 'claimRef', 'resourceRefs', 'writeConnectionSecretToRef', 'publishConnectionDetailsTo', 'environmentConfigRefs'];
const CLAIM_FIELDS = ['compositionRef', 'compositionSelector', 'compositionUpdatePolicy', 'compositionRevisionRef', 'resourceRef', 'writeConnectionSecretToRef', 'publishConnectionDetailsTo', 'compositeDeletePolicy'];

function xrdFor(ks: KubeState, kind: string): { xrd: KObj; claim: boolean } | undefined {
  for (const xrd of listObjs(ks, 'CompositeResourceDefinition')) {
    if (xrd.spec.names?.kind === kind) return { xrd, claim: false };
    if (xrd.spec.claimNames?.kind === kind) return { xrd, claim: true };
  }
  return undefined;
}

function schemaChecks(claimKind: boolean) {
  return {
    validate(o: J, ks: KubeState): string[] {
      const found = xrdFor(ks, o.kind);
      if (!found) return [];
      const errs: string[] = [];
      applyDefaults(o.spec ?? (o.spec = {}), specSchema(found.xrd));
      validateSchema(o.spec, specSchema(found.xrd), 'spec', errs);
      return errs;
    },
    unknown(o: J, ks: KubeState): string[] {
      const found = xrdFor(ks, o.kind);
      if (!found) return [];
      const out: string[] = [];
      const schema = specSchema(found.xrd);
      if (schema) unknownSchemaFields(o.spec ?? {}, schema, 'spec', out, (claimKind ? CLAIM_FIELDS : XR_FIELDS).map((f) => `spec.${f}`));
      return out.filter((p) => !(claimKind ? CLAIM_FIELDS : XR_FIELDS).some((f) => p.startsWith(`spec.${f}.`)));
    },
  };
}

/** Kind source: every XRD in the cluster defines its XR and claim kinds. */
export function syncXrdKinds(ks: KubeState): void {
  for (const xrd of listObjs(ks, 'CompositeResourceDefinition')) {
    const s = xrd.spec;
    const v = versionOf(xrd);
    if (!s.group || !s.names?.kind || !s.names?.plural || !v) continue;
    const apiVersion = `${s.group}/${v.name}`;
    if (extKind(s.names.kind)?.info.apiVersion !== apiVersion) {
      registerKind({
        info: { kind: s.names.kind, plural: s.names.plural, singular: s.names.kind.toLowerCase(), short: [], apiVersion, namespaced: false, crd: `${s.names.plural}.${s.group}` },
        columns: crossplaneColumnsFor((o) => [['COMPOSITION', o.spec.compositionRef?.name ?? '']]),
        ...schemaChecks(false),
      });
    }
    if (s.claimNames?.kind && extKind(s.claimNames.kind)?.info.apiVersion !== apiVersion) {
      registerKind({
        info: { kind: s.claimNames.kind, plural: s.claimNames.plural, singular: s.claimNames.kind.toLowerCase(), short: [], apiVersion, namespaced: true, crd: `${s.claimNames.plural}.${s.group}` },
        columns: crossplaneColumnsFor((o) => [['CONNECTION-SECRET', o.spec.writeConnectionSecretToRef?.name ?? '']]),
        ...schemaChecks(true),
      });
    }
  }
}

export function xrdController(ks: KubeState, now: number): void {
  for (const xrd of listObjs(ks, 'CompositeResourceDefinition')) {
    const s = xrd.spec;
    const crds = [`${s.names.plural}.${s.group}`, ...(s.claimNames ? [`${s.claimNames.plural}.${s.group}`] : [])];
    if (crds.some((c) => !(ks.crds ?? []).includes(c))) ks.crds = [...new Set([...(ks.crds ?? []), ...crds])];
    if (!isTrue(xrd, 'Established')) setCondition(xrd, now, 'Established', 'True', 'WatchingCompositeResource');
    if (s.claimNames && !isTrue(xrd, 'Offered')) setCondition(xrd, now, 'Offered', 'True', 'WatchingClaim');
  }
}

// ------------------------------------------------------------------ claims

export function claimController(ks: KubeState, now: number): void {
  for (const xrd of listObjs(ks, 'CompositeResourceDefinition')) {
    const cn = xrd.spec.claimNames;
    if (!cn || !isTrue(xrd, 'Offered')) continue;
    const apiVersion = `${xrd.spec.group}/${versionOf(xrd)!.name}`;
    for (const claim of listObjs(ks, cn.kind)) {
      let xr = claim.spec.resourceRef ? getObj(ks, xrd.spec.names.kind, undefined, claim.spec.resourceRef.name) : undefined;
      const spec = Object.fromEntries(Object.entries(claim.spec).filter(([k]) => !['resourceRef', 'writeConnectionSecretToRef', 'compositeDeletePolicy'].includes(k)));
      if (!xr) {
        const name = claim.spec.resourceRef?.name ?? `${claim.metadata.name}-${suffix(claim.metadata.uid, 5)}`;
        const doc = { apiVersion, kind: xrd.spec.names.kind, metadata: { name, labels: { 'crossplane.io/claim-name': claim.metadata.name, 'crossplane.io/claim-namespace': claim.metadata.namespace!, 'crossplane.io/composite': name } }, spec: { ...spec, claimRef: { apiVersion, kind: cn.kind, name: claim.metadata.name, namespace: claim.metadata.namespace } } };
        try {
          const r = admit(ks, doc, now, { source: 'claim', mode: 'apply' });
          putObj(ks, r.obj);
          xr = r.obj;
        } catch (e) {
          if (!(e instanceof AdmissionError)) throw e;
          setCondition(claim, now, 'Synced', 'False', 'ReconcileError', `cannot apply composite resource: ${e.message}`);
          continue;
        }
        claim.spec.resourceRef = { apiVersion, kind: xrd.spec.names.kind, name };
        emit(ks, now, claim, 'Normal', 'BindCompositeResource', 'Successfully bound composite resource', 'offered/compositeresourcedefinition.apiextensions.crossplane.io');
      } else {
        // The claim's spec flows to its XR.
        const next = { ...xr.spec, ...spec };
        if (JSON.stringify(next) !== JSON.stringify(xr.spec)) xr.spec = next;
      }
      if (!claim.spec.compositionRef && xr.spec.compositionRef) claim.spec.compositionRef = xr.spec.compositionRef;
      const extra = Object.fromEntries(Object.entries(xr.status ?? {}).filter(([k]) => k !== 'conditions'));
      claim.status = { ...(claim.status ?? {}), ...extra };
      for (const t of ['Synced', 'Ready']) {
        const c = condition(xr, t);
        if (c) setCondition(claim, now, t, c.status, c.reason, c.message);
      }
    }
  }
}

// ------------------------------------------------------------------ composites

function selectComposition(ks: KubeState, xr: KObj): KObj | string {
  const fits = (c: KObj) => c.spec.compositeTypeRef?.kind === xr.kind && c.spec.compositeTypeRef?.apiVersion === xr.apiVersion;
  if (xr.spec.compositionRef?.name) {
    const c = getObj(ks, 'Composition', undefined, xr.spec.compositionRef.name);
    if (!c) return `cannot select Composition: Composition.apiextensions.crossplane.io "${xr.spec.compositionRef.name}" not found`;
    if (!fits(c)) return `cannot select Composition: Composition "${c.metadata.name}" is not compatible with ${xr.kind}`;
    return c;
  }
  let comps = listObjs(ks, 'Composition').filter(fits);
  const sel = xr.spec.compositionSelector?.matchLabels;
  if (sel) comps = comps.filter((c) => Object.entries(sel).every(([k, v]) => c.metadata.labels?.[k] === v));
  if (!comps.length) return 'cannot select Composition: no compatible Compositions found';
  return comps.sort((a, b) => a.metadata.name.localeCompare(b.metadata.name))[0];
}

function transform(value: unknown, ts: J[]): { value?: unknown; error?: string } {
  let v = value;
  for (const t of ts ?? []) {
    if (t.type === 'string') {
      const fmt = t.string?.fmt ?? (t.string?.type === undefined || t.string?.type === 'Format' ? t.string?.fmt : undefined);
      if (t.string?.type && t.string.type !== 'Format') {
        if (t.string.type === 'Convert') v = t.string.convert === 'ToUpper' ? String(v).toUpperCase() : t.string.convert === 'ToLower' ? String(v).toLowerCase() : v;
        else return { error: `opsipelago: string transform type ${t.string.type} is not simulated` };
      } else v = String(fmt ?? '%s').replace(/%s|%d|%v/g, String(v));
    } else if (t.type === 'map') {
      const key = String(v);
      if (!(key in (t.map ?? {}))) return { error: `cannot transform value: key ${key} is not found in map` };
      v = t.map[key];
    } else if (t.type === 'convert') {
      const to = t.convert?.toType;
      v = to === 'int64' ? Number(v) : to === 'string' ? String(v) : to === 'bool' ? v === true || v === 'true' : v;
    } else return { error: `opsipelago: ${t.type} transforms are not simulated (string, map, convert)` };
  }
  return { value: v };
}

function applyPatches(xr: KObj, obj: J, patches: J[], sets: Record<string, J[]>, direction: 'from' | 'to', composed?: KObj): string | null {
  for (const p0 of patches ?? []) {
    const list = p0.type === 'PatchSet' ? (sets[p0.patchSetName] ?? []) : [p0];
    if (p0.type === 'PatchSet' && !sets[p0.patchSetName]) return `cannot find PatchSet "${p0.patchSetName}"`;
    for (const p of list) {
      const type = p.type ?? 'FromCompositeFieldPath';
      if (type === 'FromCompositeFieldPath' && direction === 'from') {
        const v = getPath(xr, p.fromFieldPath);
        if (v === undefined) continue;
        const t = transform(v, p.transforms);
        if (t.error) return t.error;
        setPath(obj, p.toFieldPath ?? p.fromFieldPath, t.value);
      } else if (type === 'ToCompositeFieldPath' && direction === 'to' && composed) {
        const v = getPath(composed, p.fromFieldPath);
        if (v === undefined) continue;
        const t = transform(v, p.transforms);
        if (t.error) return t.error;
        setPath(xr, p.toFieldPath ?? p.fromFieldPath, t.value);
      } else if (type === 'CombineFromComposite' && direction === 'from') {
        const vals = (p.combine?.variables ?? []).map((x: J) => getPath(xr, x.fromFieldPath));
        if (vals.some((x: unknown) => x === undefined)) continue;
        let i = 0;
        setPath(obj, p.toFieldPath, String(p.combine?.string?.fmt ?? '').replace(/%s|%d|%v/g, () => String(vals[i++])));
      } else if (!['FromCompositeFieldPath', 'ToCompositeFieldPath', 'CombineFromComposite'].includes(type)) return `opsipelago: patch type ${type} is not simulated`;
    }
  }
  return null;
}

/** The resource templates of a Composition, or why it can't run. */
function templates(ks: KubeState, comp: KObj): { resources: J[]; sets: Record<string, J[]> } | string {
  if (comp.spec.mode === 'Pipeline') {
    let resources: J[] = [];
    let sets: Record<string, J[]> = {};
    for (const step of comp.spec.pipeline ?? []) {
      const fnName = step.functionRef?.name;
      const fn = getObj(ks, 'Function', undefined, fnName ?? '');
      if (!fn) return `cannot compose resources: cannot run Composition pipeline step "${step.step}": cannot get Function "${fnName}": Function.pkg.crossplane.io "${fnName}" not found`;
      if (!isTrue(fn, 'Healthy')) return `cannot compose resources: cannot run Composition pipeline step "${step.step}": Function "${fnName}" is not healthy`;
      if (PACKAGES[packageOf(fn.spec.package)!.repo]?.kind !== 'Function' || !packageOf(fn.spec.package)!.repo.endsWith('function-patch-and-transform')) return `cannot compose resources: opsipelago: only function-patch-and-transform is simulated`;
      if (step.input?.kind !== 'Resources') return `cannot compose resources: pipeline step "${step.step}" returned a fatal result: cannot get Function input: input kind must be Resources`;
      resources = [...resources, ...(step.input.resources ?? [])];
      sets = { ...sets, ...Object.fromEntries((step.input.patchSets ?? []).map((s: J) => [s.name, s.patches ?? []])) };
    }
    return { resources, sets };
  }
  return { resources: comp.spec.resources ?? [], sets: Object.fromEntries((comp.spec.patchSets ?? []).map((s: J) => [s.name, s.patches ?? []])) };
}

function deleteComposed(ks: KubeState, now: number, o: KObj): void {
  if (o.metadata.finalizers?.length) o.metadata.deletionTimestamp ??= new Date(now).toISOString().replace(/\.\d+Z$/, 'Z');
  else removeObj(ks, o);
}

export function compositeController(ks: KubeState, now: number): void {
  for (const xrd of listObjs(ks, 'CompositeResourceDefinition')) {
    if (!isTrue(xrd, 'Established')) continue;
    for (const xr of listObjs(ks, xrd.spec.names.kind)) {
      const claimRef = xr.spec.claimRef;
      if (claimRef && !getObj(ks, claimRef.kind, claimRef.namespace, claimRef.name)) {
        // The claim is gone: its XR goes too (and with it, the composed resources).
        for (const kind of Object.keys(ks.objects)) for (const o of listObjs(ks, kind)) if (o.metadata.ownerReferences?.some((r) => r.uid === xr.metadata.uid)) deleteComposed(ks, now, o);
        removeObj(ks, xr);
        continue;
      }
      reconcileComposite(ks, now, xr, xrd);
    }
  }
}

function reconcileComposite(ks: KubeState, now: number, xr: KObj, xrd: KObj): void {
  const comp = selectComposition(ks, xr);
  const fail = (msg: string) => {
    setCondition(xr, now, 'Synced', 'False', 'ReconcileError', msg);
    if (!condition(xr, 'Ready')) setCondition(xr, now, 'Ready', 'False', 'Creating');
    emit(ks, now, xr, 'Warning', 'ComposeResources', msg, `defined/compositeresourcedefinition.apiextensions.crossplane.io`);
  };
  if (typeof comp === 'string') return fail(comp);
  if (xr.spec.compositionRef?.name !== comp.metadata.name) xr.spec.compositionRef = { name: comp.metadata.name };
  const tpl = templates(ks, comp);
  if (typeof tpl === 'string') return fail(tpl);
  const owned = Object.keys(ks.objects).flatMap((k) => listObjs(ks, k)).filter((o) => o.metadata.ownerReferences?.some((r) => r.controller && r.uid === xr.metadata.uid));
  const refs: J[] = [];
  const names: string[] = [];
  for (const [i, t] of tpl.resources.entries()) {
    const rname = t.name ?? `resource-${i}`;
    names.push(rname);
    const base = JSON.parse(JSON.stringify(t.base ?? {}));
    if (!extKind(base.kind) || !(ks.crds ?? []).includes(extKind(base.kind)!.info.crd ?? '')) return fail(`cannot compose resources: cannot apply composed resource "${rname}": cannot get composed resource: no matches for kind "${base.kind}" in version "${base.apiVersion}"`);
    const err = applyPatches(xr, base, t.patches, tpl.sets, 'from');
    if (err) return fail(`cannot compose resources: cannot render composed resource "${rname}": ${err}`);
    const existing = owned.find((o) => o.metadata.annotations?.['crossplane.io/composition-resource-name'] === rname);
    const name = existing?.metadata.name ?? `${xr.metadata.name}-${suffix(xr.metadata.uid + rname, 5)}`;
    base.metadata = {
      ...(base.metadata ?? {}),
      name: base.metadata?.name ?? name,
      labels: { ...(base.metadata?.labels ?? {}), 'crossplane.io/composite': xr.metadata.name, ...(xr.metadata.labels?.['crossplane.io/claim-name'] ? { 'crossplane.io/claim-name': xr.metadata.labels['crossplane.io/claim-name'], 'crossplane.io/claim-namespace': xr.metadata.labels['crossplane.io/claim-namespace'] } : {}) },
      annotations: { ...(existing?.metadata.annotations ?? {}), ...(base.metadata?.annotations ?? {}), 'crossplane.io/composition-resource-name': rname },
    };
    try {
      const r = admit(ks, base, now, { source: 'composition', mode: 'apply' });
      if (r.action === 'created') {
        r.obj.metadata.ownerReferences = [{ apiVersion: xr.apiVersion, kind: xr.kind, name: xr.metadata.name, uid: xr.metadata.uid, controller: true, blockOwnerDeletion: true }];
        putObj(ks, r.obj);
      }
      refs.push({ apiVersion: r.obj.apiVersion, kind: r.obj.kind, name: r.obj.metadata.name });
    } catch (e) {
      if (e instanceof AdmissionError) return fail(`cannot compose resources: cannot apply composed resource "${rname}": ${e.message}`);
      throw e;
    }
  }
  for (const o of owned) if (!names.includes(o.metadata.annotations?.['crossplane.io/composition-resource-name'] ?? '')) deleteComposed(ks, now, o);
  xr.spec.resourceRefs = refs;
  // Status flows back from the composed resources.
  const composed = refs.map((r) => getObj(ks, r.kind, undefined, r.name)!).filter(Boolean);
  for (const [i, t] of tpl.resources.entries()) {
    const c = composed[i];
    if (c) {
      const err = applyPatches(xr, {}, t.patches, tpl.sets, 'to', c);
      if (err) return fail(`cannot compose resources: ${err}`);
    }
  }
  const sschema = statusSchema(xrd);
  if (xr.status && sschema) applyDefaults(xr.status, sschema);
  setCondition(xr, now, 'Synced', 'True', 'ReconcileSuccess');
  const unready = tpl.resources.map((t, i) => (isTrue(composed[i], 'Ready') ? null : t.name ?? `resource-${i}`)).filter(Boolean);
  if (unready.length) setCondition(xr, now, 'Ready', 'False', 'Creating', `Unready resources: ${unready.join(', ')}`);
  else setCondition(xr, now, 'Ready', 'True', 'Available');
}
