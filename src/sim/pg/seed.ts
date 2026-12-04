/** Superuser SQL without a client: mission seeding and validator checks. */
import type { SimState } from '../state';
import { copyIn, execute, Session } from './engine';
import { render } from './format';
import { clusterOf } from './server';
import { parse, splitStatements, SqlError } from './sql';

function session(m: SimState, db: string): Session | null {
  const c = clusterOf(m);
  const d = c.databases[db];
  // A superuser: postgres, or rdsadmin on Amazon RDS.
  const role = c.roles.postgres?.superuser ? c.roles.postgres : Object.values(c.roles).find((r) => r.superuser) ?? c.roles.postgres;
  return d ? { cluster: c, role, db: d, now: m.clock } : null;
}

/** Run statements as postgres; COPY blocks are not supported here. Throws on SQL errors (mission bugs). */
export function seedSql(m: SimState, db: string, sql: string): void {
  for (const stmt of splitStatements(sql)) {
    const s = session(m, db);
    if (!s) throw new Error(`postgres seed: database "${db}" does not exist`);
    const st = parse(stmt);
    if (st.kind === 'copy') copyIn(s, st.table, st.cols, []);
    else execute(s, st);
  }
}

/** The -tA output of one query run as postgres, or null if it fails. */
export function superSql(m: SimState, db: string, sql: string): string | null {
  const s = session(m, db);
  if (!s) return null;
  try {
    let out = '';
    for (const stmt of splitStatements(sql)) {
      const r = execute(s, parse(stmt));
      if (r.columns) out += render({ columns: r.columns, rows: r.rows ?? [], scale: r.scale }, { tuplesOnly: true, unaligned: true });
    }
    return out;
  } catch (e) {
    if (e instanceof SqlError) return null;
    throw e;
  }
}
