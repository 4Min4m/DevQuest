/** lsblk over the storage model: disks, partitions and the LVM volumes on them (-f, -o, -p, -n, -d). */
import type { CommandContext } from '../shell/types';
import { diskUsage } from '../disk';
import { allocation, blkSize, devices, lvDev, partDev, storageOf, type Device } from './model';

interface Row {
  dev: Device;
  depth: number;
  last: boolean[];
}

const COLS = ['NAME', 'MAJ:MIN', 'RM', 'SIZE', 'RO', 'TYPE', 'MOUNTPOINTS', 'MOUNTPOINT', 'FSTYPE', 'FSVER', 'LABEL', 'UUID', 'FSAVAIL', 'FSUSE%', 'PARTUUID', 'PATH', 'MODEL'];
const RIGHT = new Set(['MAJ:MIN', 'RM', 'SIZE', 'RO', 'FSAVAIL', 'FSUSE%']);

export function lsblkCommand(ctx: CommandContext): number {
  const st = storageOf(ctx.state);
  let cols = ['NAME', 'MAJ:MIN', 'RM', 'SIZE', 'RO', 'TYPE', 'MOUNTPOINTS'];
  let full = false;
  let noHead = false;
  let nodeps = false;
  const ops: string[] = [];
  for (let i = 0; i < ctx.args.length; i++) {
    const a = ctx.args[i];
    if (a === '-f' || a === '--fs') cols = ['NAME', 'FSTYPE', 'FSVER', 'LABEL', 'UUID', 'FSAVAIL', 'FSUSE%', 'MOUNTPOINTS'];
    else if (a === '-o' || a === '--output') cols = (ctx.args[++i] ?? '').split(',').map((c) => c.trim().toUpperCase()).filter(Boolean);
    else if (a.startsWith('--output=')) cols = a.slice(9).split(',').map((c) => c.toUpperCase());
    else if (a === '-p' || a === '--paths') full = true;
    else if (a === '-n' || a === '--noheadings') noHead = true;
    else if (a === '-d' || a === '--nodeps') nodeps = true;
    else if (/^-[fpnd]{2,}$/.test(a)) {
      if (a.includes('f')) cols = ['NAME', 'FSTYPE', 'FSVER', 'LABEL', 'UUID', 'FSAVAIL', 'FSUSE%', 'MOUNTPOINTS'];
      full ||= a.includes('p');
      noHead ||= a.includes('n');
      nodeps ||= a.includes('d');
    } else if (a.startsWith('-')) {
      if (a === '-a' || a === '--all' || a === '-l' || a === '--list') continue;
      ctx.err(`lsblk: invalid option -- '${a.replace(/^-+/, '')}'\nTry 'lsblk --help' for more information.\n`);
      return 1;
    } else ops.push(a);
  }
  const bad = cols.find((c) => !COLS.includes(c));
  if (bad) {
    ctx.err(`lsblk: unknown column: ${bad}\n`);
    return 1;
  }
  const all = devices(st);
  // children: partitions under disks, LVs under the PVs they occupy.
  const lvsOn = (dev: string): Device[] => {
    const pv = st.pvs[dev];
    if (!pv?.vg) return [];
    const on = allocation(st, pv.vg).on;
    return Object.keys(st.vgs[pv.vg].lvs).filter((lv) => on[lv]?.includes(dev)).map((lv) => all.find((d) => d.dev === lvDev(pv.vg!, lv))!);
  };
  const children = (d: Device): Device[] => {
    if (nodeps) return [];
    if (d.kind === 'disk') return d.disk!.parts.length ? d.disk!.parts.map((p) => all.find((x) => x.dev === partDev(d.disk!.name, p.num))!) : lvsOn(d.dev);
    if (d.kind === 'part') return lvsOn(d.dev);
    return [];
  };
  let roots = all.filter((d) => d.kind === 'disk');
  if (ops.length) {
    roots = [];
    for (const op of ops) {
      const d = all.find((x) => x.dev === op || (x.kind === 'lvm' && op === `/dev/${x.vg}/${x.lv}`));
      if (!d) {
        ctx.err(`lsblk: ${op}: not a block device\n`);
        return 32;
      }
      roots.push(d);
    }
  }
  const rows: Row[] = [];
  const walk = (d: Device, depth: number, last: boolean[]) => {
    rows.push({ dev: d, depth, last });
    const kids = children(d);
    kids.forEach((k, i) => walk(k, depth + 1, [...last, i === kids.length - 1]));
  };
  roots.forEach((r) => walk(r, 0, []));
  const majMin = (d: Device) => {
    const [maj, min] = d.kind === 'lvm' ? [252, st.vgs[d.vg!].lvs[d.lv!].seq - 1] : [8, st.disks.indexOf(d.disk!) * 16 + (d.part?.num ?? 0)];
    return `${String(maj).padStart(3)}:${String(min).padEnd(3)}`;
  };
  const cell = (r: Row, c: string): string => {
    const d = r.dev;
    const f = st.fs[d.dev];
    const m = st.mounts.find((x) => x.source === d.dev)?.target ?? ctx.state.disks.find((x) => x.filesystem === d.dev)?.mount ?? (st.swaps.includes(d.dev) ? '[SWAP]' : '');
    const disk = ctx.state.disks.find((x) => x.filesystem === d.dev);
    switch (c) {
      case 'NAME': {
        const prefix = r.last.slice(1).map((l) => (l ? '  ' : '│ ')).join('') + (r.depth ? (r.last[r.last.length - 1] ? '└─' : '├─') : '');
        return prefix + (full ? d.dev : d.kind === 'lvm' ? d.dev.slice(12) : d.dev.slice(5));
      }
      case 'PATH':
        return d.dev;
      case 'MAJ:MIN':
        return majMin(d);
      case 'RM':
      case 'RO':
        return '0';
      case 'SIZE':
        return blkSize(d.sizeMiB);
      case 'TYPE':
        return d.kind;
      case 'MOUNTPOINTS':
      case 'MOUNTPOINT':
        return m;
      case 'FSTYPE':
        return f?.type ?? (st.pvs[d.dev] ? 'LVM2_member' : '');
      case 'FSVER':
        return f ? (f.type === 'ext4' ? '1.0' : f.type === 'swap' ? '1' : '') : st.pvs[d.dev] ? 'LVM2 001' : '';
      case 'LABEL':
        return f?.label ?? '';
      case 'UUID':
        return f?.uuid ?? st.pvs[d.dev]?.uuid ?? '';
      case 'PARTUUID':
        return d.part?.uuid ?? '';
      case 'MODEL':
        return d.kind === 'disk' ? d.disk!.model : '';
      case 'FSAVAIL':
      case 'FSUSE%': {
        if (!disk) return '';
        const u = diskUsage(ctx.state, disk);
        return c === 'FSAVAIL' ? blkSize(u.availKb / 1024) : `${Math.ceil((u.usedKb / u.sizeKb) * 100)}%`;
      }
    }
    return '';
  };
  const table = rows.map((r) => cols.map((c) => cell(r, c)));
  const head = cols;
  const body = noHead ? table : [head, ...table];
  const MIN: Record<string, number> = { SIZE: 5, FSAVAIL: 7, 'FSUSE%': 6 };
  const w = cols.map((c, i) => Math.max(MIN[c] ?? 0, ...body.map((r) => r[i].length)));
  ctx.out(body.map((r) => r.map((c, i) => (i === cols.length - 1 ? c : RIGHT.has(cols[i]) && cols[i] !== 'MAJ:MIN' ? c.padStart(w[i]) : c.padEnd(w[i]))).join(' ') + '\n').join(''));
  return 0;
}
