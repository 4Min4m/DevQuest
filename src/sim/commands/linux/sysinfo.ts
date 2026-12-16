/** uname, lscpu, lsblk, mount, dpkg -l: what the machine is, read from SimState. */
import { storageHooks } from '../../storagehook';
import type { CommandContext, CommandDef } from '../../shell/types';
import { installed } from '../../machines/apt';
import { perfOf } from './perf';
import { humanSize } from './util';

const KERNEL = '6.8.0-1015-aws';
const VERSION = '#16-Ubuntu SMP Mon Sep 16 14:23:12 UTC 2026';

export const uname: CommandDef = {
  name: 'uname',
  summary: 'print system information (-a, -r, -n, -m, -s, -o)',
  run(ctx) {
    const fields: Record<string, string> = { s: 'Linux', n: ctx.state.hostname, r: KERNEL, v: VERSION, m: 'x86_64', p: 'x86_64', i: 'x86_64', o: 'GNU/Linux' };
    const long: Record<string, string> = { '--kernel-name': 's', '--nodename': 'n', '--kernel-release': 'r', '--kernel-version': 'v', '--machine': 'm', '--processor': 'p', '--hardware-platform': 'i', '--operating-system': 'o', '--all': 'a' };
    const want = new Set<string>();
    for (const a of ctx.args) {
      const letters = long[a] ?? (/^-[snrvmpioa]+$/.test(a) ? a.slice(1) : null);
      if (letters === null) {
        ctx.err(a.startsWith('--') ? `uname: unrecognized option '${a}'\n` : a.startsWith('-') ? `uname: invalid option -- '${a[1]}'\n` : `uname: extra operand '${a}'\n`);
        ctx.err("Try 'uname --help' for more information.\n");
        return 1;
      }
      for (const l of letters) want.add(l);
    }
    if (!want.size) want.add('s');
    const order = want.has('a') ? ['s', 'n', 'r', 'v', 'm', 'o'] : ['s', 'n', 'r', 'v', 'm', 'p', 'i', 'o'].filter((k) => want.has(k));
    ctx.out(order.map((k) => fields[k]).join(' ') + '\n');
    return 0;
  },
};

export const lscpu: CommandDef = {
  name: 'lscpu',
  summary: 'display information about the CPU architecture',
  run(ctx) {
    const n = perfOf(ctx.state).cpus;
    const rows: [string, string][] = [
      ['Architecture:', 'x86_64'],
      ['  CPU op-mode(s):', '32-bit, 64-bit'],
      ['  Address sizes:', '46 bits physical, 48 bits virtual'],
      ['  Byte Order:', 'Little Endian'],
      ['CPU(s):', String(n)],
      ['  On-line CPU(s) list:', n === 1 ? '0' : `0-${n - 1}`],
      ['Vendor ID:', 'GenuineIntel'],
      ['  Model name:', 'Intel(R) Xeon(R) Platinum 8259CL CPU @ 2.50GHz'],
      ['    CPU family:', '6'],
      ['    Model:', '85'],
      ['    Thread(s) per core:', n > 1 ? '2' : '1'],
      ['    Core(s) per socket:', String(Math.max(1, Math.floor(n / 2)))],
      ['    Socket(s):', '1'],
      ['Virtualization features:', ''],
      ['  Hypervisor vendor:', 'KVM'],
      ['  Virtualization type:', 'full'],
    ];
    ctx.out(rows.map(([k, v]) => (v ? k.padEnd(32) + v : k)).join('\n') + '\n');
    return 0;
  },
};

/** Block devices from the mounted disks (`/dev/sda1` → disk sda, partition sda1). */
export const lsblk: CommandDef = {
  name: 'lsblk',
  summary: 'list block devices (disks and partitions)',
  run(ctx) {
    const hook = storageHooks(ctx.state);
    if (hook) return hook.lsblk(ctx);
    const parts = ctx.state.disks.filter((d) => d.filesystem.startsWith('/dev/'));
    const byDisk = new Map<string, typeof parts>();
    for (const p of parts) {
      const name = p.filesystem.slice(5);
      const disk = name.replace(/(?<=nvme\d+n\d+)p\d+$|(?<=[a-z])\d+$/, '');
      byDisk.set(disk, [...(byDisk.get(disk) ?? []), p]);
    }
    const size = (kb: number) => humanSize(kb * 1024).replace(/\.0(?=[A-Z])/, '');
    let out = 'NAME    MAJ:MIN RM  SIZE RO TYPE MOUNTPOINTS\n';
    let major = 8;
    for (const [disk, ps] of byDisk) {
      const total = ps.reduce((s, p) => s + p.size, 0) + 1024;
      out += `${disk.padEnd(8)}${`${major}:0`.padStart(7)}   0 ${size(total).padStart(4)}  0 disk \n`;
      ps.forEach((p, i) => {
        const name = (i === ps.length - 1 ? '└─' : '├─') + p.filesystem.slice(5);
        out += `${name.padEnd(8)}${`${major}:${i + 1}`.padStart(7)}   0 ${size(p.size).padStart(4)}  0 part ${p.mount}\n`;
      });
      major += 1;
    }
    ctx.out(out);
    return 0;
  },
};

