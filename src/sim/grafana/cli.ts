/** `grafana` (cli admin reset-admin-password, plugins ls, -v) and the deprecated `grafana-cli` / `grafana-server`. */
import type { CommandContext, CommandDef } from '../shell/types';
import { DB, newDb } from './config';
import { GRAFANA_COMMIT, GRAFANA_VERSION } from './types';

const installed = (ctx: CommandContext, bin: string) => ctx.vfs.exists(bin);

function cli(ctx: CommandContext, args: string[]): number {
  const [group, cmd, ...rest] = args;
  if (!group || group === '--help' || group === '-h') {
    ctx.out('NAME:\n   Grafana CLI\n\nUSAGE:\n   grafana cli [command options] [arguments...]\n\nCOMMANDS:\n   plugins  Manage plugins for grafana\n   admin    Grafana admin commands\n   help, h  Shows a list of commands or help for one command\n');
    return 0;
  }
  if (group === 'admin' && (cmd === 'reset-admin-password' || cmd === 'reset-password')) {
    const pw = rest.filter((a) => !a.startsWith('-'))[0];
    if (!pw) {
      ctx.err('Error: ✗ missing arguments\n');
      return 1;
    }
    if (!ctx.vfs.isRoot) {
      ctx.err(`Error: ✗ failed to initialize runner: failed to connect to database: open ${DB}: permission denied\n`);
      return 1;
    }
    if (pw.length < 4) {
      ctx.err('Error: ✗ new password is too short\n');
      return 1;
    }
    const db = (ctx.state.grafana ??= newDb());
    const admin = db.users.find((u) => u.id === 1) ?? db.users[0];
    admin.password = pw;
    ctx.out('\nAdmin password changed successfully ✔\n\n');
    return 0;
  }
  if (group === 'admin') {
    ctx.err(`Error: ✗ opsipelago: grafana cli admin ${cmd ?? ''} is not simulated (reset-admin-password is)\n`);
    return 1;
  }
  if (group === 'plugins' && (cmd === 'ls' || cmd === 'list')) {
    ctx.out('installed plugins:\n');
    return 0;
  }
  if (group === 'plugins') {
    ctx.err(`Error: ✗ opsipelago: grafana cli plugins ${cmd ?? ''} is not simulated (it downloads from grafana.com)\n`);
    return 1;
  }
  ctx.err(`Error: ✗ unknown command "${group}"\n`);
  return 1;
}

export const grafana: CommandDef = {
  name: 'grafana',
  summary: 'Grafana server binary: grafana cli admin reset-admin-password, plugins ls, -v (the server runs as grafana-server)',
  run(ctx) {
    if (!installed(ctx, '/usr/sbin/grafana')) {
      ctx.err("Command 'grafana' not found, but can be installed with:\n\nsudo apt install grafana\n");
      return 127;
    }
    const [sub, ...rest] = ctx.args;
    if (sub === '-v' || sub === '--version' || sub === '-V') {
      ctx.out(`grafana version ${GRAFANA_VERSION}\n`);
      return 0;
    }
    if (sub === 'cli') return cli(ctx, rest);
    if (sub === 'server') {
      ctx.err('opsipelago: run Grafana as a service instead: sudo systemctl start grafana-server\n');
      return 1;
    }
    ctx.out('NAME:\n   grafana - Grafana server and command line interface\n\nUSAGE:\n   grafana [command] [options]\n\nCOMMANDS:\n   cli      run the grafana cli\n   server   run the grafana server\n');
    return sub ? 1 : 0;
  },
};

export const grafanaCli: CommandDef = {
  name: 'grafana-cli',
  summary: "deprecated wrapper for 'grafana cli'",
  run(ctx) {
    if (!installed(ctx, '/usr/sbin/grafana-cli')) {
      ctx.err("Command 'grafana-cli' not found, but can be installed with:\n\nsudo apt install grafana\n");
      return 127;
    }
    ctx.err("Deprecation warning: The standalone 'grafana-cli' program is deprecated and will be removed in the future. Please update all uses of 'grafana-cli' to 'grafana cli'\n");
    return cli(ctx, ctx.args);
  },
};

export const grafanaServer: CommandDef = {
  name: 'grafana-server',
  summary: "deprecated wrapper for 'grafana server' (runs as the grafana-server service)",
  run(ctx) {
    if (!installed(ctx, '/usr/sbin/grafana-server')) {
      ctx.err("Command 'grafana-server' not found, but can be installed with:\n\nsudo apt install grafana\n");
      return 127;
    }
    if (ctx.args.includes('-v') || ctx.args.includes('--version')) {
      ctx.out(`Version ${GRAFANA_VERSION} (commit: ${GRAFANA_COMMIT}, branch: HEAD)\n`);
      return 0;
    }
    ctx.err("Deprecation warning: The standalone 'grafana-server' program is deprecated and will be removed in the future. Please update all uses of 'grafana-server' to 'grafana server'\nopsipelago: run Grafana as a service instead: sudo systemctl start grafana-server\n");
    return 1;
  },
};
