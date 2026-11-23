/** The always-loaded part of the simulator: the shell, the Linux commands, systemd, networking and servers. */
import { linuxCommands } from './commands/linux';
import { perfCommands } from './commands/linux/perf';
import { sudo } from './commands/linux/sudo';
import { crontab, date } from './cron/commands';
import { nginxCommand, setNginxAnswerer } from './web/nginx';
import { iptablesCommands } from './fw/iptables';
import { bindCommands } from './dns/bind';
import { answerOnMachine } from './systemd';
import { cronTick } from './cron/engine';
import { logrotate } from './cron/logrotate';
import { apt, aptCache, aptGet, aptMark, setMachineShellFactory } from './machines';
import { ssh } from './machines/ssh';
import { scp, sshKeygen } from './machines/scp';
import { netCommands } from './netsim/commands';
import { nc } from './netsim/nc';
import './netsim/resolve';
import './netsim/routinggate';
import { allCommands, registerCore, registerTick } from './registry';
import { Shell } from './shell/shell';
import { createInitialState, SimState } from './state';
import { systemdCommands } from './systemd';
import { userCommands } from './users/commands';
import { visudo } from './users/visudo';

export { Shell } from './shell/shell';
export * from './state';
export type { RunResult, OutputChunk } from './shell/types';

registerCore([...linuxCommands, sudo, ...userCommands, visudo, crontab, date, logrotate, nginxCommand, ...iptablesCommands, ...bindCommands, ...systemdCommands, ...netCommands, nc, ...perfCommands, apt, aptGet, aptMark, aptCache, ssh, scp, sshKeygen]);

/** A shell with every command that is loaded right now (the Linux core plus the loaded packs). */
export function createShell(state: SimState = createInitialState()): Shell {
  return new Shell(state, allCommands());
}

// nginx proxies to neighbour machines through the same HTTP answering code curl uses.
setNginxAnswerer((m, port, path, req) => answerOnMachine(m, port, path, req));

// The cron daemon catches up after every command.
registerTick(cronTick);

// Managed servers (ssh, Ansible, EC2) run through the same shell.
setMachineShellFactory((state) => createShell(state).spawn(state));
