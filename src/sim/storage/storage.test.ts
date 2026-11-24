import { describe, expect, it } from 'vitest';
import { makeShell } from '../testing';
import { seedStorage } from './seed';
import { bootReport } from './mount';

const box = (disks: Record<string, string> = { sdb: '5G', sdc: '5G' }) => {
  const t = makeShell();
  seedStorage(t.state, disks);
  return t;
};

describe('partitions', () => {
  it('parted makes a GPT label and partitions; lsblk and fdisk -l show them', () => {
    const t = box();
    t.setup('sudo parted -s /dev/sdb mklabel gpt mkpart data ext4 1MiB 2GiB mkpart logs 2GiB 100%', 'sudo parted -s /dev/sdb set 2 lvm on');
    const l = t.run('lsblk');
    expect(l.out).toContain('NAME   MAJ:MIN RM  SIZE RO TYPE MOUNTPOINTS');
    expect(l.out).toContain('sdb      8:16   0    5G  0 disk \n├─sdb1   8:17   0    2G  0 part \n└─sdb2   8:18   0    3G  0 part \n');
    expect(l.out).toContain('└─sda1   8:1    0   20G  0 part /\n');
    const f = t.run('sudo fdisk -l /dev/sdb');
    expect(f.out).toContain('Disk /dev/sdb: 5 GiB, 5368709120 bytes, 10485760 sectors');
    expect(f.out).toContain('Disklabel type: gpt');
    expect(f.out).toMatch(/\/dev\/sdb1\s+2048\s+4194303\s+4192256\s+2G Linux filesystem/);
    expect(f.out).toMatch(/\/dev\/sdb2 .* Linux LVM/);
    expect(t.run('sudo parted -s /dev/sdb print').out).toMatch(/Partition Table: gpt[\s\S]*1\s+1049kB\s+2147MB\s+2146MB\s+data/);
    expect(t.run('ls /dev/sdb1 /dev/sdb2').code).toBe(0);
  });

  it('parted errors: overlap, outside the disk, no label, not root, missing device', () => {
    const t = box();
    expect(t.run('parted -s /dev/sdb print').err).toBe('Error: Error opening /dev/sdb: Permission denied\n');
    expect(t.run('sudo parted -s /dev/sdz print').err).toBe('Error: Could not stat device /dev/sdz - No such file or directory.\n');
    expect(t.run('sudo parted -s /dev/sdb print').err).toBe('Error: /dev/sdb: unrecognised disk label\n');
    t.setup('sudo parted -s /dev/sdb mklabel gpt mkpart a 1MiB 3GiB');
    expect(t.run('sudo parted -s /dev/sdb mkpart b 2GiB 4GiB').err).toBe("Error: Can't have overlapping partitions.\n");
    expect(t.run('sudo parted -s /dev/sdb mkpart b 3GiB 9GiB').err).toBe('Error: The location 9GiB is outside of the device /dev/sdb.\n');
    expect(t.run('sudo parted -s /dev/sda mklabel gpt').err).toBe('Error: Partition(s) on /dev/sda are being used.\n');
  });

  it('fdisk takes its answers from stdin', () => {
    const t = box();
    const r = t.run("printf 'g\\nn\\n\\n\\n+1G\\nt\\nlvm\\nw\\n' | sudo fdisk /dev/sdc");
    expect(r.code).toBe(0);
    expect(r.out).toContain("Created a new partition 1 of type 'Linux filesystem' and of size 1 GiB.");
    expect(r.out).toContain("Changed type of partition 'Linux filesystem' to 'Linux LVM'.");
    expect(r.out).toContain('The partition table has been altered.');
    expect(t.run('lsblk /dev/sdc').out).toMatch(/└─sdc1\s+8:33\s+0\s+1G\s+0 part/);
    expect(t.run('sudo fdisk /dev/sdc').err).toContain("fdisk's dialog is not simulated");
  });
});

