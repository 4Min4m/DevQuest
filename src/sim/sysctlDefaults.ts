/** Kernel parameters a fresh Ubuntu machine shows under /proc/sys (the ones sysctl knows here). */
export const SYSCTL_DEFAULTS: Record<string, string> = {
  'fs.file-max': '9223372036854775807',
  'fs.inotify.max_user_watches': '524288',
  'kernel.pid_max': '4194304',
  'kernel.panic': '0',
  'net.core.somaxconn': '4096',
  'net.ipv4.conf.all.forwarding': '0',
  'net.ipv4.conf.all.rp_filter': '2',
  'net.ipv4.icmp_echo_ignore_all': '0',
  'net.ipv4.ip_forward': '0',
  'net.ipv4.ip_local_port_range': '32768\t60999',
  'net.ipv4.tcp_syncookies': '1',
  'net.ipv6.conf.all.disable_ipv6': '0',
  'net.ipv6.conf.all.forwarding': '0',
  'vm.max_map_count': '65530',
  'vm.overcommit_memory': '0',
  'vm.swappiness': '60',
};

/** The /proc/sys tree as a nested object of file contents (for the initial filesystem). */
export interface SysTree { [name: string]: string | SysTree }

export function sysctlTree(): SysTree {
  const root: SysTree = {};
  for (const [key, value] of Object.entries(SYSCTL_DEFAULTS)) {
    const parts = key.split('.');
    let dir = root;
    for (const p of parts.slice(0, -1)) dir = (dir[p] ??= {}) as SysTree;
    dir[parts[parts.length - 1]] = value + '\n';
  }
  return root;
}
