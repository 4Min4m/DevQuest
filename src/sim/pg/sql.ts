/** A small SQL parser: the statements a DBA types and the ones pg_dump writes. */
import type { Value } from './types';

export class SqlError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
    readonly hint?: string,
  ) {
    super(message);
  }
}

type Tok = { t: 'id' | 'qid' | 'str' | 'num' | 'op'; v: string };

export function tokenize(sql: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < sql.length) {
    const c = sql[i];
    if (/\s/.test(c)) i++;
    else if (c === '-' && sql[i + 1] === '-') while (i < sql.length && sql[i] !== '\n') i++;
    else if (c === "'") {
      let s = '';
      i++;
      for (;;) {
        if (i >= sql.length) throw new SqlError('unterminated quoted string at or near "\'"');
        if (sql[i] === "'" && sql[i + 1] === "'") {
          s += "'";
          i += 2;
        } else if (sql[i] === "'") {
          i++;
          break;
        } else s += sql[i++];
      }
      out.push({ t: 'str', v: s });
    } else if (c === '"') {
      const j = sql.indexOf('"', i + 1);
      out.push({ t: 'qid', v: sql.slice(i + 1, j < 0 ? undefined : j) });
      i = j < 0 ? sql.length : j + 1;
    } else if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(sql[i + 1] ?? ''))) {
      const m = /^\d*\.?\d+(e[+-]?\d+)?/i.exec(sql.slice(i))!;
      out.push({ t: 'num', v: m[0] });
      i += m[0].length;
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][\w$]*/.exec(sql.slice(i))!;
      out.push({ t: 'id', v: m[0].toLowerCase() });
      i += m[0].length;
    } else {
      const two = sql.slice(i, i + 2);
      if (['<=', '>=', '<>', '!=', '::'].includes(two)) {
        out.push({ t: 'op', v: two });
        i += 2;
      } else {
        out.push({ t: 'op', v: c });
        i++;
      }
    }
  }
  return out;
}

