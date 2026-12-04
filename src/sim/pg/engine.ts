/** Executes parsed SQL against a cluster as a role, with PostgreSQL's privilege rules and messages. */
import { Cond, Expr, Privilege, SqlError, Stmt } from './sql';
import type { Column, Database, PgCluster, Role, Table, Value } from './types';

export interface Session {
  cluster: PgCluster;
  role: Role;
  db: Database;
  now: number;
  /** Called by pg_reload_conf(). */
  reload?: () => void;
}

export interface Result {
  tag?: string;
  columns?: string[];
  /** Per column: right-align numbers like psql. */
  numeric?: boolean[];
  /** Per column: decimal places of numeric(p,s) columns. */
  scale?: (number | undefined)[];
  rows?: Value[][];
}

const TABLE_PRIVS: Privilege[] = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE'];
const AGG = ['count', 'sum', 'avg', 'min', 'max'];

export function hasTablePriv(s: Session, t: Table, priv: string): boolean {
  if (s.role.superuser || t.owner === s.role.name) return true;
  return [s.role.name, 'PUBLIC'].some((r) => t.grants[r]?.includes(priv));
}

export function canConnect(role: Role, db: Database): boolean {
  return role.superuser || db.owner === role.name || db.connect.includes('PUBLIC') || db.connect.includes(role.name);
}

function table(s: Session, name: string): Table {
  const t = s.db.tables[name];
  if (!t) throw new SqlError(`relation "${name}" does not exist`);
  return t;
}

function need(s: Session, t: Table, priv: string): void {
  if (!hasTablePriv(s, t, priv)) throw new SqlError(`permission denied for table ${t.name}`);
}

const isNumType = (type: string) => /^(int|integer|bigint|smallint|numeric|decimal|real|double|serial|bigserial|float)/.test(type);

/** Convert a value to a column's type, as PostgreSQL's input functions do. */
function coerce(col: Column, v: Value): Value {
  if (v === null) return null;
  if (/^(int|integer|bigint|smallint)/.test(col.type)) {
    const n = typeof v === 'number' ? v : /^\s*-?\d+\s*$/.test(String(v)) ? Number(v) : NaN;
    if (!Number.isInteger(n)) throw new SqlError(`invalid input syntax for type ${col.type === 'int' ? 'integer' : col.type}: "${v}"`);
    return n;
  }
  if (/^(numeric|decimal|real|double|float)/.test(col.type)) {
    const n = Number(v);
    if (Number.isNaN(n) || v === '') throw new SqlError(`invalid input syntax for type numeric: "${v}"`);
    const scale = /\(\d+,(\d+)\)/.exec(col.type)?.[1];
    return scale ? Number(n.toFixed(Number(scale))) : n;
  }
  if (col.type === 'boolean' || col.type === 'bool') {
    if (typeof v === 'boolean') return v;
    const s = String(v).toLowerCase();
    if (['t', 'true', 'yes', 'on', '1'].includes(s)) return true;
    if (['f', 'false', 'no', 'off', '0'].includes(s)) return false;
    throw new SqlError(`invalid input syntax for type boolean: "${v}"`);
  }
  const len = /varying\((\d+)\)|varchar\((\d+)\)/.exec(col.type);
  if (len && String(v).length > Number(len[1] ?? len[2])) throw new SqlError(`value too long for type character varying(${len[1] ?? len[2]})`);
  return String(v);
}

function stamp(ms: number): string {
  return new Date(ms).toISOString().replace('T', ' ').replace('Z', '+00');
}