describe('filesystems and mounts', () => {
  it('mkfs, mount, files live on the filesystem; umount brings the old directory back', () => {
    const t = box();
    t.setup('sudo parted -s /dev/sdb mklabel gpt mkpart data 1MiB 100%', 'sudo mkfs.ext4 -L data /dev/sdb1', 'sudo mkdir -p /srv/data', 'echo hidden | sudo tee /srv/data/old.txt');
    t.setup('sudo mount /dev/sdb1 /srv/data', 'echo hello | sudo tee /srv/data/new.txt');
    expect(t.run('ls -1 /srv/data').out).toBe('lost+found\nnew.txt\n');
    expect(t.run('df -h /srv/data').out).toMatch(/\/dev\/sdb1\s+4\.8G\s+28K\s+4\.8G\s+1% \/srv\/data/);
    expect(t.run('mount').out).toContain('/dev/sdb1 on /srv/data type ext4 (rw,relatime)');
    expect(t.run('findmnt /srv/data').out).toMatch(/TARGET\s+SOURCE\s+FSTYPE OPTIONS\n\/srv\/data \/dev\/sdb1 ext4\s+rw,relatime/);
    expect(t.run('lsblk -f /dev/sdb').out).toMatch(/└─sdb1 ext4\s+1\.0\s+data\s+[0-9a-f-]{36}\s+4\.8G\s+1% \/srv\/data/);
    expect(t.run('sudo blkid /dev/sdb1').out).toMatch(/^\/dev\/sdb1: LABEL="data" UUID="[0-9a-f-]{36}" BLOCK_SIZE="4096" TYPE="ext4" PARTLABEL="data" PARTUUID="[0-9a-f-]{36}"\n$/);
    // busy while inside it
    t.setup('cd /srv/data');
    expect(t.run('sudo umount /srv/data').err).toBe('umount: /srv/data: target is busy.\n');
    t.setup('cd /', 'sudo umount /srv/data');
    expect(t.run('ls -1 /srv/data').out).toBe('old.txt\n');
    t.setup('sudo mount LABEL=data /srv/data');
    expect(t.run('cat /srv/data/new.txt').out).toBe('hello\n');
  });

  it('mount errors match util-linux', () => {
    const t = box();
    t.setup('sudo parted -s /dev/sdb mklabel gpt mkpart a 1MiB 2GiB mkpart b 2GiB 4GiB', 'sudo mkdir /mnt/x');
    expect(t.run('mount /dev/sdb1 /mnt/x').err).toBe('mount: /mnt/x: must be superuser to use mount.\n');
    expect(t.run('sudo mount /dev/sdb1 /mnt/nope').err).toBe('mount: /mnt/nope: mount point does not exist.\n');
    expect(t.run('sudo mount /dev/sdz1 /mnt/x').err).toBe('mount: /mnt/x: special device /dev/sdz1 does not exist.\n');
    const r = t.run('sudo mount /dev/sdb1 /mnt/x');
    expect(r.code).toBe(32);
    expect(r.err).toContain('mount: /mnt/x: wrong fs type, bad option, bad superblock on /dev/sdb1, missing codepage or helper program, or other error.');
    t.setup('sudo mkfs.xfs /dev/sdb2');
    expect(t.run('sudo mount -t ext4 /dev/sdb2 /mnt/x').err).toContain('wrong fs type');
    expect(t.run('sudo mount UUID=nope /mnt/x').err).toBe("mount: /mnt/x: can't find UUID=nope.\n");
    t.setup('sudo mount /dev/sdb2 /mnt/x');
    expect(t.run('sudo mkfs.ext4 /dev/sdb2').err).toBe('/dev/sdb2 is mounted; will not make a filesystem here!\n');
    expect(t.run('sudo umount /mnt/y').err).toBe('umount: /mnt/y: no mount point specified.\n');
    t.setup('sudo umount /dev/sdb2');
    expect(t.run('sudo umount /mnt/x').err).toBe('umount: /mnt/x: not mounted.\n');
  });

  it('mkfs refuses to overwrite without -f / confirmation', () => {
    const t = box();
    t.setup('sudo parted -s /dev/sdb mklabel gpt mkpart a 1MiB 2GiB', 'sudo mkfs.ext4 /dev/sdb1');
    const x = t.run('sudo mkfs.xfs /dev/sdb1');
    expect(x.err).toBe('mkfs.xfs: /dev/sdb1 appears to contain an existing filesystem (ext4).\nmkfs.xfs: Use the -f option to force overwrite.\n');
    expect(t.run('sudo mkfs.xfs -f /dev/sdb1').code).toBe(0);
    expect(t.run('sudo mkfs.ext4 /dev/sdb1').out).toContain('/dev/sdb1 contains a xfs file system\nProceed anyway? (y,N) ');
    expect(t.run('echo y | sudo mkfs.ext4 /dev/sdb1').code).toBe(0);
    expect(t.run('sudo blkid -s TYPE -o value /dev/sdb1').out).toBe('ext4\n');
    // -q: no report on success
    expect(t.run('sudo mkfs.xfs -q -f /dev/sdb1')).toMatchObject({ out: '', err: '', code: 0 });
    expect(t.run('echo y | sudo mkfs.ext4 -q /dev/sdb1')).toMatchObject({ out: '/dev/sdb1 contains a xfs file system\nProceed anyway? (y,N) \n', code: 0 });
  });

  it('fstab: mount -a, findmnt --verify, the boot report', () => {
    const t = box();
    t.setup('sudo parted -s /dev/sdb mklabel gpt mkpart a 1MiB 2GiB', 'sudo mkfs.xfs /dev/sdb1', 'sudo mkdir /data');
    const uuid = t.run('sudo blkid -s UUID -o value /dev/sdb1').out.trim();
    t.setup(`echo 'UUID=${uuid} /data xfs defaults 0 0' | sudo tee -a /etc/fstab`);
    expect(t.run('sudo findmnt --verify').out).toBe('Success, no errors or warnings detected\n');
    t.setup('sudo mount -a');
    expect(t.run('findmnt -n -o TARGET /data').code).toBe(0);
    expect(bootReport(t.state).every((r) => r.ok)).toBe(true);
    t.setup("sudo sed -i 's/ xfs / ext4 /' /etc/fstab", 'echo "UUID=0000-bad /backup ext4 defaults 0 2" | sudo tee -a /etc/fstab');
    const v = t.run('sudo findmnt --verify');
    expect(v.code).toBe(1);
    expect(v.out).toContain('/data\n   [W] ext4 does not match with on-disk xfs\n');
    expect(v.out).toContain('/backup\n   [E] unreachable on boot required target: No such file or directory\n   [E] unreachable on-disk source: UUID=0000-bad\n');
    expect(v.out).toContain('0 parse errors, 2 errors, 1 warning');
    t.setup('sudo umount /data');
    const a = t.run('sudo mount -a');
    expect(a.code).toBe(32);
    expect(a.err).toContain('mount: /data: wrong fs type');
    expect(a.err).toContain('mount: /backup: mount point does not exist.');
  });
});

