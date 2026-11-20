/** YAML as Python's yaml.safe_load sees it: a float written `1.0` stays "1.0" when printed (JS would say 1). */
import { isScalar, parseDocument, visit } from 'yaml';

/** Parse YAML; integral floats (1.0, 1e3) come back as their Python string form so str() matches Python. */
export function parsePyYaml(text: string): unknown {
  const doc = parseDocument(text);
  if (doc.errors.length) throw doc.errors[0];
  visit(doc, {
    Scalar(_key, node) {
      if (isScalar(node) && typeof node.value === 'number' && Number.isInteger(node.value) && /[.eE]/.test(node.source ?? '')) {
        node.value = node.value.toFixed(1);
      }
    },
  });
  return doc.toJS();
}
