/**
 * logrotate: rotates the logs a configuration names (`app.log` → `app.log.1` → `app.log.2.gz`...),
 * keeps `rotate N` old ones, and remembers when each log was last rotated in its state file.
 * Compression only changes the name here (`.gz`): the content stays readable for `zcat`-less labs.
 */
import { expandGlob } from '../shell/glob';
import type { CommandContext, CommandDef } from '../shell/types';
import { errText } from '../commands/linux/util';
import { Vfs } from '../vfs/vfs';

const STATE_FILE = '/var/lib/logrotate/status';
const PERIODS: Record<string, number> = { hourly: 3600_000, daily: 86400_000, weekly: 7 * 86400_000, monthly: 30 * 86400_000, yearly: 365 * 86400_000 };

interface Rules {
  period: string;
  rotate: number;
  compress: boolean;
  delaycompress: boolean;
  missingok: boolean;
  notifempty: boolean;
  copytruncate: boolean;
  /** Minimum size in bytes that triggers a rotation regardless of age. */
  size?: number;
  create?: { mode?: number; owner?: string; group?: string };
  postrotate: string[];
}

interface Block {
  patterns: string[];
  rules: Rules;
}

const defaults = (): Rules => ({ period: 'weekly', rotate: 4, compress: false, delaycompress: false, missingok: false, notifempty: false, copytruncate: false, postrotate: [] });

function parseSize(text: string): number | null {
  const m = /^(\d+)([kMG]?)$/.exec(text);
  return m ? Number(m[1]) * ({ '': 1, k: 1024, M: 1024 ** 2, G: 1024 ** 3 } as Record<string, number>)[m[2]] : null;
}

/** Apply one directive to a rule set; returns an error message for unknown or malformed ones. */
function directive(rules: Rules, words: string[]): string | null {
  const [name, ...args] = words;
  switch (name) {
    case 'hourly':
    case 'daily':
    case 'weekly':
    case 'monthly':
    case 'yearly':
      rules.period = name;
      return null;
    case 'rotate':
      if (!/^\d+$/.test(args[0] ?? '')) return `bad rotation count '${args[0] ?? ''}'`;
      rules.rotate = Number(args[0]);
      return null;
    case 'size':
    case 'minsize':
    case 'maxsize': {
      const size = parseSize(args[0] ?? '');
      if (size === null) return `unknown unit '${(args[0] ?? '').replace(/^\d+/, '')}'`;
      rules.size = size;
      return null;
    }
    case 'compress':
    case 'delaycompress':
    case 'missingok':
    case 'notifempty':
    case 'copytruncate':
      rules[name] = true;
      return null;
    case 'nocompress':
      rules.compress = false;
      return null;
    case 'ifempty':
      rules.notifempty = false;
      return null;
    case 'create':
      rules.create = { mode: args[0] && /^[0-7]{3,4}$/.test(args[0]) ? parseInt(args[0], 8) : undefined, owner: args[1], group: args[2] };
      return null;
    case 'nocreate':
      rules.create = undefined;
      return null;
    case 'dateext':
    case 'sharedscripts':
    case 'su':
    case 'nomail':
    case 'olddir':
    case 'include':
      return null;
    default:
      return `unknown option '${name}' -- ignoring line`;
  }
}

/** Parse a logrotate configuration. Errors carry the 1-based line. */
export function parseConfig(text: string, file: string): { blocks: Block[]; errors: string[] } {
  const blocks: Block[] = [];
  const errors: string[] = [];
  const global = defaults();
  let current: Block | null = null;
  let script: string[] | null = null;
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (script) {
      if (line === 'endscript') script = null;
      else script.push(line);
      return;
    }
    if (!line || line.startsWith('#')) return;
    if (!current) {
      if (line.endsWith('{')) {
        const patterns = line.slice(0, -1).trim().split(/\s+/).filter(Boolean);
        if (!patterns.length) errors.push(`error: ${file}:${i + 1} lines must begin with a keyword or a filename (possibly in double quotes)`);
        current = { patterns, rules: { ...global, postrotate: [] } };
        return;
      }
      const problem = directive(global, line.split(/\s+/));
      if (problem) errors.push(`error: ${file}:${i + 1} ${problem}`);
      return;
    }
    if (line === '}') {
      blocks.push(current);
      current = null;
      return;
    }
    if (line === 'postrotate' || line === 'prerotate' || line === 'firstaction' || line === 'lastaction') {
      script = line === 'postrotate' ? current.rules.postrotate : [];
      return;
    }
    const problem = directive(current.rules, line.split(/\s+/));
    if (problem) errors.push(`error: ${file}:${i + 1} ${problem}`);
  });
  if (current) errors.push(`error: ${file}: missing closing brace '}'`);
  return { blocks, errors };
}

function readState(vfs: Vfs): Record<string, number> {
  const out: Record<string, number> = {};
  if (!vfs.exists(STATE_FILE)) return out;
  for (const line of vfs.readFile(STATE_FILE).split('\n')) {
    const m = /^"(.+)" (\d+)$/.exec(line);
    if (m) out[m[1]] = Number(m[2]);
  }
  return out;
}

