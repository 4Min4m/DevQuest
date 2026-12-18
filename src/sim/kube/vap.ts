/**
 * ValidatingAdmissionPolicy (admissionregistration.k8s.io/v1): CEL rules checked when objects are
 * created or updated, bound to resources and namespaces by ValidatingAdmissionPolicyBindings with the
 * actions Deny, Warn or Audit. The built-in alternative to OPA Gatekeeper and Kyverno.
 */
import { CelError, evalCel, parseCel, undeclared } from './cel';
import { getObj, infoOf, listObjs, matches } from './cluster';
import { registerAdmission, registerKind, type AdmissionRequest } from './extensions';
import type { J, KObj, KubeState } from './types';

const GROUP = 'admissionregistration.k8s.io';
const VARS = ['object', 'oldObject', 'request', 'params', 'namespaceObject', 'variables', 'authorizer'];

const age = (o: KObj, fmt: (o: KObj) => string) => fmt(o);

function compileErrors(field: string, expr: unknown, extra: string[] = []): string[] {
  if (typeof expr !== 'string' || !expr.trim()) return [`${field}: Required value: expression is not specified`];
  try {
    const ast = parseCel(expr);
    const bad = undeclared(ast, [...VARS, ...extra]);
    if (bad.length) return [`${field}: Invalid value: "${expr}": compilation failed: ERROR: <input>:1:${expr.indexOf(bad[0]) + 1}: undeclared reference to '${bad[0]}' (in container '')`];
  } catch (e) {
    if (!(e instanceof CelError)) throw e;
    return [`${field}: Invalid value: "${expr}": compilation failed: ${e.message}`];
  }
  return [];
}

function validatePolicy(o: J): string[] {
  const errs: string[] = [];
  const spec = o.spec ?? {};
  if (!spec.matchConstraints) errs.push('spec.matchConstraints: Required value');
  else if (!spec.matchConstraints.resourceRules?.length) errs.push('spec.matchConstraints.resourceRules: Required value');
  if (!spec.validations?.length && !spec.auditAnnotations?.length) errs.push('spec.validations: Required value: validations or auditAnnotations must contain at least one item');
  if (spec.paramKind) errs.push('opsipelago: paramKind (policy parameters) is not simulated; write the values into the expressions');
  const vars = (spec.variables ?? []).map((v: J) => v.name);
  (spec.variables ?? []).forEach((v: J, i: number) => errs.push(...compileErrors(`spec.variables[${i}].expression`, v.expression)));
  (spec.matchConditions ?? []).forEach((c: J, i: number) => errs.push(...compileErrors(`spec.matchConditions[${i}].expression`, c.expression)));
  (spec.validations ?? []).forEach((v: J, i: number) => {
    errs.push(...compileErrors(`spec.validations[${i}].expression`, v.expression));
    if (v.messageExpression) errs.push(...compileErrors(`spec.validations[${i}].messageExpression`, v.messageExpression));
    if (v.reason && !['Unauthorized', 'Forbidden', 'Invalid', 'RequestEntityTooLarge'].includes(v.reason)) errs.push(`spec.validations[${i}].reason: Unsupported value: "${v.reason}": supported values: "Forbidden", "Invalid", "RequestEntityTooLarge", "Unauthorized"`);
  });
  if (spec.failurePolicy && !['Fail', 'Ignore'].includes(spec.failurePolicy)) errs.push(`spec.failurePolicy: Unsupported value: "${spec.failurePolicy}": supported values: "Fail", "Ignore"`);
  void vars;
  return errs;
}

function validateBinding(o: J): string[] {
  const errs: string[] = [];
  const spec = o.spec ?? {};
  if (!spec.policyName) errs.push('spec.policyName: Required value');
  const acts: string[] = spec.validationActions ?? [];
  if (!acts.length) errs.push('spec.validationActions: Required value');
  acts.forEach((a, i) => {
    if (!['Deny', 'Warn', 'Audit'].includes(a)) errs.push(`spec.validationActions[${i}]: Unsupported value: "${a}": supported values: "Audit", "Deny", "Warn"`);
  });
  if (acts.includes('Deny') && acts.includes('Warn')) errs.push('spec.validationActions: Invalid value: ["Deny","Warn"]: may not contain both "Deny" and "Warn"');
  if (spec.paramRef) errs.push('opsipelago: paramRef (policy parameters) is not simulated');
  return errs;
}

let registered = false;
export function registerVapKinds(): void {
  if (registered) return;
  registered = true;
  registerKind({
    info: { kind: 'ValidatingAdmissionPolicy', plural: 'validatingadmissionpolicies', singular: 'validatingadmissionpolicy', short: [], apiVersion: `${GROUP}/v1`, namespaced: false },
    altVersions: [`${GROUP}/v1beta1`],
    columns: (objs, a) => ({ head: ['NAME', 'VALIDATIONS', 'PARAMKIND', 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, String(o.spec?.validations?.length ?? 0), '<unset>', age(o, a)] })) }),
    validate: validatePolicy,
  });
  registerKind({
    info: { kind: 'ValidatingAdmissionPolicyBinding', plural: 'validatingadmissionpolicybindings', singular: 'validatingadmissionpolicybinding', short: [], apiVersion: `${GROUP}/v1`, namespaced: false },
    altVersions: [`${GROUP}/v1beta1`],
    columns: (objs, a) => ({ head: ['NAME', 'POLICYNAME', 'PARAMREF', 'AGE'], rows: objs.map((o) => ({ obj: o, cells: [o.metadata.name, o.spec?.policyName ?? '', '<unset>', age(o, a)] })) }),
    validate: validateBinding,
  });
}
registerVapKinds();

