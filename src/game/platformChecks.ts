/** Validator checks for platform tools (HashiCorp Vault). */
import { capabilitiesOf, allowed } from '../sim/vault/policy';
import { attachWorld, findMachine } from '../sim/machines';
import { connect } from '../sim/pg/server';
import { superSql } from '../sim/pg/seed';
import { applyRetention, brokerUp, endOffset, isr, leader } from '../sim/kafka/cluster';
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

/** An EC2 instance's machine by its Name tag (pgConnect `from: app-1`). */
function instanceNamed(state: SimState, name: string): SimState | undefined {
  const i = state.aws?.instances.find((x) => x.tags.Name === name && x.state !== 'terminated');
  const m = i ? state.machines?.[i.machine] : undefined;
  if (m) attachWorld(state);
  return m;
}

export function evaluatePlatform(check: PlatformCheck, state: SimState): boolean {
  if (check.type === 'pgQuery') {
    const m = findMachine(state, check.host);
    if (!m?.pg) return false;
    const r = superSql(m, check.db, check.sql);
    return r !== null && r.trim() === check.expect.trim();
  }
  if (check.type === 'pgConnect') {
    const client = check.from ? findMachine(state, check.from) ?? instanceNamed(state, check.from) : state;
    if (!client) return false;
    const r = connect(client, { host: check.host, user: check.user, db: check.db, password: check.password, osUser: client.user });
    return r.ok === (check.allowed ?? true);
  }
  if (check.type.startsWith('kafka')) return evaluateKafka(check as KafkaCheck, state);
  const s = state.vault?.servers[(check as { server: string }).server];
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
  return false;
}

type KafkaCheck = Extract<PlatformCheck, { type: 'kafkaTopic' | 'kafkaGroup' | 'kafkaHealthy' | 'kafkaMessages' }>;

function evaluateKafka(check: KafkaCheck, state: SimState): boolean {
  const c = state.kafka?.clusters[0];
  if (!c) return false;
  switch (check.type) {
    case 'kafkaHealthy':
      return c.brokers.every((b) => brokerUp(state, b)) && Object.values(c.topics).every((t) => t.partitions.every((p) => leader(state, c, p) !== null && isr(state, c, p).length === p.replicas.length));
    case 'kafkaTopic': {
      const t = c.topics[check.topic];
      if (!t) return false;
      if (check.partitions !== undefined && t.partitions.length !== check.partitions) return false;
      if (check.replication !== undefined && t.partitions.some((p) => p.replicas.length !== check.replication)) return false;
      return Object.entries(check.config ?? {}).every(([k, v]) => t.config[k] === v);
    }
    case 'kafkaMessages': {
      const t = c.topics[check.topic];
      if (!t) return false;
      applyRetention(t, state.clock);
      const all = t.partitions.flatMap((p) => p.log);
      return all.length >= (check.min ?? 1) && (!check.contains || all.some((r) => r.value.includes(check.contains!)));
    }
    case 'kafkaGroup': {
      const t = c.topics[check.topic];
      const offsets = c.groups[check.group]?.[check.topic];
      if (!t || !offsets) return false;
      const lag = t.partitions.reduce((sum, p, i) => sum + endOffset(p) - (offsets[i] ?? 0), 0);
      if (check.lag !== undefined && lag !== check.lag) return false;
      if (check.minLag !== undefined && lag < check.minLag) return false;
      return check.maxLag === undefined || lag <= check.maxLag;
    }
  }
}

export function describePlatform(check: PlatformCheck): string {
  switch (check.type) {
    case 'kafkaHealthy':
      return 'every Kafka broker should be up with all partitions fully replicated';
    case 'kafkaTopic':
      return `topic \`${check.topic}\` should exist${check.partitions ? ` with ${check.partitions} partitions` : ''}${check.replication ? `, replication factor ${check.replication}` : ''}`;
    case 'kafkaMessages':
      return `topic \`${check.topic}\` should hold ${check.min ?? 1}+ records${check.contains ? ` (one containing "${check.contains}")` : ''}`;
    case 'kafkaGroup':
      return `consumer group \`${check.group}\` on \`${check.topic}\` should have lag ${check.lag ?? `${check.minLag ?? 0}..${check.maxLag ?? '∞'}`}`;
    case 'vaultStatus':
      return `Vault at ${check.server} should be ${check.sealed === false ? 'unsealed' : check.sealed ? 'sealed' : check.initialized ? 'initialized' : 'in the right state'}`;
    case 'vaultSecret':
      return `the secret \`${check.path}\` should have \`${check.key}\`${check.value !== undefined ? ` = ${check.value}` : ''}`;
    case 'vaultCan':
      return `${check.tokenFile ? `the token in ${check.tokenFile}` : check.policies ? `policies ${check.policies.join(', ')}` : 'the token'} should ${check.allowed === false ? 'not ' : ''}be allowed to ${check.capability} \`${check.path}\``;
    case 'pgQuery':
      return `\`${check.sql}\` in database ${check.db} on ${check.host} should return ${check.expect}`;
    case 'pgConnect':
      return `${check.user} should ${check.allowed === false ? 'not ' : ''}be able to connect to database ${check.db} on ${check.host}${check.from ? ` from ${check.from}` : ''}`;
    case 'vaultAppRole':
      return `the AppRole \`${check.role}\` should exist${check.policies ? ` with policies ${check.policies.join(', ')}` : ''}`;
  }
}
