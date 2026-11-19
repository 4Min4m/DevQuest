/** The subset of OpenAPI v3 (structural CRD schemas) that XRDs use: types, required, enum, defaults, ranges. */
import type { J } from '../kube/types';

const typeOf = (v: unknown) => (Array.isArray(v) ? 'array' : v === null ? 'null' : Number.isInteger(v) ? 'integer' : typeof v);

/** Fill in `default` values (as the API server does), in place. */
export function applyDefaults(value: J, schema: J | undefined): void {
  if (!schema || typeof value !== 'object' || value === null) return;
  for (const [k, sub] of Object.entries((schema.properties ?? {}) as Record<string, J>)) {
    if (value[k] === undefined && sub.default !== undefined) value[k] = JSON.parse(JSON.stringify(sub.default));
    if (value[k] !== undefined) applyDefaults(value[k], sub);
  }
}

/** Validation errors in the API server's words ("spec.size: Unsupported value: ..."). */
export function validateSchema(value: unknown, schema: J | undefined, path: string, errs: string[]): void {
  if (!schema) return;
  const t = typeOf(value);
  const want = schema.type as string | undefined;
  if (want && value !== undefined) {
    const ok = want === t || (want === 'number' && (t === 'integer' || t === 'number'));
    if (!ok) {
      errs.push(`${path}: Invalid value: "${t === 'integer' ? 'number' : t}": ${path} in body must be of type ${want}: ${JSON.stringify(value)}`);
      return;
    }
  }
  if (schema.enum && value !== undefined && !(schema.enum as unknown[]).includes(value)) {
    errs.push(`${path}: Unsupported value: ${JSON.stringify(value)}: supported values: ${(schema.enum as unknown[]).map((e) => JSON.stringify(e)).join(', ')}`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) errs.push(`${path}: Invalid value: ${value}: ${path} in body should be greater than or equal to ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errs.push(`${path}: Invalid value: ${value}: ${path} in body should be less than or equal to ${schema.maximum}`);
  }
  if (typeof value === 'string' && schema.pattern && !new RegExp(schema.pattern).test(value)) {
    errs.push(`${path}: Invalid value: "${value}": ${path} in body should match '${schema.pattern}'`);
  }
  if (t === 'object') {
    for (const r of (schema.required ?? []) as string[]) if ((value as J)[r] === undefined) errs.push(`${path}.${r}: Required value`);
    for (const [k, sub] of Object.entries((schema.properties ?? {}) as Record<string, J>)) validateSchema((value as J)[k], sub, `${path}.${k}`, errs);
  }
  if (t === 'array' && schema.items) (value as unknown[]).forEach((v, i) => validateSchema(v, schema.items, `${path}[${i}]`, errs));
}

/** Fields the schema doesn't know (kubectl's strict field validation). */
export function unknownSchemaFields(value: unknown, schema: J | undefined, path: string, out: string[], allow: string[] = []): void {
  if (!schema || typeof value !== 'object' || value === null || Array.isArray(value)) return;
  if (schema['x-kubernetes-preserve-unknown-fields'] || (schema.type === 'object' && !schema.properties)) return;
  for (const [k, v] of Object.entries(value)) {
    const p = path ? `${path}.${k}` : k;
    const sub = schema.properties?.[k];
    if (!sub) {
      if (!allow.includes(p)) out.push(p);
      continue;
    }
    unknownSchemaFields(v, sub, p, out, allow);
  }
}
