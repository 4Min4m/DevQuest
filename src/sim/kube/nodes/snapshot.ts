/** etcd snapshots: the cluster's objects at the time of `etcdctl snapshot save`. */
import type { KObj } from '../types';

const MAGIC = 'opsipelago-etcd-snapshot v1';

export interface Snapshot {
  revision: number;
  objects: Record<string, Record<string, KObj>>;
}

export function writeSnapshot(objects: Record<string, Record<string, KObj>>, revision: number): string {
  const data = Object.fromEntries(Object.entries(objects).filter(([kind]) => kind !== 'Event'));
  return `${MAGIC}\n${JSON.stringify({ revision, objects: data })}\n`;
}

export function readSnapshot(text: string): Snapshot | null {
  if (!text.startsWith(MAGIC + '\n')) return null;
  try {
    return JSON.parse(text.slice(MAGIC.length + 1));
  } catch {
    return null;
  }
}

export const snapshotKeys = (s: Snapshot) => Object.values(s.objects).reduce((n, byKey) => n + Object.keys(byKey).length, 0);
