/**
 * Custom AMIs: a snapshot of an instance's machine (files, accounts, packages, systemd units) that new
 * instances boot from, like an EBS-backed image. Public Ubuntu AMIs come from the AMIS catalog.
 */
import { Systemd } from '../systemd/manager';
import type { GroupEntry, SimState, UserEntry } from '../state';
import type { DirNode } from '../vfs/types';
import type { AwsState, Tags } from './types';

export interface MachineSnapshot {
  fs: DirNode;
  users: UserEntry[];
  groups: GroupEntry[];
  packages?: Record<string, string>;
  aptLists?: boolean;
  binaries: NonNullable<SimState['systemd']>['binaries'];
  enabled: string[];
}

export interface CustomImage {
  id: string;
  name: string;
  description: string;
  created: number;
  region: string;
  sourceAmi: string;
  /** Login user inherited from the source AMI. */
  user: string;
  tags: Tags;
  snapshot: MachineSnapshot;
}

export interface ImageInfo {
  id: string;
  name: string;
  description: string;
  user: string;
  created: string;
  ownerId: string;
  public: boolean;
  tags: Tags;
  custom?: CustomImage;
}

export function snapshotMachine(m: SimState): MachineSnapshot {
  return structuredClone({
    fs: m.fs,
    users: m.users,
    groups: m.groups,
    packages: m.packages,
    aptLists: m.aptLists,
    binaries: m.systemd?.binaries ?? {},
    enabled: Object.entries(m.systemd?.units ?? {})
      .filter(([, u]) => u.enabled)
      .map(([n]) => n),
  });
}

/** Boot a fresh machine from a snapshot: copy its disk and start the services enabled in it. */
export function applySnapshot(m: SimState, snap: MachineSnapshot): void {
  const s = structuredClone(snap);
  m.fs = s.fs;
  m.users = s.users;
  m.groups = s.groups;
  m.packages = s.packages;
  m.aptLists = s.aptLists;
  if (!m.systemd) return;
  m.systemd.binaries = s.binaries;
  const sd = new Systemd(m);
  sd.daemonReload();
  for (const name of s.enabled) {
    const u = sd.load(name);
    if (!u) continue;
    u.runtime.enabled = true;
    sd.start(name);
  }
}

export function customImages(aws: AwsState): CustomImage[] {
  return (aws.images ??= []);
}

export function imageInfo(aws: AwsState, id: string, catalog: Record<string, { name: string; description: string; user: string; created: string }>): ImageInfo | undefined {
  const pub = catalog[id];
  if (pub) return { id, ...pub, ownerId: '099720109477', public: true, tags: {} };
  const c = customImages(aws).find((i) => i.id === id);
  if (!c) return undefined;
  return { id, name: c.name, description: c.description, user: c.user, created: new Date(c.created).toISOString().replace(/\.\d+Z$/, '.000Z'), ownerId: aws.account, public: false, tags: c.tags, custom: c };
}