describe('LVM', () => {
  it('pvcreate, vgcreate, lvcreate, mkfs, mount; pvs/vgs/lvs; lsblk tree', () => {
    const t = box();
    t.setup('sudo pvcreate /dev/sdb /dev/sdc');
    expect(t.run('sudo pvs').out).toBe('  PV         VG Fmt  Attr PSize PFree\n  /dev/sdb      lvm2 ---  5.00g 5.00g\n  /dev/sdc      lvm2 ---  5.00g 5.00g\n');
    expect(t.run('sudo vgcreate data /dev/sdb /dev/sdc').out).toBe('  Volume group "data" successfully created\n');
    expect(t.run('sudo lvcreate -n app -L 6G data').out).toBe('  Logical volume "app" created.\n');
    expect(t.run('sudo vgs').out).toBe('  VG   #PV #LV #SN Attr   VSize VFree\n  data   2   1   0 wz--n- 9.99g 3.99g\n');
    t.setup('sudo mkfs.ext4 /dev/data/app', 'sudo mkdir /srv/app', 'sudo mount /dev/data/app /srv/app');
    expect(t.run('sudo lvs').out).toMatch(/app\s+data -wi-ao----\s+6\.00g/);
    const l = t.run('lsblk /dev/sdb /dev/sdc').out;
    expect(l).toContain('sdb          8:16   0    5G  0 disk \n└─data-app 252:0    0    6G  0 lvm  /srv/app\nsdc');
    expect(t.run('df -h /srv/app').out).toContain('/dev/mapper/data-app');
    expect(t.run('ls -l /dev/data/app').out).toContain('-> ../mapper/data-app');
  });

  it('lvextend -r grows LV and filesystem; without -r df keeps the old size until resize2fs', () => {
    const t = box({ sdb: '4G', sdc: '4G' });
    t.setup('sudo vgcreate data /dev/sdb', 'sudo lvcreate -n app -l 100%FREE data', 'sudo mkfs.ext4 /dev/data/app', 'sudo mkdir /srv/app', 'sudo mount /dev/data/app /srv/app');
    expect(t.run('sudo lvextend -L +1G data/app').err).toBe('  Insufficient free space: 256 extents needed, but only 0 available\n');
    t.setup('sudo vgextend data /dev/sdc');
    const r = t.run('sudo lvextend -L +2G /dev/data/app');
    expect(r.out).toBe('  Size of logical volume data/app changed from <4.00 GiB (1023 extents) to <6.00 GiB (1535 extents).\n  Logical volume data/app successfully resized.\n');
    expect(t.run('df -h /srv/app').out).toMatch(/data-app\s+3\.\dG/);
    const g = t.run('sudo resize2fs /dev/mapper/data-app');
    expect(g.out).toContain('Filesystem at /dev/mapper/data-app is mounted on /srv/app; on-line resizing required');
    expect(t.run('df -h /srv/app').out).toMatch(/data-app\s+5\.\dG/);
    const r2 = t.run('sudo lvextend -r -l +100%FREE data/app');
    expect(r2.code).toBe(0);
    expect(r2.out).toContain('The filesystem on /dev/mapper/data-app is now');
    expect(t.run("sudo vgs").out).toMatch(/data\s+2\s+1\s+0 wz--n- 7\.99g\s+0 $/m);
  });

  it('LVM errors', () => {
    const t = box();
    expect(t.run('pvs').err).toContain('Running as a non-root user');
    expect(t.run('sudo vgcreate data /dev/sdz').err).toBe('  No device found for /dev/sdz.\n');
    t.setup('sudo vgcreate data /dev/sdb');
    expect(t.run('sudo vgcreate data /dev/sdc').err).toContain('A volume group called data already exists.');
    expect(t.run('sudo vgextend other /dev/sdc').err).toBe('  Volume group "other" not found\n  Cannot process volume group other\n');
    expect(t.run('sudo lvcreate -n big -L 8G data').err).toBe('  Volume group "data" has insufficient free space (1279 extents): 2048 required.\n');
    t.setup('sudo lvcreate -n app -L 1G data', 'sudo mkfs.xfs /dev/data/app', 'sudo mkdir /a', 'sudo mount /dev/data/app /a');
    expect(t.run('sudo lvremove -y data/app').err).toBe('  Logical volume data/app contains a filesystem in use.\n');
    expect(t.run('sudo pvremove /dev/sdb').err).toContain('PV /dev/sdb is used by VG data so please use vgreduce first.');
    expect(t.run('sudo mount /dev/sdb /mnt').err).toBe("mount: /mnt: unknown filesystem type 'LVM2_member'.\n");
    t.setup('sudo umount /a', 'sudo lvremove -y data/app');
    expect(t.run('sudo lvs').out).toBe('');
  });
});