function evalExpr(s: Session, e: Expr, row?: { cols: Column[]; vals: Value[] }): Value {
  switch (e.k) {
    case 'lit':
      return e.v;
    case 'star':
      throw new SqlError('syntax error at or near "*"');
    case 'col': {
      const i = row?.cols.findIndex((c) => c.name === e.name) ?? -1;
      if (!row || i < 0) throw new SqlError(`column "${e.name}" does not exist`);
      return row.vals[i];
    }
    case 'fn': {
      const a = e.args.map((x) => evalExpr(s, x, row));
      switch (e.name) {
        case 'now':
        case 'current_timestamp':
          return stamp(s.now);
        case 'current_date':
          return stamp(s.now).slice(0, 10);
        case 'current_user':
        case 'session_user':
          return s.role.name;
        case 'current_database':
          return s.db.name;
        case 'version':
          // Amazon RDS (its engine superuser is rdsadmin) prints its own build.
          if (s.cluster.roles.rdsadmin?.superuser) return `PostgreSQL ${s.cluster.version} on x86_64-pc-linux-gnu, compiled by gcc (GCC) 12.4.0, 64-bit`;
          return `PostgreSQL ${s.cluster.version} (Ubuntu ${s.cluster.version}-0ubuntu0.24.04.1) on x86_64-pc-linux-gnu, compiled by gcc (Ubuntu 13.2.0-23ubuntu4) 13.2.0, 64-bit`;
        case 'pg_is_in_recovery':
          return false;
        case 'pg_reload_conf':
          if (!s.role.superuser) throw new SqlError('permission denied for function pg_reload_conf');
          s.reload?.();
          return true;
        case 'set_config':
          return a[1];
        case 'lower':
          return a[0] === null ? null : String(a[0]).toLowerCase();
        case 'upper':
          return a[0] === null ? null : String(a[0]).toUpperCase();
        case 'length':
          return a[0] === null ? null : String(a[0]).length;
        case 'nextval': {
          const seq = String(a[0]).replace(/^public\./, '');
          if (!(seq in s.db.sequences)) throw new SqlError(`relation "${seq}" does not exist`);
          return ++s.db.sequences[seq];
        }
        case 'setval': {
          const seq = String(a[0]).replace(/^public\./, '');
          if (!(seq in s.db.sequences)) throw new SqlError(`relation "${seq}" does not exist`);
          s.db.sequences[seq] = Number(a[1]);
          return Number(a[1]);
        }
      }
      throw new SqlError(`function ${e.name}(${a.map(() => 'unknown').join(', ')}) does not exist`, undefined, 'No function matches the given name and argument types. You might need to add explicit type casts.');
    }
  }
}