export const mount: CommandDef = {
  name: 'mount',
  summary: 'show mounted file systems (and mount them on machines with disks to set up)',
  run(ctx) {
    const hook = storageHooks(ctx.state);
    if (hook) {
      const code = hook.mount(ctx);
      if (code !== -1) return code;
    }
    const operands = ctx.args.filter((a, i) => !a.startsWith('-') && ctx.args[i - 1] !== '-t');
    if (operands.length) {
      if (ctx.state.user !== 'root') {
        ctx.err('mount: only root can do that\n');
        return 1;
      }
      ctx.err('opsipelago: mounting file systems is not simulated (mount with no arguments lists them)\n');
      return 32;
    }
    const type = ctx.args.includes('-t') ? ctx.args[ctx.args.indexOf('-t') + 1] : undefined;
    const lines = [
      ...ctx.state.disks.map((d) => ({ src: d.filesystem, mnt: d.mount, fs: d.fstype ?? (d.filesystem === 'tmpfs' ? 'tmpfs' : 'ext4'), opts: ctx.state.storage?.mounts.find((m) => m.target === d.mount)?.options ?? (d.filesystem === 'tmpfs' ? 'rw,nosuid,nodev' : 'rw,relatime,discard,errors=remount-ro') })),
      { src: 'proc', mnt: '/proc', fs: 'proc', opts: 'rw,nosuid,nodev,noexec,relatime' },
      { src: 'sysfs', mnt: '/sys', fs: 'sysfs', opts: 'rw,nosuid,nodev,noexec,relatime' },
    ].filter((l) => !type || l.fs === type);
    ctx.out(lines.map((l) => `${l.src} on ${l.mnt} type ${l.fs} (${l.opts})\n`).join(''));
    return 0;
  },
};

export const dpkg: CommandDef = {
  name: 'dpkg',
  summary: 'package manager database (-l [pattern], -s pkg, -L pkg)',
  run(ctx: CommandContext) {
    const [op, ...rest] = ctx.args;
    const pkgs = installed(ctx.state);
    if (op === '-l' || op === '--list') {
      const pats = rest.map((p) => new RegExp('^' + p.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$'));
      const names = Object.keys(pkgs)
        .filter((n) => !pats.length || pats.some((r) => r.test(n)))
        .sort();
      if (!names.length) {
        ctx.err(`dpkg-query: no packages found matching ${rest.join(' ')}\n`);
        return 1;
      }
      let out = 'Desired=Unknown/Install/Remove/Purge/Hold\n| Status=Not/Inst/Conf-files/Unpacked/halF-conf/Half-inst/trig-aWait/Trig-pend\n|/ Err?=(none)/Reinst-required (Status,Err: uppercase=bad)\n';
      out += '||/ Name                 Version                      Architecture Description\n';
      out += '+++-====================-============================-============-================================\n';
      for (const n of names) out += `ii  ${n.padEnd(20)} ${pkgs[n].padEnd(28)} amd64        ${n} package\n`;
      ctx.out(out);
      return 0;
    }
    if (op === '-s' || op === '--status' || op === '-L' || op === '--listfiles') {
      const name = rest[0];
      if (!name) {
        ctx.err(`dpkg: error: --${op === '-s' || op === '--status' ? 'status' : 'listfiles'} needs at least one package name argument\n`);
        return 2;
      }
      if (!(name in pkgs)) {
        ctx.err(`dpkg-query: package '${name}' is not installed and no information is available\n`);
        return 1;
      }
      if (op === '-s' || op === '--status') ctx.out(`Package: ${name}\nStatus: install ok installed\nPriority: optional\nArchitecture: amd64\nVersion: ${pkgs[name]}\n`);
      else ctx.out(`/.\n/usr\n/usr/share/doc/${name}\n`);
      return 0;
    }
    ctx.err(`opsipelago: dpkg supports -l, -s and -L (install packages with apt)\n`);
    return 2;
  },
};

/** Set by the kube pack: a pod's own kernel log (gVisor), or undefined for the host kernel. */
let podKernelLog: (state: import('../../state').SimState) => string | undefined = () => undefined;
export function setPodKernelLog(fn: typeof podKernelLog): void {
  podKernelLog = fn;
}

export const dmesg: CommandDef = {
  name: 'dmesg',
  summary: 'print the kernel ring buffer (root only; containers see their sandbox kernel, if any)',
  run(ctx) {
    const own = podKernelLog(ctx.state);
    if (own !== undefined) {
      ctx.out(own);
      return 0;
    }
    if (ctx.state.user !== 'root' || ctx.state.context) {
      ctx.err('dmesg: read kernel buffer failed: Operation not permitted\n');
      return 1;
    }
    ctx.out('[    0.000000] Linux version 6.8.0-45-generic (buildd@lcy02-amd64-075) (x86_64-linux-gnu-gcc-13 (Ubuntu 13.2.0-23ubuntu4) 13.2.0) #45-Ubuntu SMP PREEMPT_DYNAMIC\n[    0.000000] Command line: BOOT_IMAGE=/vmlinuz-6.8.0-45-generic root=LABEL=cloudimg-rootfs ro console=tty1 console=ttyS0\n[    2.311021] EXT4-fs (sda1): mounted filesystem with ordered data mode. Quota mode: none.\n');
    return 0;
  },
};
