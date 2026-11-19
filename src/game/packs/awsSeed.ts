/** Pre-existing AWS resources for a mission, backdated so the account has a cost history. */
import { allocateAddress, associateAddress, createVolume, DEFAULT_KEY, INSTANCE_TYPES, runInstances, type Caller } from '../../sim/aws/api';
import type { SimState } from '../../sim/state';
import type { InitialStateSpec } from '../types';

const DAY = 86400_000;

export function seedAwsResources(state: SimState, spec: NonNullable<InitialStateSpec['aws']>): void {
  if (!state.aws) return;
  const c: Caller = { aws: state.aws, user: state.aws.keys[DEFAULT_KEY.id]?.user ?? Object.values(state.aws.keys)[0].user, region: spec.region ?? 'us-east-1', state };
  const byName: Record<string, string> = {};
  for (const s of spec.instances ?? []) {
    const [i] = runInstances(c, { ami: 'ami-04b70fa74e45c3917', type: s.type, tags: { Name: s.name, ...(s.tags ?? {}) }, publicIp: s.publicIp ?? false, volumeSize: s.disk });
    const at = state.clock - s.daysAgo * DAY;
    i.launched = at;
    i.since = at;
    i.state = 'running';
    const root = state.aws.volumes.find((v) => v.id === i.rootVolume);
    if (root) root.created = at;
    byName[s.name] = i.id;
    if (s.state === 'stopped') {
      // It ran for a while, then was stopped: the ledger keeps what it cost.
      const stoppedAt = state.clock - (s.stoppedDaysAgo ?? 0) * DAY;
      (state.aws.ledger ??= []).push({ service: 'Amazon Elastic Compute Cloud - Compute', usageType: `BoxUsage:${i.type}`, resource: i.id, tags: { ...i.tags }, rate: INSTANCE_TYPES[i.type].hourly, from: at, to: stoppedAt });
      i.state = 'stopped';
      i.since = stoppedAt;
      const m = state.machines?.[i.machine];
      if (m?.machine) m.machine.up = false;
    }
  }
  for (const s of spec.volumes ?? []) {
    const v = createVolume(c, s.size, `${c.region}a`, s.type ?? 'gp3', { ...(s.tags ?? {}) });
    v.created = state.clock - s.daysAgo * DAY;
  }
  for (const s of spec.addresses ?? []) {
    const a = allocateAddress(c, { ...(s.tags ?? {}) });
    a.allocated = state.clock - s.daysAgo * DAY;
    if (s.attachTo) associateAddress(c, a.allocationId, byName[s.attachTo]);
  }
  state.aws.calls = [];
}
