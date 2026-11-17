/** Default account files (kept free of imports so `state.ts` can use them). */

/** What the machine ships with: root and the sudo group may do everything. */
export const DEFAULT_SUDOERS =
  '#\n# This file MUST be edited with the \'visudo\' command as root.\n#\n' +
  'Defaults\tenv_reset\nDefaults\tmail_badpass\n' +
  'Defaults\tsecure_path="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"\n\n' +
  '# User privilege specification\nroot\tALL=(ALL:ALL) ALL\n\n' +
  '# Allow members of group sudo to execute any command\n%sudo\tALL=(ALL:ALL) ALL\n\n' +
  '# See sudoers(5) for more information on "@include" directives:\n@includedir /etc/sudoers.d\n';
