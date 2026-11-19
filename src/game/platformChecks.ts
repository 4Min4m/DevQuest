/** Validator checks for platform tools (HashiCorp Vault). */
import { capabilitiesOf, allowed } from '../sim/vault/policy';
import type { SimState } from '../sim/state';
import { Vfs } from '../sim/vfs/vfs';
import type { Check } from './types';
import { PLATFORM_CHECK_TYPES } from './checkTypes';

export { PLATFORM_CHECK_TYPES };
export type PlatformCheck = Extract<Check, { type: (typeof PLATFORM_CHECK_TYPES)[number] }>;

function read(state: SimState, path: string): string | null {
  try {
    return new Vfs(state.fs, { name: 'root', groups: ['root'] }).readFile(path);
  } catch {
    return null;
  }
}

export function evaluatePlatform(check: PlatformCheck, state: SimState): boolean {
  const s = state.vault?.servers[check.server];
  if (!s) return false;
  switch (check.type) {
    case 'vaultStatus':
      return (check.sealed === undefined || s.sealed === check.sealed) && (check.initialized === undefined || s.initialized === check.initialized);
    case 'vaultSecret': {
      const mount = Object.keys(s.mounts).filter((m) => check.path.startsWith(m)).sort((a, b) => b.length - a.length)[0];
      if (!mount) return false;
      const e = s.kv[mount]?.[check.path.slice(mount.length)];
      const v = e?.versions[e.versions.length - 1];
      if (!v || v.deleted || v.destroyed || !(check.key in v.data)) return false;
      if (check.value !== undefined && v.data[check.key] !== check.value) return false;
      return (e!.versions.length) >= (check.minVersions ?? 1);
    }
    case 'vaultCan': {
      let policies = check.policies;
      if (!policies) {
        const id = check.token ?? (check.tokenFile ? read(state, check.tokenFile)?.trim() : undefined);
        const t = id ? s.tokens[id] : undefined;
        if (!t || t.revoked || (t.ttl && state.clock > t.created + t.ttl * 1000)) return check.allowed === false;
        policies = t.policies;
      }
      const ok = !s.sealed && allowed(capabilitiesOf(s.policies, policies, check.path), check.capability);
      return ok === (check.allowed ?? true);
    }
    case 'vaultAppRole': {
      const r = s.approles[check.role];
      return !!r && (check.policies ?? []).every((p) => r.policies.includes(p));
    }
  }
}

export function describePlatform(check: PlatformCheck): string {
  switch (check.type) {
    case 'vaultStatus':
      return `Vault at ${check.server} should be ${check.sealed === false ? 'unsealed' : check.sealed ? 'sealed' : check.initialized ? 'initialized' : 'in the right state'}`;
    case 'vaultSecret':
      return `the secret \`${check.path}\` should have \`${check.key}\`${check.value !== undefined ? ` = ${check.value}` : ''}`;
    case 'vaultCan':
      return `${check.tokenFile ? `the token in ${check.tokenFile}` : check.policies ? `policies ${check.policies.join(', ')}` : 'the token'} should ${check.allowed === false ? 'not ' : ''}be allowed to ${check.capability} \`${check.path}\``;
    case 'vaultAppRole':
      return `the AppRole \`${check.role}\` should exist${check.policies ? ` with policies ${check.policies.join(', ')}` : ''}`;
  }
}
