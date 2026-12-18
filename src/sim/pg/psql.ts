/** `psql`: connect (flags, PG* variables, URIs, ~/.pgpass), run -c / -f / stdin scripts, meta-commands. */
import type { CommandContext, CommandDef } from '../shell/types';
import { PG_VERSION } from './server';
import { copyIn, execute, Result, Session } from './engine';
import { Grid, render } from './format';
import { connect, Connected, reloadCluster } from './server';
import { parse, splitStatements, SqlError } from './sql';
import type { Value } from './types';

export interface ConnOpts {
  host?: string;
  port?: number;
  user: string;
  db: string;
  password?: string;
}

/** Read the connection settings the way libpq does: flags, then PG* variables, then defaults. */
export function connOpts(ctx: CommandContext, flags: Record<string, string>, positional: string[]): ConnOpts {
  let host = flags.h ?? ctx.env.PGHOST;
  let port = flags.p ?? ctx.env.PGPORT;
  let user = flags.U ?? ctx.env.PGUSER;
  let db: string | undefined = flags.d ?? ctx.env.PGDATABASE;
  let password: string | undefined = ctx.env.PGPASSWORD;
  const uri = [flags.d, positional[0]].find((x) => x && /^postgres(ql)?:\/\//.test(x));
  if (uri) {
    const u = new URL(uri.replace(/^postgres(ql)?:/, 'http:'));
    host = u.hostname || host;
    port = u.port || port;
    user = decodeURIComponent(u.username) || user;
    if (u.password) password = decodeURIComponent(u.password);
    db = u.pathname.replace(/^\//, '') || db;
    if (db === uri) db = undefined;
  } else {
    if (!flags.d && positional[0]) db = positional[0];
    if (!flags.U && positional[1]) user = positional[1];
  }
  user ??= ctx.state.user;
  db ??= user;
  if (password === undefined) password = pgpass(ctx, host ?? 'localhost', String(port ?? 5432), db, user);
  return { host, port: port ? Number(port) : undefined, user, db, password };
}

function pgpass(ctx: CommandContext, host: string, port: string, db: string, user: string): string | undefined {
  const home = ctx.state.users.find((u) => u.name === ctx.state.user)?.home ?? '/root';
  const path = ctx.env.PGPASSFILE ?? `${home}/.pgpass`;
  let text: string;
  try {
    text = ctx.vfs.readFile(path);
  } catch {
    return undefined;
  }
  if (ctx.vfs.stat(path).mode & 0o077) {
    ctx.note(`WARNING: password file "${path}" has group or world access; permissions should be u=rw (0600) or less\n`);
    return undefined;
  }
  for (const line of text.split('\n')) {
    if (!line.trim() || line.startsWith('#')) continue;
    const f = line.split(':');
    const ok = (pat: string, v: string) => pat === '*' || pat === v;
    if (f.length >= 5 && ok(f[0], host) && ok(f[1], port) && ok(f[2], db) && ok(f[3], user)) return f.slice(4).join(':');
  }
  return undefined;
}

export function open(ctx: CommandContext, o: ConnOpts): Connected {
  return connect(ctx.state, { host: o.host, port: o.port, user: o.user, db: o.db, password: o.password, osUser: ctx.state.user });
}

export function sessionOf(ctx: CommandContext, c: Extract<Connected, { ok: true }>): Session {
  return { cluster: c.cluster, role: c.cluster.roles[c.user], db: c.db, now: ctx.state.clock, reload: () => reloadCluster(c.machine) };
}

const flagWithValue = new Set(['h', 'p', 'U', 'd', 'c', 'f', 'v', 'F', 'o']);

export function parseFlags(args: string[]): { flags: Record<string, string>; commands: string[]; positional: string[]; bools: Set<string> } {
  const flags: Record<string, string> = {};
  const commands: string[] = [];
  const positional: string[] = [];
  const bools = new Set<string>();
  const long: Record<string, string> = { host: 'h', port: 'p', username: 'U', dbname: 'd', command: 'c', file: 'f', 'tuples-only': 't', 'no-align': 'A', quiet: 'q', 'no-psqlrc': 'X', list: 'l', variable: 'v', 'field-separator': 'F', 'format': 'F' };
  for (let i = 0; i < args.length; i++) {
    let a = args[i];
    const lm = /^--([\w-]+)(?:=(.*))?$/.exec(a);
    if (lm) {
      const short = long[lm[1]];
      if (!short) throw new SqlError(`unrecognized option '${a}'`);
      a = '-' + short;
      if (lm[2] !== undefined) args = [...args.slice(0, i + 1), lm[2], ...args.slice(i + 1)];
    }
    if (/^-[a-zA-Z]/.test(a)) {
      for (let j = 1; j < a.length; j++) {
        const f = a[j];
        if (flagWithValue.has(f)) {
          const v = a.slice(j + 1) || args[++i];
          if (v === undefined) throw new SqlError(`option requires an argument -- '${f}'`);
          if (f === 'c') commands.push(v);
          else flags[f] = v;
          break;
        }
        bools.add(f);
      }
    } else positional.push(a);
  }
  return { flags, commands, positional, bools };
}

interface RunOpts {
  tuplesOnly: boolean;
  unaligned: boolean;
  sep: string;
  quiet: boolean;
  stopOnError: boolean;
  /** "psql:file:LINE: " prefix for errors in -f scripts. */
  file?: string;
}

function errorText(e: SqlError, prefix: string): string {
  return `${prefix}ERROR:  ${e.message}\n${e.detail ? `DETAIL:  ${e.detail}\n` : ''}${e.hint ? `HINT:  ${e.hint}\n` : ''}`;
}

function show(ctx: CommandContext, r: Result | Grid, o: RunOpts): void {
  if ('columns' in r && r.columns) {
    const g: Grid = { columns: r.columns, rows: r.rows ?? [], numeric: r.numeric, scale: (r as Result).scale, title: (r as Grid).title, footer: (r as Grid).footer };
    ctx.out(render(g, { tuplesOnly: o.tuplesOnly, unaligned: o.unaligned, sep: o.sep }));
  } else if ((r as Result).tag && !o.quiet) ctx.out((r as Result).tag + '\n');
}

const ATTRS = (r: { superuser: boolean; createrole: boolean; createdb: boolean; login: boolean }) =>
  [r.superuser && 'Superuser', r.createrole && 'Create role', r.createdb && 'Create DB', !r.login && 'Cannot login', r.superuser && 'Replication', r.superuser && 'Bypass RLS'].filter(Boolean).join(', ');

/** Backslash commands. Returns false to stop (\q). */
function meta(ctx: CommandContext, s: Session, cmd: string, o: RunOpts, conn: { reconnect(db: string): Session | null }): Session | false | null {
  const [name, ...args] = cmd.trim().split(/\s+/);
  const c = s.cluster;
  switch (name) {
    case '\\q':
      return false;
    case '\\l':
    case '\\l+':
    case '\\list': {
      const rows = Object.values(c.databases)
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .map((d) => [d.name, d.owner, 'UTF8', 'libc', 'C.UTF-8', 'C.UTF-8', '', '', d.connect.includes('PUBLIC') ? (d.name === 'template1' ? `=c/${d.owner}` : '') : [`${d.owner}=CTc/${d.owner}`, ...d.connect.map((r) => `${r}=c/${d.owner}`)].join('\n')] as Value[]);
      show(ctx, { title: 'List of databases', columns: ['Name', 'Owner', 'Encoding', 'Locale Provider', 'Collate', 'Ctype', 'ICU Locale', 'ICU Rules', 'Access privileges'], rows }, o);
      return s;
    }
    case '\\du':
    case '\\du+': {
      const rows = Object.values(c.roles)
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .map((r) => [r.name, ATTRS(r)] as Value[]);
      show(ctx, { title: 'List of roles', columns: ['Role name', 'Attributes'], rows, footer: false }, o);
      return s;
    }
    case '\\dt':
    case '\\dt+':
    case '\\d': {
      if (name === '\\d' && args[0]) {
        const t = s.db.tables[args[0].replace(/^public\./, '')];
        if (!t) {
          ctx.err(`Did not find any relation named "${args[0]}".\n`);
          return s;
        }
        const rows = t.columns.map((col) => [col.name, col.type === 'int' ? 'integer' : col.type, '', col.notNull ? 'not null' : '', col.sequence ? `nextval('${col.sequence}'::regclass)` : col.defaultValue === undefined ? '' : String(col.defaultValue)] as Value[]);
        let out = render({ title: `Table "public.${t.name}"`, columns: ['Column', 'Type', 'Collation', 'Nullable', 'Default'], rows, footer: false }, {});
        const pk = t.columns.filter((x) => x.primaryKey).map((x) => x.name);
        if (pk.length) out = out.replace(/\n$/, '') + `Indexes:\n    "${t.name}_pkey" PRIMARY KEY, btree (${pk.join(', ')})\n\n`;
        ctx.out(out);
        return s;
      }
      const rows = Object.values(s.db.tables)
        .sort((a, b) => (a.name < b.name ? -1 : 1))
        .map((t) => ['public', t.name, 'table', t.owner] as Value[]);
      if (!rows.length) ctx.err('Did not find any relations.\n');
      else show(ctx, { title: 'List of relations', columns: ['Schema', 'Name', 'Type', 'Owner'], rows }, o);
      return s;
    }
    case '\\conninfo':
      ctx.out(`You are connected to database "${s.db.name}" as user "${s.role.name}" via socket in "/var/run/postgresql" at port "5432".\n`);
      return s;
    case '\\c':
    case '\\connect': {
      const next = conn.reconnect(args[0] ?? s.db.name);
      if (next) ctx.out(`You are now connected to database "${next.db.name}" as user "${next.role.name}".\n`);
      return next ?? s;
    }
    case '\\echo':
      ctx.out(args.join(' ') + '\n');
      return s;
  }
  ctx.err(`invalid command ${name}\nTry \\? for help.\n`);
  return s;
}

/** Run a script (SQL, meta-commands, COPY data). Returns psql's exit status. */
export function runScript(ctx: CommandContext, start: Session, text: string, o: RunOpts, conn: { reconnect(db: string): Session | null }): number {
  let s = start;
  const lines = text.split('\n');
  let buf = '';
  let bufLine = 1;
  let failed = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!buf.trim() && line.trim().startsWith('\\')) {
      const r = meta(ctx, s, line.trim(), o, conn);
      if (r === false) return failed && o.stopOnError ? 3 : 0;
      if (r) s = r;
      continue;
    }
    if (!buf.trim()) bufLine = i + 1;
    buf += line + '\n';
    const stmts = splitStatements(buf);
    const complete = /;\s*(--.*)?$/.test(buf.trimEnd());
    if (!complete) continue;
    for (const sql of stmts) {
      try {
        const st = parse(sql);
        if (st.kind === 'copy') {
          const data: string[] = [];
          while (++i < lines.length && lines[i] !== '\\.') data.push(lines[i]);
          show(ctx, copyIn(s, st.table, st.cols, data), o);
        } else show(ctx, execute(s, st), o);
      } catch (e) {
        if (!(e instanceof SqlError)) throw e;
        failed = true;
        ctx.err(errorText(e, o.file ? `psql:${o.file}:${bufLine}: ` : ''));
        if (o.stopOnError) return 3;
      }
    }
    buf = '';
  }
  if (buf.replace(/--.*$/gm, '').trim()) {
    // A last statement without a semicolon still runs at end of input.
    try {
      show(ctx, execute(s, parse(buf)), o);
    } catch (e) {
      if (!(e instanceof SqlError)) throw e;
      failed = true;
      ctx.err(errorText(e, o.file ? `psql:${o.file}:${bufLine}: ` : ''));
      if (o.stopOnError) return 3;
    }
  }
  return 0;
}