/** Split a script into statements on `;` outside quotes. COPY data blocks are handled by psql. */
export function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    if (q) {
      cur += c;
      if (c === q) q = null;
    } else if (c === "'" || c === '"') {
      q = c;
      cur += c;
    } else if (c === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
      cur += '\n';
    } else if (c === ';') {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export type Expr =
  | { k: 'lit'; v: Value }
  | { k: 'col'; name: string }
  | { k: 'fn'; name: string; args: Expr[]; star?: boolean }
  | { k: 'star' };

export type Cond =
  | { k: 'cmp'; op: string; a: Expr; b: Expr }
  | { k: 'null'; a: Expr; not: boolean }
  | { k: 'and' | 'or'; a: Cond; b: Cond }
  | { k: 'not'; a: Cond };

export interface ColumnDef {
  name: string;
  type: string;
  notNull: boolean;
  primaryKey: boolean;
  serial: boolean;
  defaultValue?: Value;
}

export type Privilege = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE' | 'TRUNCATE' | 'CONNECT' | 'CREATE' | 'USAGE' | 'TEMPORARY';

export type Stmt =
  | { kind: 'createTable'; name: string; cols: ColumnDef[]; ifNotExists: boolean; pk: string[] }
  | { kind: 'insert'; table: string; cols?: string[]; rows: Expr[][] }
  | { kind: 'select'; items: { expr: Expr; alias?: string }[]; from?: string; where?: Cond; order: { expr: Expr; desc: boolean }[]; limit?: number }
  | { kind: 'update'; table: string; sets: [string, Expr][]; where?: Cond }
  | { kind: 'delete'; table: string; where?: Cond }
  | { kind: 'truncate'; tables: string[] }
  | { kind: 'drop'; what: 'table' | 'database' | 'role' | 'sequence'; names: string[]; ifExists: boolean }
  | { kind: 'createDatabase'; name: string; owner?: string }
  | { kind: 'role'; create: boolean; name: string; opts: RoleOpts }
  | { kind: 'alterOwner'; what: 'table' | 'database' | 'sequence' | 'schema'; name: string; owner: string }
  | { kind: 'grant'; revoke: boolean; privs: Privilege[] | 'ALL'; target: { type: 'table'; names: string[] } | { type: 'allTables'; schema: string } | { type: 'database'; name: string } | { type: 'schema'; name: string }; roles: string[] }
  | { kind: 'grantRole'; revoke: boolean; role: string; to: string[] }
  | { kind: 'createSequence'; name: string }
  | { kind: 'setDefault'; table: string; column: string; sequence: string }
  | { kind: 'addPrimaryKey'; table: string; cols: string[] }
  | { kind: 'copy'; table: string; cols: string[] }
  | { kind: 'noop'; tag: string }
  | { kind: 'show'; name: string };

export interface RoleOpts {
  login?: boolean;
  superuser?: boolean;
  createdb?: boolean;
  createrole?: boolean;
  password?: string | null;
}

/** Strip "public." and quotes from a table name. */
const bare = (n: string) => n.replace(/^public\./, '');

class Parser {
  i = 0;
  constructor(private toks: Tok[]) {}
  peek(o = 0): Tok | undefined {
    return this.toks[this.i + o];
  }
  is(...words: string[]): boolean {
    return words.every((w, o) => {
      const t = this.peek(o);
      return !!t && (t.t === 'id' || t.t === 'op') && t.v === w;
    });
  }
  eat(...words: string[]): boolean {
    if (!this.is(...words)) return false;
    this.i += words.length;
    return true;
  }
  near(): string {
    const t = this.peek();
    return t ? (t.t === 'str' ? `'${t.v}'` : t.v) : 'end of input';
  }
  syntax(): never {
    const t = this.peek();
    throw new SqlError(t ? `syntax error at or near "${t.t === 'str' ? `'${t.v}'` : t.v}"` : 'syntax error at end of input');
  }
  expect(...words: string[]): void {
    if (!this.eat(...words)) this.syntax();
  }
  ident(): string {
    const t = this.peek();
    if (!t || (t.t !== 'id' && t.t !== 'qid')) this.syntax();
    this.i++;
    let name = t.v;
    while (this.is('.')) {
      this.i++;
      const n = this.peek();
      if (!n || (n.t !== 'id' && n.t !== 'qid')) this.syntax();
      this.i++;
      name += '.' + n.v;
    }
    return name;
  }
  token(): string {
    const t = this.peek();
    if (!t) this.syntax();
    this.i++;
    return t.v;
  }
  end(): boolean {
    return this.i >= this.toks.length;
  }
  list<T>(f: () => T): T[] {
    const out = [f()];
    while (this.eat(',')) out.push(f());
    return out;
  }
  str(): string {
    const t = this.peek();
    if (!t || t.t !== 'str') this.syntax();
    this.i++;
    return t.v;
  }

  // ---------------------------------------------------------------- expressions
  primary(): Expr {
    const t = this.peek();
    if (!t) this.syntax();
    let e: Expr;
    if (t.t === 'num') {
      this.i++;
      e = { k: 'lit', v: Number(t.v) };
    } else if (t.t === 'str') {
      this.i++;
      e = { k: 'lit', v: t.v };
    } else if (t.t === 'op' && t.v === '*') {
      this.i++;
      e = { k: 'star' };
    } else if (t.t === 'op' && t.v === '-' && this.peek(1)?.t === 'num') {
      this.i += 2;
      e = { k: 'lit', v: -Number(this.toks[this.i - 1].v) };
    } else if (t.t === 'op' && t.v === '(') {
      this.i++;
      e = this.primary();
      this.expect(')');
    } else if (t.t === 'id' && ['null', 'true', 'false'].includes(t.v)) {
      this.i++;
      e = { k: 'lit', v: t.v === 'null' ? null : t.v === 'true' };
    } else if (t.t === 'id' || t.t === 'qid') {
      const name = this.ident();
      if (this.eat('(')) {
        if (this.eat('*')) {
          this.expect(')');
          e = { k: 'fn', name: name.replace(/^pg_catalog\./, ''), args: [], star: true };
        } else {
          const args = this.is(')') ? [] : this.list(() => this.primary());
          this.expect(')');
          e = { k: 'fn', name: name.replace(/^pg_catalog\./, ''), args };
        }
      } else if (['current_user', 'session_user', 'current_date', 'current_timestamp'].includes(name)) e = { k: 'fn', name, args: [] };
      else e = { k: 'col', name: name.includes('.') ? name.split('.').pop()! : name };
    } else this.syntax();
    while (this.eat('::')) this.ident();
    return e;
  }

  cond(): Cond {
    let a = this.condAnd();
    while (this.eat('or')) a = { k: 'or', a, b: this.condAnd() };
    return a;
  }
  condAnd(): Cond {
    let a = this.condNot();
    while (this.eat('and')) a = { k: 'and', a, b: this.condNot() };
    return a;
  }
  condNot(): Cond {
    if (this.eat('not')) return { k: 'not', a: this.condNot() };
    if (this.is('(') && this.looksLikeCond()) {
      this.i++;
      const c = this.cond();
      this.expect(')');
      return c;
    }
    const a = this.primary();
    if (this.eat('is')) {
      const not = this.eat('not');
      this.expect('null');
      return { k: 'null', a, not };
    }
    const t = this.peek();
    const ops = ['=', '<>', '!=', '<', '>', '<=', '>='];
    if (t && t.t === 'op' && ops.includes(t.v)) {
      this.i++;
      return { k: 'cmp', op: t.v === '!=' ? '<>' : t.v, a, b: this.primary() };
    }
    if (this.eat('like')) return { k: 'cmp', op: 'like', a, b: this.primary() };
    if (this.eat('ilike')) return { k: 'cmp', op: 'ilike', a, b: this.primary() };
    this.syntax();
  }
  looksLikeCond(): boolean {
    let depth = 0;
    for (let j = this.i; j < this.toks.length; j++) {
      const t = this.toks[j];
      if (t.v === '(') depth++;
      else if (t.v === ')' && --depth === 0) return false;
      else if (depth === 1 && t.t === 'id' && ['and', 'or', 'is', 'like'].includes(t.v)) return true;
      else if (depth === 1 && t.t === 'op' && ['=', '<', '>', '<=', '>=', '<>', '!='].includes(t.v)) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- statements
  statement(): Stmt {
    const s = this.inner();
    if (!this.end()) this.syntax();
    return s;
  }

  inner(): Stmt {
    if (this.eat('select')) return this.select();
    if (this.eat('insert', 'into')) return this.insert();
    if (this.eat('update')) {
      const table = bare(this.ident());
      this.expect('set');
      const sets = this.list((): [string, Expr] => {
        const c = this.ident();
        this.expect('=');
        return [c, this.primary()];
      });
      return { kind: 'update', table, sets, where: this.eat('where') ? this.cond() : undefined };
    }
    if (this.eat('delete', 'from')) {
      const table = bare(this.ident());
      return { kind: 'delete', table, where: this.eat('where') ? this.cond() : undefined };
    }
    if (this.eat('truncate')) {
      this.eat('table');
      return { kind: 'truncate', tables: this.list(() => bare(this.ident())) };
    }
    if (this.eat('create')) return this.create();
    if (this.eat('drop')) {
      const what = this.eat('table') ? 'table' : this.eat('database') ? 'database' : this.eat('role') || this.eat('user') ? 'role' : this.eat('sequence') ? 'sequence' : this.syntax();
      const ifExists = this.eat('if', 'exists');
      const names = this.list(() => bare(this.ident()));
      this.eat('cascade');
      return { kind: 'drop', what, names, ifExists };
    }
    if (this.eat('alter')) return this.alter();
    if (this.eat('grant')) return this.grant(false);
    if (this.eat('revoke')) return this.grant(true);
    if (this.eat('copy')) {
      const table = bare(this.ident());
      const cols = this.eat('(') ? this.list(() => this.ident()) : [];
      if (cols.length) this.expect(')');
      this.expect('from');
      if (!this.eat('stdin')) throw new SqlError('opsipelago: COPY ... FROM a file is not simulated (use FROM stdin)');
      return { kind: 'copy', table, cols };
    }
    for (const [w, tag] of [['begin', 'BEGIN'], ['start', 'START TRANSACTION'], ['commit', 'COMMIT'], ['end', 'COMMIT'], ['rollback', 'ROLLBACK']] as const) {
      if (this.eat(w)) {
        while (!this.end()) this.i++;
        return { kind: 'noop', tag };
      }
    }
    if (this.eat('set')) {
      while (!this.end()) this.i++;
      return { kind: 'noop', tag: 'SET' };
    }
    if (this.eat('show')) return { kind: 'show', name: this.ident() };
    if (this.eat('comment')) {
      while (!this.end()) this.i++;
      return { kind: 'noop', tag: 'COMMENT' };
    }
    this.syntax();
  }

  select(): Stmt {
    const items = this.list(() => {
      const expr = this.primary();
      let alias: string | undefined;
      if (this.eat('as')) alias = this.ident();
      else if (this.peek()?.t === 'id' && !['from', 'where', 'order', 'limit'].includes(this.peek()!.v)) alias = this.ident();
      return { expr, alias };
    });
    const from = this.eat('from') ? bare(this.ident()) : undefined;
    const where = this.eat('where') ? this.cond() : undefined;
    const order: { expr: Expr; desc: boolean }[] = [];
    if (this.eat('order', 'by')) {
      order.push(
        ...this.list(() => {
          const expr = this.primary();
          const desc = this.eat('desc');
          if (!desc) this.eat('asc');
          return { expr, desc };
        }),
      );
    }
    let limit: number | undefined;
    if (this.eat('limit')) limit = Number(this.token());
    return { kind: 'select', items, from, where, order, limit };
  }

  insert(): Stmt {
    const table = bare(this.ident());
    let cols: string[] | undefined;
    if (this.eat('(')) {
      cols = this.list(() => this.ident());
      this.expect(')');
    }
    this.expect('values');
    const rows = this.list(() => {
      this.expect('(');
      const r = this.list(() => this.primary());
      this.expect(')');
      return r;
    });
    return { kind: 'insert', table, cols, rows };
  }

  create(): Stmt {
    if (this.eat('table')) {
      const ifNotExists = this.eat('if', 'not', 'exists');
      const name = bare(this.ident());
      this.expect('(');
      const cols: ColumnDef[] = [];
      const pk: string[] = [];
      do {
        if (this.eat('primary', 'key')) {
          this.expect('(');
          pk.push(...this.list(() => this.ident()));
          this.expect(')');
          continue;
        }
        if (this.is('constraint')) {
          this.i += 2;
          this.expect('primary', 'key', '(');
          pk.push(...this.list(() => this.ident()));
          this.expect(')');
          continue;
        }
        const cname = this.ident();
        let type = this.ident();
        if (this.eat('(')) {
          type += `(${this.list(() => this.token()).join(',')})`;
          this.expect(')');
        }
        if (type === 'character' && this.eat('varying')) type = 'character varying';
        if (type === 'double' && this.eat('precision')) type = 'double precision';
        if (this.eat('without', 'time', 'zone')) type += ' without time zone';
        const col: ColumnDef = { name: cname, type, notNull: false, primaryKey: false, serial: /^(big|small)?serial$/.test(type) };
        for (;;) {
          if (this.eat('not', 'null')) col.notNull = true;
          else if (this.eat('null')) col.notNull = false;
          else if (this.eat('primary', 'key')) col.primaryKey = col.notNull = true;
          else if (this.eat('unique')) continue;
          else if (this.eat('default')) {
            const e = this.primary();
            if (e.k === 'lit') col.defaultValue = e.v;
            else if (e.k === 'fn' && e.name === 'now') col.defaultValue = 'now()';
          } else break;
        }
        if (col.serial) {
          col.notNull = true;
          col.type = type === 'bigserial' ? 'bigint' : type === 'smallserial' ? 'smallint' : 'integer';
        }
        cols.push(col);
      } while (this.eat(','));
      this.expect(')');
      return { kind: 'createTable', name, cols, ifNotExists, pk };
    }
    if (this.eat('database')) {
      const name = this.ident();
      let owner: string | undefined;
      while (!this.end()) {
        if (this.eat('owner')) {
          this.eat('=');
          owner = this.ident();
        } else this.i++;
      }
      return { kind: 'createDatabase', name, owner };
    }
    const user = this.is('user');
    if (this.eat('role') || this.eat('user')) {
      const name = this.ident();
      return { kind: 'role', create: true, name, opts: this.roleOpts(user) };
    }
    if (this.eat('sequence')) {
      const name = bare(this.ident());
      while (!this.end()) this.i++;
      return { kind: 'createSequence', name };
    }
    if (this.eat('index') || this.eat('unique', 'index') || this.eat('extension') || this.eat('schema')) {
      while (!this.end()) this.i++;
      return { kind: 'noop', tag: 'CREATE INDEX' };
    }
    this.syntax();
  }

  roleOpts(login: boolean): RoleOpts {
    const o: RoleOpts = login ? { login: true } : {};
    this.eat('with');
    while (!this.end()) {
      if (this.eat('login')) o.login = true;
      else if (this.eat('nologin')) o.login = false;
      else if (this.eat('superuser')) o.superuser = true;
      else if (this.eat('nosuperuser')) o.superuser = false;
      else if (this.eat('createdb')) o.createdb = true;
      else if (this.eat('nocreatedb')) o.createdb = false;
      else if (this.eat('createrole')) o.createrole = true;
      else if (this.eat('nocreaterole')) o.createrole = false;
      else if (this.eat('encrypted') || this.eat('inherit') || this.eat('noinherit')) continue;
      else if (this.eat('password')) o.password = this.eat('null') ? null : this.str();
      else this.syntax();
    }
    return o;
  }

  alter(): Stmt {
    if (this.eat('role') || this.eat('user')) {
      const name = this.ident();
      if (this.eat('owner')) this.syntax();
      return { kind: 'role', create: false, name, opts: this.roleOpts(false) };
    }
    const what = this.eat('table') ? 'table' : this.eat('database') ? 'database' : this.eat('sequence') ? 'sequence' : this.eat('schema') ? 'schema' : this.syntax();
    this.eat('only');
    const name = bare(this.ident());
    if (this.eat('owner', 'to')) return { kind: 'alterOwner', what, name, owner: this.ident() };
    if (what === 'table' && this.eat('alter', 'column')) {
      const column = this.ident();
      this.expect('set', 'default');
      const e = this.primary();
      const seq = e.k === 'fn' && e.name === 'nextval' && e.args[0]?.k === 'lit' ? bare(String(e.args[0].v)) : '';
      return { kind: 'setDefault', table: name, column, sequence: seq };
    }
    if (what === 'table' && this.eat('add', 'constraint')) {
      this.ident();
      this.expect('primary', 'key', '(');
      const cols = this.list(() => this.ident());
      this.expect(')');
      return { kind: 'addPrimaryKey', table: name, cols };
    }
    if (what === 'sequence') {
      while (!this.end()) this.i++;
      return { kind: 'noop', tag: 'ALTER SEQUENCE' };
    }
    throw new SqlError(`opsipelago: this ALTER ${what.toUpperCase()} is not simulated`);
  }

  grant(revoke: boolean): Stmt {
    // GRANT role TO role
    if (this.peek()?.t === 'id' && !['select', 'insert', 'update', 'delete', 'truncate', 'all', 'connect', 'create', 'usage', 'temporary', 'temp'].includes(this.peek()!.v)) {
      const role = this.ident();
      this.expect(revoke ? 'from' : 'to');
      return { kind: 'grantRole', revoke, role, to: this.list(() => this.ident()) };
    }
    let privs: Privilege[] | 'ALL';
    if (this.eat('all')) {
      this.eat('privileges');
      privs = 'ALL';
    } else privs = this.list(() => this.ident().toUpperCase().replace('TEMP', 'TEMPORARY') as Privilege);
    this.expect('on');
    let target: Extract<Stmt, { kind: 'grant' }>['target'];
    if (this.eat('all', 'tables', 'in', 'schema')) target = { type: 'allTables', schema: this.ident() };
    else if (this.eat('database')) target = { type: 'database', name: this.ident() };
    else if (this.eat('schema')) target = { type: 'schema', name: this.ident() };
    else if (this.eat('all', 'sequences', 'in', 'schema') || this.eat('sequence')) {
      this.ident();
      while (!this.is(revoke ? 'from' : 'to')) this.i++;
      target = { type: 'table', names: [] };
    } else {
      this.eat('table');
      target = { type: 'table', names: this.list(() => bare(this.ident())) };
    }
    this.expect(revoke ? 'from' : 'to');
    const roles = this.list(() => (this.eat('public') ? 'PUBLIC' : this.ident()));
    return { kind: 'grant', revoke, privs, target, roles };
  }
}

export function parse(sql: string): Stmt {
  return new Parser(tokenize(sql)).statement();
}