function compare(a: Value, b: Value): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const x = String(a), y = String(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function test(s: Session, c: Cond, row: { cols: Column[]; vals: Value[] }): boolean {
  switch (c.k) {
    case 'and':
      return test(s, c.a, row) && test(s, c.b, row);
    case 'or':
      return test(s, c.a, row) || test(s, c.b, row);
    case 'not':
      return !test(s, c.a, row);
    case 'null': {
      const v = evalExpr(s, c.a, row);
      return c.not ? v !== null : v === null;
    }
    case 'cmp': {
      let a = evalExpr(s, c.a, row);
      let b = evalExpr(s, c.b, row);
      if (a === null || b === null) return false;
      if (typeof a === 'number' && typeof b === 'string' && b.trim() !== '' && !Number.isNaN(Number(b))) b = Number(b);
      if (typeof b === 'number' && typeof a === 'string' && a.trim() !== '' && !Number.isNaN(Number(a))) a = Number(a);
      if (c.op === 'like' || c.op === 'ilike') {
        const re = new RegExp('^' + String(b).replace(/[.+^${}()|[\]\\?*]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$', c.op === 'ilike' ? 'i' : '');
        return re.test(String(a));
      }
      const d = compare(a, b);
      return c.op === '=' ? d === 0 : c.op === '<>' ? d !== 0 : c.op === '<' ? d < 0 : c.op === '>' ? d > 0 : c.op === '<=' ? d <= 0 : d >= 0;
    }
  }
}

function exprName(e: Expr): string {
  return e.k === 'col' ? e.name : e.k === 'fn' ? e.name : '?column?';
}

function select(s: Session, st: Extract<Stmt, { kind: 'select' }>): Result {
  const t = st.from ? table(s, st.from) : undefined;
  if (t) need(s, t, 'SELECT');
  const cols = t?.columns ?? [];
  let rows = t ? t.rows.map((vals) => ({ cols, vals })) : [{ cols, vals: [] as Value[] }];
  if (st.where) rows = rows.filter((r) => test(s, st.where!, r));
  const items = st.items.flatMap((it) => (it.expr.k === 'star' ? cols.map((c) => ({ expr: { k: 'col', name: c.name } as Expr, alias: undefined as string | undefined })) : [it]));
  if (st.items.some((it) => it.expr.k === 'star') && !t) throw new SqlError('SELECT * with no tables specified is not valid');
  const isAgg = (e: Expr) => e.k === 'fn' && AGG.includes(e.name);
  const columns = items.map((it) => it.alias ?? exprName(it.expr));
  if (items.some((it) => isAgg(it.expr))) {
    const plain = items.find((it) => !isAgg(it.expr) && it.expr.k === 'col');
    if (plain) throw new SqlError(`column "${t?.name}.${(plain.expr as { name: string }).name}" must appear in the GROUP BY clause or be used in an aggregate function`);
    const out = items.map((it) => {
      const e = it.expr as Extract<Expr, { k: 'fn' }>;
      if (!isAgg(e)) return evalExpr(s, e);
      if (e.name === 'count' && e.star) return rows.length;
      const vals = rows.map((r) => evalExpr(s, e.args[0], r)).filter((v) => v !== null);
      if (e.name === 'count') return vals.length;
      if (!vals.length) return null;
      if (e.name === 'sum') return Math.round(vals.reduce((x: number, v) => x + Number(v), 0) * 1e6) / 1e6;
      if (e.name === 'avg') return Number((vals.reduce((x: number, v) => x + Number(v), 0) / vals.length).toFixed(16));
      return vals.reduce((x, v) => ((e.name === 'min' ? compare(v, x) < 0 : compare(v, x) > 0) ? v : x));
    });
    const scale = items.map((it) => {
      const e = it.expr as Extract<Expr, { k: 'fn' }>;
      const arg = e.k === 'fn' && ['sum', 'min', 'max'].includes(e.name) && e.args[0]?.k === 'col' ? cols.find((c) => c.name === (e.args[0] as { name: string }).name) : undefined;
      const m = arg ? /\(\d+,(\d+)\)/.exec(arg.type) : null;
      return m ? Number(m[1]) : undefined;
    });
    return { columns, rows: [out], numeric: out.map((v) => typeof v === 'number'), scale };
  }
  for (const o of [...st.order].reverse()) rows.sort((a, b) => compare(evalExpr(s, o.expr, a), evalExpr(s, o.expr, b)) * (o.desc ? -1 : 1));
  if (st.limit !== undefined) rows = rows.slice(0, st.limit);
  const out = rows.map((r) => items.map((it) => evalExpr(s, it.expr, r)));
  const numeric = items.map((it) => {
    if (it.expr.k === 'col') return isNumType(cols.find((c) => c.name === (it.expr as { name: string }).name)?.type ?? '');
    return out.length > 0 && typeof out[0][items.indexOf(it)] === 'number';
  });
  const scale = items.map((it) => {
    const type = it.expr.k === 'col' ? cols.find((c) => c.name === (it.expr as { name: string }).name)?.type : undefined;
    const m = type ? /\(\d+,(\d+)\)/.exec(type) : null;
    return m ? Number(m[1]) : undefined;
  });
  return { columns, rows: out, numeric, scale, tag: `SELECT ${out.length}` };
}

function insertRow(s: Session, t: Table, cols: string[] | undefined, values: Value[]): void {
  const names = cols ?? t.columns.map((c) => c.name).slice(0, values.length);
  if (values.length > names.length) throw new SqlError('INSERT has more expressions than target columns');
  if (values.length < names.length) throw new SqlError('INSERT has more target columns than expressions');
  for (const n of names) if (!t.columns.some((c) => c.name === n)) throw new SqlError(`column "${n}" of relation "${t.name}" does not exist`);
  const row: Value[] = t.columns.map((c) => {
    const i = names.indexOf(c.name);
    if (i >= 0) return coerce(c, values[i]);
    if (c.sequence) return ++s.db.sequences[c.sequence];
    if (c.defaultValue === 'now()') return stamp(s.now);
    return c.defaultValue ?? null;
  });
  t.columns.forEach((c, i) => {
    if (c.notNull && row[i] === null) {
      throw new SqlError(`null value in column "${c.name}" of relation "${t.name}" violates not-null constraint`, `Failing row contains (${row.map((v) => (v === null ? 'null' : String(v))).join(', ')}).`);
    }
  });
  const pk = t.columns.map((c, i) => (c.primaryKey ? i : -1)).filter((i) => i >= 0);
  if (pk.length && t.rows.some((r) => pk.every((i) => r[i] === row[i]))) {
    throw new SqlError(`duplicate key value violates unique constraint "${t.name}_pkey"`, `Key (${pk.map((i) => t.columns[i].name).join(', ')})=(${pk.map((i) => row[i]).join(', ')}) already exists.`);
  }
  t.rows.push(row);
}

/** COPY ... FROM stdin: tab-separated lines, \N for NULL. */
export function copyIn(s: Session, tableName: string, cols: string[], lines: string[]): Result {
  const t = table(s, tableName);
  need(s, t, 'INSERT');
  for (const line of lines) insertRow(s, t, cols.length ? cols : undefined, line.split('\t').map((v) => (v === '\\N' ? null : v)));
  return { tag: `COPY ${lines.length}` };
}

function grantTargets(s: Session, st: Extract<Stmt, { kind: 'grant' }>): Table[] {
  if (st.target.type === 'allTables') return Object.values(s.db.tables);
  if (st.target.type === 'table') return st.target.names.map((n) => table(s, n));
  return [];
}

function role(s: Session, name: string): Role {
  const r = s.cluster.roles[name];
  if (!r) throw new SqlError(`role "${name}" does not exist`);
  return r;
}

export function execute(s: Session, st: Stmt): Result {
  switch (st.kind) {
    case 'select':
      return select(s, st);
    case 'insert': {
      const t = table(s, st.table);
      need(s, t, 'INSERT');
      for (const r of st.rows) insertRow(s, t, st.cols, r.map((e) => evalExpr(s, e)));
      return { tag: `INSERT 0 ${st.rows.length}` };
    }
    case 'update': {
      const t = table(s, st.table);
      need(s, t, 'UPDATE');
      if (st.where) need(s, t, 'SELECT');
      let n = 0;
      for (const vals of t.rows) {
        const r = { cols: t.columns, vals };
        if (st.where && !test(s, st.where, r)) continue;
        for (const [c, e] of st.sets) {
          const i = t.columns.findIndex((x) => x.name === c);
          if (i < 0) throw new SqlError(`column "${c}" of relation "${t.name}" does not exist`);
          vals[i] = coerce(t.columns[i], evalExpr(s, e, r));
        }
        n++;
      }
      return { tag: `UPDATE ${n}` };
    }
    case 'delete': {
      const t = table(s, st.table);
      need(s, t, 'DELETE');
      if (st.where) need(s, t, 'SELECT');
      const before = t.rows.length;
      t.rows = t.rows.filter((vals) => st.where && !test(s, st.where, { cols: t.columns, vals }));
      return { tag: `DELETE ${before - t.rows.length}` };
    }
    case 'truncate':
      for (const n of st.tables) {
        const t = table(s, n);
        need(s, t, 'TRUNCATE');
        t.rows = [];
      }
      return { tag: 'TRUNCATE TABLE' };
    case 'createTable': {
      if (s.db.tables[st.name]) {
        if (st.ifNotExists) return { tag: 'CREATE TABLE' };
        throw new SqlError(`relation "${st.name}" already exists`);
      }
      if (!s.role.superuser && s.db.owner !== s.role.name && !s.db.schemaCreate.includes(s.role.name) && !s.db.schemaCreate.includes('PUBLIC')) {
        throw new SqlError('permission denied for schema public');
      }
      const cols: Column[] = st.cols.map((c) => ({ name: c.name, type: c.type, notNull: c.notNull || st.pk.includes(c.name), primaryKey: c.primaryKey || st.pk.includes(c.name), defaultValue: c.defaultValue }));
      st.cols.forEach((c, i) => {
        if (c.serial) {
          const seq = `${st.name}_${c.name}_seq`;
          s.db.sequences[seq] = 0;
          cols[i].sequence = seq;
        }
      });
      s.db.tables[st.name] = { name: st.name, owner: s.role.name, columns: cols, rows: [], grants: {} };
      return { tag: 'CREATE TABLE' };
    }
    case 'createSequence':
      s.db.sequences[st.name] ??= 0;
      return { tag: 'CREATE SEQUENCE' };
    case 'setDefault': {
      const t = table(s, st.table);
      const c = t.columns.find((x) => x.name === st.column);
      if (!c) throw new SqlError(`column "${st.column}" of relation "${t.name}" does not exist`);
      c.sequence = st.sequence;
      return { tag: 'ALTER TABLE' };
    }
    case 'addPrimaryKey': {
      const t = table(s, st.table);
      for (const c of t.columns) if (st.cols.includes(c.name)) c.primaryKey = c.notNull = true;
      return { tag: 'ALTER TABLE' };
    }
    case 'drop': {
      for (const n of st.names) {
        if (st.what === 'table') {
          const t = s.db.tables[n];
          if (!t) {
            if (st.ifExists) continue;
            throw new SqlError(`table "${n}" does not exist`);
          }
          if (!s.role.superuser && t.owner !== s.role.name) throw new SqlError(`must be owner of table ${n}`);
          delete s.db.tables[n];
        } else if (st.what === 'sequence') delete s.db.sequences[n];
        else if (st.what === 'database') {
          const d = s.cluster.databases[n];
          if (!d) {
            if (st.ifExists) continue;
            throw new SqlError(`database "${n}" does not exist`);
          }
          if (d === s.db) throw new SqlError('cannot drop the currently open database');
          if (!s.role.superuser && d.owner !== s.role.name) throw new SqlError(`must be owner of database ${n}`);
          delete s.cluster.databases[n];
        } else {
          if (!s.cluster.roles[n]) {
            if (st.ifExists) continue;
            throw new SqlError(`role "${n}" does not exist`);
          }
          if (!s.role.superuser && !s.role.createrole) throw new SqlError(`permission denied to drop role`);
          if (n === s.role.name) throw new SqlError('current user cannot be dropped');
          delete s.cluster.roles[n];
        }
      }
      return { tag: `DROP ${st.what.toUpperCase()}` };
    }
    case 'createDatabase': {
      if (!s.role.superuser && !s.role.createdb) throw new SqlError('permission denied to create database');
      if (s.cluster.databases[st.name]) throw new SqlError(`database "${st.name}" already exists`);
      const owner = st.owner ? role(s, st.owner).name : s.role.name;
      s.cluster.databases[st.name] = { name: st.name, owner, tables: {}, sequences: {}, connect: ['PUBLIC'], schemaCreate: [] };
      return { tag: 'CREATE DATABASE' };
    }
    case 'role': {
      if (!s.role.superuser && !s.role.createrole && !(st.create === false && st.name === s.role.name && Object.keys(st.opts).every((k) => k === 'password'))) {
        throw new SqlError(st.create ? 'permission denied to create role' : 'permission denied to alter role');
      }
      if (st.create) {
        if (s.cluster.roles[st.name]) throw new SqlError(`role "${st.name}" already exists`);
        s.cluster.roles[st.name] = { name: st.name, login: !!st.opts.login, superuser: !!st.opts.superuser, createdb: !!st.opts.createdb, createrole: !!st.opts.createrole, password: st.opts.password ?? undefined };
        return { tag: 'CREATE ROLE' };
      }
      const r = role(s, st.name);
      for (const k of ['login', 'superuser', 'createdb', 'createrole'] as const) if (st.opts[k] !== undefined) r[k] = st.opts[k]!;
      if (st.opts.password !== undefined) r.password = st.opts.password ?? undefined;
      return { tag: 'ALTER ROLE' };
    }
    case 'alterOwner': {
      const owner = role(s, st.owner).name;
      if (st.what === 'table') table(s, st.name).owner = owner;
      if (st.what === 'database') {
        const d = s.cluster.databases[st.name];
        if (!d) throw new SqlError(`database "${st.name}" does not exist`);
        if (!s.role.superuser && d.owner !== s.role.name) throw new SqlError(`must be owner of database ${st.name}`);
        d.owner = owner;
      }
      return { tag: `ALTER ${st.what.toUpperCase()}` };
    }
    case 'grant': {
      const roles = st.roles.map((r) => (r === 'PUBLIC' ? r : role(s, r).name));
      if (st.target.type === 'database') {
        const d = s.cluster.databases[st.target.name];
        if (!d) throw new SqlError(`database "${st.target.name}" does not exist`);
        if (!s.role.superuser && d.owner !== s.role.name) throw new SqlError(`permission denied for database ${d.name}`);
        const privs = st.privs === 'ALL' ? ['CONNECT', 'CREATE', 'TEMPORARY'] : st.privs;
        const bad = privs.find((p) => !['CONNECT', 'CREATE', 'TEMPORARY'].includes(p));
        if (bad) throw new SqlError(`invalid privilege type ${bad} for database`);
        if (privs.includes('CONNECT')) d.connect = st.revoke ? d.connect.filter((r) => !roles.includes(r)) : [...new Set([...d.connect, ...roles])];
        return { tag: st.revoke ? 'REVOKE' : 'GRANT' };
      }
      if (st.target.type === 'schema') {
        if (st.target.name !== 'public') throw new SqlError(`schema "${st.target.name}" does not exist`);
        if (!s.role.superuser && s.db.owner !== s.role.name) throw new SqlError('permission denied for schema public');
        const privs = st.privs === 'ALL' ? ['USAGE', 'CREATE'] : st.privs;
        if (privs.includes('CREATE')) s.db.schemaCreate = st.revoke ? s.db.schemaCreate.filter((r) => !roles.includes(r)) : [...new Set([...s.db.schemaCreate, ...roles])];
        return { tag: st.revoke ? 'REVOKE' : 'GRANT' };
      }
      const privs = st.privs === 'ALL' ? TABLE_PRIVS : st.privs;
      const bad = privs.find((p) => !TABLE_PRIVS.includes(p));
      if (bad) throw new SqlError(`invalid privilege type ${bad} for table`);
      for (const t of grantTargets(s, st)) {
        if (!s.role.superuser && t.owner !== s.role.name) throw new SqlError(`permission denied for table ${t.name}`);
        for (const r of roles) {
          const cur = new Set(t.grants[r] ?? []);
          for (const p of privs) (st.revoke ? cur.delete(p) : cur.add(p));
          t.grants[r] = [...cur];
        }
      }
      return { tag: st.revoke ? 'REVOKE' : 'GRANT' };
    }
    case 'grantRole': {
      role(s, st.role);
      st.to.forEach((r) => role(s, r));
      return { tag: st.revoke ? 'REVOKE ROLE' : 'GRANT ROLE' };
    }
    case 'show': {
      const v = st.name === 'server_version' ? s.cluster.version : st.name === 'listen_addresses' ? s.cluster.loaded.listen.join(',') : st.name === 'port' ? String(s.cluster.loaded.port) : null;
      if (v === null) throw new SqlError(`unrecognized configuration parameter "${st.name}"`);
      return { columns: [st.name], rows: [[v]], numeric: [false] };
    }
    case 'noop':
      return { tag: st.tag };
    case 'copy':
      throw new SqlError('COPY from stdin needs psql');
  }
}