export const psql: CommandDef = {
  name: 'psql',
  summary: 'PostgreSQL interactive terminal (scripts, -c, -f)',
  run(ctx) {
    if (ctx.args[0] === '--version' || ctx.args[0] === '-V') {
      ctx.out(`psql (PostgreSQL) ${PG_VERSION} (Ubuntu ${PG_VERSION}-0ubuntu0.24.04.1)\n`);
      return 0;
    }
    let parsed;
    try {
      parsed = parseFlags(ctx.args);
    } catch (e) {
      ctx.err(`psql: error: ${(e as Error).message}\npsql: hint: Try "psql --help" for more information.\n`);
      return 1;
    }
    const { flags, commands, positional, bools } = parsed;
    if (positional[0] === '--version' || bools.has('V')) {
      ctx.out('psql (PostgreSQL) 16.4 (Ubuntu 16.4-0ubuntu0.24.04.2)\n');
      return 0;
    }
    const o = connOpts(ctx, flags, positional);
    if (bools.has('l')) o.db = flags.d ?? 'postgres';
    const c = open(ctx, o);
    if (!c.ok) {
      ctx.err(`psql: error: ${c.error}\n`);
      return 2;
    }
    let s = sessionOf(ctx, c);
    const run: RunOpts = {
      tuplesOnly: bools.has('t'),
      unaligned: bools.has('A'),
      sep: flags.F ?? '|',
      quiet: bools.has('q'),
      stopOnError: /ON_ERROR_STOP=(1|on|true)/i.test(flags.v ?? ''),
    };
    const reconnect = {
      reconnect: (db: string) => {
        const next = open(ctx, { ...o, db });
        if (!next.ok) {
          ctx.err(`${next.error.replace(/^connection to server .*? failed: /, 'connection to server failed: ')}\nPrevious connection kept\n`);
          return null;
        }
        return sessionOf(ctx, next);
      },
    };
    if (bools.has('l')) {
      meta(ctx, s, '\\l', run, reconnect);
      return 0;
    }
    if (commands.length) {
      for (const cmd of commands) {
        if (cmd.trim().startsWith('\\')) {
          const r = meta(ctx, s, cmd, run, reconnect);
          if (r) s = r;
          continue;
        }
        let code = 0;
        // -c sends one query string: only the last statement's result is printed.
        const stmts = splitStatements(cmd);
        for (const [n, sql] of stmts.entries()) {
          try {
            const r = execute(s, parse(sql));
            if (n === stmts.length - 1) show(ctx, r, run);
          } catch (e) {
            if (!(e instanceof SqlError)) throw e;
            ctx.err(errorText(e, ''));
            code = 1;
            break;
          }
        }
        if (code) return 1;
      }
      return 0;
    }
    if (flags.f) {
      let text: string;
      try {
        text = flags.f === '-' ? ctx.stdin : ctx.vfs.readFile(ctx.resolve(flags.f));
      } catch {
        ctx.err(`${flags.f}: No such file or directory\n`);
        return 1;
      }
      return runScript(ctx, s, text, { ...run, file: flags.f }, reconnect);
    }
    if (ctx.stdin) return runScript(ctx, s, ctx.stdin, run, reconnect);
    ctx.err('opsipelago: interactive psql is not simulated here; run SQL with -c "...", -f file.sql or a here-document (psql <<\'EOF\' ... EOF)\n');
    return 1;
  },
};
