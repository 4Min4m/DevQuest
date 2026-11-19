/** Vault ACL policies: HCL `path "..." { capabilities = [...] }` blocks, globs and `+` segments. */

export interface PathRule {
  path: string;
  capabilities: string[];
}

export const CAPABILITIES = ['create', 'read', 'update', 'patch', 'delete', 'list', 'sudo', 'deny'];

/** Parse a policy; errors read like Vault's ("failed to parse policy: ..."). */
export function parsePolicy(hcl: string): { rules: PathRule[] } | { error: string } {
  const text = hcl.replace(/#.*$/gm, '').replace(/\/\/.*$/gm, '');
  const rules: PathRule[] = [];
  const re = /path\s+"([^"]*)"\s*\{([^}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const caps = /capabilities\s*=\s*\[([^\]]*)\]/.exec(m[2]);
    if (!caps) return { error: `failed to parse policy: path "${m[1]}": missing capabilities` };
    const list = [...caps[1].matchAll(/"([^"]*)"/g)].map((c) => c[1]);
    const bad = list.find((c) => !CAPABILITIES.includes(c));
    if (bad) return { error: `failed to parse policy: path "${m[1]}": invalid capability "${bad}"` };
    rules.push({ path: m[1], capabilities: list });
  }
  const rest = text.replace(re, '').trim();
  if (rest) return { error: `failed to parse policy: At 1:1: illegal char or unexpected token near "${rest.split(/\s+/)[0]}"` };
  return { rules };
}

function matches(pattern: string, path: string): boolean {
  const glob = pattern.endsWith('*');
  const pp = (glob ? pattern.slice(0, -1) : pattern).split('/');
  const parts = path.split('/');
  if (!glob && pp.length !== parts.length) return false;
  if (glob && parts.length < pp.length) return false;
  for (let i = 0; i < pp.length; i++) {
    const last = i === pp.length - 1;
    if (pp[i] === '+') continue;
    if (last && glob) return parts[i].startsWith(pp[i]);
    if (pp[i] !== parts[i]) return false;
  }
  return true;
}

/** Specificity for picking the rule that applies, as Vault prefers the longest, least-wildcard match. */
function weight(pattern: string): number {
  return pattern.replace(/[*+]/g, '').length * 10 - (pattern.endsWith('*') ? 5 : 0) - (pattern.match(/\+/g)?.length ?? 0);
}

/** Capabilities a set of policies grants on a path (["root"] for the root policy, ["deny"] if nothing). */
export function capabilitiesOf(policies: Record<string, string>, names: string[], path: string): string[] {
  if (names.includes('root')) return ['root'];
  const hits: { w: number; caps: string[] }[] = [];
  for (const n of names) {
    const parsed = policies[n] === undefined ? null : parsePolicy(policies[n]);
    if (!parsed || 'error' in parsed) continue;
    for (const r of parsed.rules) if (matches(r.path, path)) hits.push({ w: weight(r.path), caps: r.capabilities });
  }
  if (!hits.length) return ['deny'];
  const top = Math.max(...hits.map((h) => h.w));
  const caps = new Set(hits.filter((h) => h.w === top).flatMap((h) => h.caps));
  return caps.has('deny') ? ['deny'] : [...caps].sort();
}

export function allowed(caps: string[], need: string): boolean {
  return caps.includes('root') || (!caps.includes('deny') && caps.includes(need));
}

export const DEFAULT_POLICY = `# Allow tokens to look up their own properties
path "auth/token/lookup-self" {
    capabilities = ["read"]
}

# Allow tokens to renew themselves
path "auth/token/renew-self" {
    capabilities = ["update"]
}

# Allow tokens to revoke themselves
path "auth/token/revoke-self" {
    capabilities = ["update"]
}

# Allow a token to look up its own capabilities on a path
path "sys/capabilities-self" {
    capabilities = ["update"]
}
`;