describe('swap', () => {
  it('swap partition and swap file: mkswap, swapon, free, fstab', () => {
    const t = box();
    t.setup('sudo parted -s /dev/sdb mklabel gpt mkpart swap linux-swap 1MiB 1025MiB');
    expect(t.run('sudo mkswap /dev/sdb1').out).toMatch(/^Setting up swapspace version 1, size = 1024 MiB \(1073737728 bytes\)\nno label, UUID=[0-9a-f-]{36}\n$/);
    t.setup('sudo swapon /dev/sdb1');
    expect(t.run('swapon --show').out).toMatch(/NAME\s+TYPE\s+SIZE USED PRIO\n\/dev\/sdb1 partition\s+1G\s+0B\s+-2/);
    expect(t.run('free -m').out).toMatch(/Swap:\s+\d+/);
    expect(t.run('sudo swapon /dev/sdb1').err).toBe('swapon: /dev/sdb1: swapon failed: Device or resource busy\n');
    t.setup('sudo fallocate -l 512M /swapfile', 'sudo chmod 600 /swapfile', 'sudo mkswap /swapfile', 'sudo swapon /swapfile');
    expect(t.run('swapon --show').out).toContain('/swapfile file');
    expect(t.run('lsblk /dev/sdb').out).toContain('[SWAP]');
    t.setup('echo "/swapfile none swap sw 0 0" | sudo tee -a /etc/fstab', 'sudo swapoff /swapfile', 'sudo swapon -a');
    expect(t.state.storage!.swaps).toContain('/swapfile');
    expect(t.run('sudo swapon /dev/sdc').err).toBe('swapon: /dev/sdc: read swap header failed\n');
  });
});