export const logrotate: CommandDef = {
  name: 'logrotate',
  summary: 'rotate log files as a configuration says (-f force, -d dry run, -v verbose)',
  run(ctx: CommandContext) {
    let force = false;
    let debug = false;
    let verbose = false;
    const files: string[] = [];
    for (const a of ctx.args) {
      if (a === '-f' || a === '--force') force = true;
      else if (a === '-d' || a === '--debug') debug = verbose = true;
      else if (a === '-v' || a === '--verbose') verbose = true;
      else if (/^-[fdv]+$/.test(a)) {
        force ||= a.includes('f');
        debug ||= a.includes('d');
        verbose ||= a.includes('v') || a.includes('d');
      } else if (a.startsWith('-')) {
        ctx.err(`logrotate: bad argument ${a}: unknown error\n(opsipelago supports: -f, -d, -v)\n`);
        return 1;
      } else files.push(a);
    }
    if (!files.length) {
      ctx.err('logrotate 3.21.0 - Copyright (C) 1995-2001 Red Hat, Inc.\nUsage: logrotate [-dfv?] [-d|--debug] [-f|--force] [-v|--verbose] <configfile>\n');
      return 1;
    }
    const { vfs, state } = ctx;
    const note = (text: string) => verbose && ctx.note(text);
    let code = 0;
    if (debug) ctx.note('WARNING: logrotate in debug mode does nothing except printing debug messages!  Consider using verbose mode (-v) instead if this is not what you want.\n\n');
    const status = readState(vfs);
    for (const file of files) {
      let text: string;
      try {
        text = vfs.readFile(ctx.resolve(file));
      } catch (e) {
        ctx.err(`error: cannot stat ${file}: ${errText(e)}\n`);
        code = 1;
        continue;
      }
      const { blocks, errors } = parseConfig(text, file);
      for (const e of errors) ctx.err(e + '\n');
      if (errors.length) code = 1;
      note(`reading config file ${file}\n\nHandling ${blocks.length} logs\n`);
      for (const block of blocks) {
        const r = block.rules;
        const logs: string[] = [];
        for (const pattern of block.patterns) {
          const matches = /[*?[]/.test(pattern)
            ? expandGlob({ text: pattern, active: Array.from(pattern, () => true) }, state.cwd, { readdir: (p) => (vfs.exists(p) && vfs.isDir(p) ? vfs.readdir(p) : null), exists: (p) => vfs.exists(p) })
            : [pattern];
          if (!matches.length || (matches.length === 1 && !vfs.exists(ctx.resolve(matches[0])))) {
            if (!r.missingok) {
              ctx.err(`error: stat of ${pattern} failed: No such file or directory\n`);
              code = 1;
            } else note(`  log ${pattern} does not exist -- skipping\n`);
            continue;
          }
          logs.push(...matches.map((m) => ctx.resolve(m)));
        }
        note(`\nrotating pattern: ${block.patterns.join(' ')}  ${force ? 'forced from command line' : r.size !== undefined ? `${r.size} bytes` : r.period} (${r.rotate} rotations)\n`);
        for (const log of logs) {
          const node = vfs.stat(log);
          const size = node.type === 'file' ? node.content.length : 0;
          const last = status[log];
          const due = force || (r.size !== undefined ? size >= r.size : last === undefined ? false : state.clock - last >= PERIODS[r.period]);
          if (last === undefined && !force && r.size === undefined) status[log] = state.clock;
          if (!due || (r.notifempty && size === 0)) {
            note(`considering log ${log}\n  log does not need rotating${r.notifempty && size === 0 && due ? ' (log is empty)' : ''}\n`);
            continue;
          }
          note(`considering log ${log}\n  log needs rotating\nrotating log ${log}, log->rotateCount is ${r.rotate}\n`);
          if (debug) continue;
          try {
            const gz = (n: number) => (r.compress && !(r.delaycompress && n === 1) ? '.gz' : '');
            const name = (n: number) => `${log}.${n}${gz(n)}`;
            // Drop the oldest, shift the rest up by one.
            for (const old of [`${log}.${r.rotate}`, `${log}.${r.rotate}.gz`]) if (vfs.exists(old)) vfs.remove(old);
            for (let n = r.rotate - 1; n >= 1; n--) {
              for (const from of [`${log}.${n}`, `${log}.${n}.gz`]) {
                if (vfs.exists(from)) vfs.move(from, name(n + 1));
              }
            }
            const before = vfs.stat(log);
            const owner = { owner: before.owner, group: before.group, mode: before.mode };
            if (r.rotate > 0) {
              if (r.copytruncate) {
                vfs.writeFile(name(1), vfs.readFile(log));
                vfs.writeFile(log, '');
              } else vfs.move(log, name(1));
            } else if (r.copytruncate) vfs.writeFile(log, '');
            else vfs.remove(log);
            if (!r.copytruncate && r.create) {
              vfs.writeFile(log, '');
              vfs.chown(log, r.create.owner ?? owner.owner, r.create.group ?? owner.group);
              vfs.chmod(log, r.create.mode ?? owner.mode);
            }
            status[log] = state.clock;
            for (const line of r.postrotate) {
              if (!line) continue;
              const result = ctx.shell.spawn(state).run(line);
              if (result.exitCode !== 0) {
                ctx.err(`error: error running postrotate script for '${block.patterns.join(' ')}'\n`);
                code = 1;
              }
            }
          } catch (e) {
            ctx.err(`error: error rotating ${log}: ${errText(e)}\n`);
            code = 1;
          }
        }
      }
    }
    if (!debug) {
      try {
        vfs.mkdir('/var/lib/logrotate', { parents: true });
        vfs.writeFile(STATE_FILE, 'logrotate state -- version 2\n' + Object.entries(status).map(([k, v]) => `"${k}" ${v}`).join('\n') + '\n');
      } catch (e) {
        ctx.err(`error: error creating state file ${STATE_FILE}: ${errText(e)}\n`);
        code = 1;
      }
    }
    return code;
  },
};
