/**
 * Block storage on a machine: disks with partition tables, filesystems (each with its own files),
 * LVM (physical volumes, volume groups, logical volumes), mounts and swap. Plain data, like the rest
 * of SimState. Sizes are in MiB; LVM extents are 4 MiB.
 */
import type { DirNode, FsNode } from '../vfs/types';

export interface Partition {
  num: number;
  startMiB: number;
  sizeMiB: number;
  /** GPT/MBR type: what fdisk and parted show. */
  type: 'linux' | 'lvm' | 'swap';
  /** PARTUUID. */
  uuid: string;
  /** GPT partition name (parted mkpart NAME). */
  name?: string;
}

export interface BlockDisk {
  /** sdb, vdb, nvme1n1 */
  name: string;
  sizeMiB: number;
  model: string;
  table?: 'gpt' | 'dos';
  /** Disk identifier of the partition table. */
  tableId?: string;
  parts: Partition[];
  /** The system disk (holds /): cannot be repartitioned here. */
  system?: boolean;
}

export type FsType = 'ext4' | 'xfs' | 'swap';

export interface Filesystem {
  type: FsType;
  uuid: string;
  label?: string;
  /** The size the filesystem itself knows (grows with resize2fs / xfs_growfs, not with the device). */
  sizeMiB: number;
  /** Its files while it is not mounted (while mounted they live in the machine's tree). */
  root?: DirNode;
}

export interface LogicalVolume {
  uuid: string;
  extents: number;
  /** Creation order, for the greedy allocation over the PVs. */
  seq: number;
}

export interface VolumeGroup {
  uuid: string;
  /** PV devices, in the order they joined. */
  pvs: string[];
  lvs: Record<string, LogicalVolume>;
}

export interface MountEntry {
  /** Canonical device (or the swap file / directory). */
  source: string;
  target: string;
  fstype: string;
  options: string;
}

export interface StorageState {
  disks: BlockDisk[];
  /** Filesystem signatures by canonical device path (/dev/sdb1, /dev/mapper/data-app, or a swap file). */
  fs: Record<string, Filesystem>;
  /** LVM physical volumes by device. */
  pvs: Record<string, { uuid: string; vg?: string }>;
  vgs: Record<string, VolumeGroup>;
  /** Mounts this simulator made (the root filesystem is not listed). */
  mounts: MountEntry[];
  /** Active swap areas (devices or files). */
  swaps: string[];
  /** What a mount covers: mount point → the node that was there before. */
  hidden: Record<string, FsNode>;
  /** Counter for generated ids (deterministic). */
  serial: number;
}
