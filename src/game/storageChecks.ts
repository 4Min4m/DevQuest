/** Validator checks for disks, filesystems, LVM and swap (the storage pack). */
import { diskUsage } from '../sim/disk';
import type { SimState } from '../sim/state';
import { canonical, EXTENT_MiB, hasOption, storageOf, vgExtents } from '../sim/storage/model';
import { bootReport } from '../sim/storage/mount';
import { STORAGE_CHECK_TYPES } from './checkTypes';
import type { Check } from './types';

export { STORAGE_CHECK_TYPES };
export type StorageCheck = Extract<Check, { type: (typeof STORAGE_CHECK_TYPES)[number] }>;

const dev = (state: SimState, spec: string) => canonical(storageOf(state), spec) ?? spec;

export function evaluateStorage(check: StorageCheck, state: SimState): boolean {
  if (!state.storage) return false;
  const st = state.storage;
  switch (check.type) {
    case 'mountedFs': {
      const m = st.mounts.find((x) => x.target === check.target);
      if (!m) return false;
      if (check.source && dev(state, check.source) !== m.source) return false;
      if (check.fstype && m.fstype !== check.fstype) return false;
      if (check.option && !m.options.split(',').includes(check.option)) return false;
      if (check.minSizeMiB !== undefined) {
        const d = state.disks.find((x) => x.mount === check.target);
        if (!d || diskUsage(state, d).sizeKb / 1024 < check.minSizeMiB * 0.94) return false;
      }
      return true;
    }
    case 'bootMount': {
      const r = bootReport(state).find((x) => x.entry.target === check.target);
      if (!r?.ok || hasOption(r.entry.options, 'noauto')) return false;
      if (check.source && dev(state, check.source) !== r.dev) return false;
      if (check.fstype && st.fs[r.dev!]?.type !== check.fstype) return false;
      return true;
    }
    case 'bootClean':
      return bootReport(state).every((r) => r.ok || hasOption(r.entry.options, 'nofail') || hasOption(r.entry.options, 'noauto'));
    case 'lvmVolume': {
      const g = st.vgs[check.vg];
      if (!g) return false;
      if (check.pvs && !check.pvs.every((p) => g.pvs.includes(dev(state, p)))) return false;
      if (check.minPvs !== undefined && g.pvs.length < check.minPvs) return false;
      if (check.lv) {
        const lv = g.lvs[check.lv];
        if (!lv) return false;
        if (check.minSizeMiB !== undefined && lv.extents * EXTENT_MiB < check.minSizeMiB) return false;
      } else if (check.minSizeMiB !== undefined && vgExtents(st, check.vg).total * EXTENT_MiB < check.minSizeMiB) return false;
      return true;
    }
    case 'swapActive': {
      if (check.device) {
        const d = check.device.startsWith('/dev/') || /^(UUID|LABEL)=/.test(check.device) ? dev(state, check.device) : check.device;
        if (!st.swaps.includes(d)) return false;
      } else if (!st.swaps.length) return false;
      const total = st.swaps.reduce((s, k) => s + (st.fs[k]?.sizeMiB ?? 0), 0);
      return check.minSizeMiB === undefined || total >= check.minSizeMiB;
    }
    case 'fsInfo': {
      const f = st.fs[dev(state, check.device)];
      return !!f && (!check.fstype || f.type === check.fstype) && (check.label === undefined || f.label === check.label);
    }
  }
}

export function describeStorage(check: StorageCheck): string {
  switch (check.type) {
    case 'mountedFs':
      return `a${check.fstype ? 'n ' + check.fstype : ''} filesystem${check.source ? ` from \`${check.source}\`` : ''} should be mounted on \`${check.target}\`${check.minSizeMiB ? ` with at least ${Math.round(check.minSizeMiB / 102.4) / 10} GiB` : ''}${check.option ? ` with option \`${check.option}\`` : ''}`;
    case 'bootMount':
      return `\`/etc/fstab\` should mount ${check.source ? `\`${check.source}\`` : 'a filesystem'} on \`${check.target}\` at boot`;
    case 'bootClean':
      return 'every line of `/etc/fstab` should mount at boot (check with `findmnt --verify` and `mount -a`)';
    case 'lvmVolume':
      return check.lv ? `logical volume \`${check.vg}/${check.lv}\` should exist${check.minSizeMiB ? ` with at least ${Math.round(check.minSizeMiB / 102.4) / 10} GiB` : ''}` : `volume group \`${check.vg}\` should exist${check.pvs ? ` on ${check.pvs.map((p) => `\`${p}\``).join(', ')}` : ''}${check.minPvs ? ` with ${check.minPvs} physical volumes` : ''}`;
    case 'swapActive':
      return `swap should be active${check.device ? ` on \`${check.device}\`` : ''}${check.minSizeMiB ? ` (at least ${check.minSizeMiB} MiB)` : ''}`;
    case 'fsInfo':
      return `\`${check.device}\` should hold a${check.fstype ? 'n ' + check.fstype : ''} filesystem${check.label ? ` labelled \`${check.label}\`` : ''}`;
  }
}

