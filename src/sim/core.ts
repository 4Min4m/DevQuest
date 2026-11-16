/** The always-loaded part of the simulator: the shell, the Linux commands, systemd, networking and servers. */
import { linuxCommands } from './commands/linux';
import { perfCommands } from './commands/linux/perf';
import { sudo } from './commands/linux/sudo';
import { apt, aptGet, setMachineShellFactory } from './machines';
import { ssh } from './machines/ssh';
import { netCommands } from './netsim/commands';
import './netsim/resolve';
import { allCommands, registerCore } from './registry';
import { Shell } from './shell/shell';
import { createInitialState, SimState } from './state';
import { systemdCommands } from './systemd';

export { Shell } from './shell/shell';
export * from './state';
export type { RunResult, OutputChunk } from './shell/types';

registerCore([...linuxCommands, sudo, ...systemdCommands, ...netCommands, ...perfCommands, apt, aptGet, ssh]);

/** A shell with every command that is loaded right now (the Linux core plus the loaded packs). */
export function createShell(state: SimState = createInitialState()): Shell {
  return new Shell(state, allCommands());
}

// Managed servers (ssh, Ansible, EC2) run through the same shell.
setMachineShellFactory((state) => createShell(state).spawn(state));
