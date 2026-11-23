import { registerPack } from '../registry';
import { setStorageHooks } from '../storagehook';
import { blkid, dd, e2fsck, e2label, fallocate, mke2fs, mkfsCmd, mkfsExt4, mkfsOther, mkfsXfs, mkswap, resize2fs, swapKb, swapoff, swapon, xfsGrowfs } from '../storage/fs';
import { lsblkCommand } from '../storage/lsblk';
import { lvcreate, lvdisplay, lvextend, lvmNotSimulated, lvreduce, lvremove, lvresize, lvs, pvcreate, pvdisplay, pvremove, pvs, vgcreate, vgdisplay, vgextend, vgremove, vgs } from '../storage/lvm';
import { findmnt, mountCommand, umount } from '../storage/mount';
import { fdisk, parted, partprobe, wipefs } from '../storage/partition';

registerPack('storage', [
  parted, fdisk, partprobe, wipefs,
  mkfsCmd, mkfsExt4, mkfsXfs, mke2fs, ...mkfsOther, mkswap, swapon, swapoff, blkid, resize2fs, e2fsck, xfsGrowfs, e2label, fallocate, dd,
  umount, findmnt,
  pvcreate, pvs, pvdisplay, pvremove, vgcreate, vgextend, vgs, vgdisplay, vgremove, lvcreate, lvextend, lvresize, lvreduce, lvs, lvdisplay, lvremove, ...lvmNotSimulated,
]);

setStorageHooks({ lsblk: lsblkCommand, mount: mountCommand, swapKb });
