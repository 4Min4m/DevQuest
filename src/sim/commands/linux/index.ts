import { ln, readlink, realpath, stat } from './links';
import { diff } from './diff';
import { file, gunzip, gzip, tar, zcat } from './archive';
import { base64 } from './base64';
import { unzip, zip } from './zip';
import { md5sum, sha1sum, sha256sum } from './hash';
import { jq } from './jq';
import { sysctl } from './sysctl';
import { dmesg, dpkg, lsblk, lscpu, mount, uname } from './sysinfo';
import { bc, paste } from './paste';
import { less, man, more, nohup } from './pager';
import type { CommandDef } from '../../shell/types';
import { awk } from './awk';
import { bracket, testCmd } from './test';
import { cut } from './cut';
import { basename, dirname, seq } from './paths';
import { tr } from './tr';
import { xargs } from './xargs';
import { cat } from './cat';
import { cd, pwd } from './cd';
import { chmod } from './chmod';
import { chown } from './chown';
import { cp } from './cp';
import { curl } from './curl';
import { df, du } from './disk';
import { echo, printf } from './echo';
import { env, exportCmd, printenv, unset } from './env';
import { find } from './find';
import { grep } from './grep';
import { head, tail } from './headtail';
import { kill } from './kill';
import { ls } from './ls';
import { clear, exit, falseCmd, help, history, nano, sleep, trueCmd, vi, vim } from './misc';
import { mkdir } from './mkdir';
import { mv } from './mv';
import { ps } from './ps';
import { rm } from './rm';
import { sed, tee } from './sed';
import { sort } from './sort';
import { touch } from './touch';
import { uniq } from './uniq';
import { id, whoami } from './user';
import { wc } from './wc';

export const linuxCommands: CommandDef[] = [
  ls, cd, pwd, cat, echo, printf, touch, mkdir, rm, cp, mv, head, tail, grep, find, wc, sort, uniq,
  sed, tee, chmod, chown, ps, kill, whoami, id, env, printenv, exportCmd, unset, df, du, curl,
  help, history, clear, trueCmd, falseCmd, sleep, exit, nano, vi, vim, testCmd, bracket,
  cut, tr, awk, xargs, seq, basename, dirname, base64,
  ln, readlink, realpath, stat, diff, tar, gzip, gunzip, zcat, file, zip, unzip,
  md5sum, sha1sum, sha256sum, jq, uname, lscpu, lsblk, mount, dmesg, dpkg, paste, bc, less, more, man, nohup, sysctl,
];