// ------------------------------------------------------------------ matching and evaluation

const selects = (labels: Record<string, string> | undefined, sel: J | undefined) => !sel || (!sel.matchLabels && !sel.matchExpressions) || matches(labels, sel);

function ruleMatches(rules: J[] | undefined, req: AdmissionRequest): boolean {
  const info = infoOf(req.obj.kind);
  const group = info.apiVersion.includes('/') ? info.apiVersion.split('/')[0] : '';
  const version = info.apiVersion.split('/').pop()!;
  return (rules ?? []).some((r) => {
    const any = (list: string[] | undefined, v: string) => !list || list.includes('*') || list.includes(v);
    return any(r.apiGroups, group) && any(r.apiVersions, version) && any(r.operations, req.operation) && (r.resources ?? []).some((x: string) => x === '*' || x === info.plural);
  });
}

function inScope(ks: KubeState, m: J | undefined, req: AdmissionRequest, needRules: boolean): boolean {
  if (!m) return !needRules;
  if (m.resourceRules && !ruleMatches(m.resourceRules, req)) return false;
  if (needRules && !m.resourceRules) return false;
  if (m.excludeResourceRules && ruleMatches(m.excludeResourceRules, req)) return false;
  const ns = req.obj.metadata?.namespace;
  if (ns && infoOf(req.obj.kind).namespaced && !selects(getObj(ks, 'Namespace', undefined, ns)?.metadata.labels, m.namespaceSelector)) return false;
  return selects(req.obj.metadata?.labels, m.objectSelector);
}

const describeErr = (e: unknown) => (e instanceof CelError ? e.message : String(e));

registerAdmission((ks, req) => {
  if (!ks.objects) return undefined;
  const warnings: string[] = [];
  for (const b of listObjs(ks, 'ValidatingAdmissionPolicyBinding', undefined)) {
    const p = getObj(ks, 'ValidatingAdmissionPolicy', undefined, b.spec?.policyName);
    if (!p || !inScope(ks, p.spec.matchConstraints, req, true) || !inScope(ks, b.spec.matchResources, req, false)) continue;
    const ns = req.obj.metadata?.namespace;
    const env: Record<string, unknown> = {
      object: req.obj,
      oldObject: req.old ?? null,
      request: { operation: req.operation, name: req.obj.metadata?.name ?? '', namespace: ns ?? '', kind: { group: '', kind: req.obj.kind }, userInfo: { username: req.user } },
      params: null,
      namespaceObject: ns ? getObj(ks, 'Namespace', undefined, ns) ?? null : null,
    };
    const fail = p.spec.failurePolicy !== 'Ignore';
    const failures: { msg: string; reason: 'Invalid' | 'Forbidden' }[] = [];
    try {
      const variables: Record<string, unknown> = {};
      env.variables = variables;
      for (const v of p.spec.variables ?? []) variables[v.name] = evalCel(parseCel(v.expression), env);
      let applies = true;
      for (const c of p.spec.matchConditions ?? []) {
        const r = evalCel(parseCel(c.expression), env);
        if (r !== true) applies = false;
      }
      if (!applies) continue;
    } catch (e) {
      if (fail) failures.push({ msg: `expression resulted in error: ${describeErr(e)}`, reason: 'Invalid' });
      else continue;
    }
    if (!failures.length) {
      for (const v of p.spec.validations ?? []) {
        let ok: unknown;
        try {
          ok = evalCel(parseCel(v.expression), env);
        } catch (e) {
          if (fail) failures.push({ msg: `expression '${v.expression}' resulted in error: ${describeErr(e)}`, reason: 'Invalid' });
          continue;
        }
        if (ok === true) continue;
        let msg = v.message ?? `failed expression: ${v.expression}`;
        if (v.messageExpression) {
          try {
            const m = evalCel(parseCel(v.messageExpression), env);
            if (typeof m === 'string' && m.trim()) msg = m;
          } catch {
            /* fall back to message */
          }
        }
        failures.push({ msg, reason: v.reason === 'Forbidden' ? 'Forbidden' : 'Invalid' });
      }
    }
    if (!failures.length) continue;
    const acts: string[] = b.spec.validationActions ?? [];
    const f = failures[0];
    if (acts.includes('Warn')) warnings.push(...failures.map((x) => `Validation failed for ValidatingAdmissionPolicy '${p.metadata.name}' with binding '${b.metadata.name}': ${x.msg}`));
    if (acts.includes('Deny')) return { deny: { message: `ValidatingAdmissionPolicy '${p.metadata.name}' with binding '${b.metadata.name}' denied request: ${f.msg}`, reason: f.reason }, warnings };
  }
  return warnings.length ? { warnings } : undefined;
});