describe('more tools', () => {
  it('wipefs lists and erases signatures; refuses a busy device', () => {
    const t = box();
    t.setup('sudo parted -s /dev/sdb mklabel gpt mkpart a 1MiB 2GiB', 'sudo mkfs.ext4 /dev/sdb1');
    expect(t.run('sudo wipefs /dev/sdb1').out).toMatch(/^DEVICE OFFSET TYPE UUID LABEL\nsdb1 0x438 ext4 [0-9a-f-]{36} \n$/);
    t.setup('sudo mount /dev/sdb1 /mnt');
    expect(t.run('sudo wipefs -a /dev/sdb1').err).toBe('wipefs: error: /dev/sdb1: probing initialization failed: Device or resource busy\n');
    t.setup('sudo umount /mnt');
    expect(t.run('sudo wipefs -a /dev/sdb1').out).toBe('/dev/sdb1: 2 bytes were erased at offset 0x00000438 (ext4): 53 ef\n');
    expect(t.run('sudo wipefs -a /dev/sdb').out).toContain('(PMBR): 55 aa');
    expect(t.run('lsblk -n -o NAME /dev/sdb').out).toBe('sdb\n');
  });

  it('resize2fs offline needs e2fsck -f first; xfs_growfs needs a mounted xfs', () => {
    const t = box();
    t.setup('sudo vgcreate vg /dev/sdb', 'sudo lvcreate -n a -L 1G vg', 'sudo lvcreate -n b -L 1G vg', 'sudo mkfs.ext4 /dev/vg/a', 'sudo mkfs.xfs /dev/vg/b', 'sudo lvextend -L 2G vg/a', 'sudo lvextend -l +50%FREE vg/b');
    expect(t.run('sudo resize2fs /dev/vg/a').out).toContain("Please run 'e2fsck -f /dev/mapper/vg-a' first.");
    t.setup('sudo e2fsck -f /dev/vg/a');
    expect(t.run('sudo resize2fs /dev/vg/a').out).toContain('The filesystem on /dev/mapper/vg-a is now 524288 (4k) blocks long.');
    expect(t.run('sudo resize2fs /dev/vg/b').err).toContain('Bad magic number in super-block');
    expect(t.run('sudo xfs_growfs /dev/vg/b').err).toBe('xfs_growfs: /dev/mapper/vg-b is not a mounted XFS filesystem\n');
    t.setup('sudo mount /dev/vg/b /mnt');
    expect(t.run('sudo xfs_growfs /mnt').out).toContain('data blocks changed from 262144 to');
    expect(t.run('sudo lvs').out).toMatch(/b\s+vg -wi-ao----\s+<2\.00g/);
  });

  it('blkid -U / -L, e2label, findmnt -s, fdisk -l as a user', () => {
    const t = box();
    t.setup('sudo mkfs.ext4 -F -L backup /dev/sdc');
    const uuid = t.run('blkid -s UUID -o value /dev/sdc').out.trim();
    expect(t.run(`blkid -U ${uuid}`).out).toBe('/dev/sdc\n');
    expect(t.run('blkid -L backup').out).toBe('/dev/sdc\n');
    t.setup('sudo e2label /dev/sdc archive');
    expect(t.run('e2label /dev/sdc').out).toBe('archive\n');
    expect(t.run('findmnt -s').out).toMatch(/TARGET\s+SOURCE\s+FSTYPE\s+OPTIONS\n\/\s+LABEL=cloudimg-rootfs\s+ext4/);
    expect(t.run('fdisk -l').err).toBe('fdisk: cannot open /dev/sda: Permission denied\n');
    expect(t.run('ls /dev/disk/by-uuid').out).toContain(uuid);
  });
});
