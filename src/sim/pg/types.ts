/** PostgreSQL on a machine: plain JSON in that machine's SimState. */

export type Value = string | number | boolean | null;

export interface Column {
  name: string;
  /** Type as written (integer, text, numeric(10,2), ...). */
  type: string;
  notNull: boolean;
  primaryKey: boolean;
  /** Sequence feeding the default (serial columns). */
  sequence?: string;
  defaultValue?: Value;
}

export interface Table {
  name: string;
  owner: string;
  columns: Column[];
  rows: Value[][];
  /** role → privileges (SELECT, INSERT, UPDATE, DELETE, TRUNCATE). */
  grants: Record<string, string[]>;
}

export interface Database {
  name: string;
  owner: string;
  tables: Record<string, Table>;
  sequences: Record<string, number>;
  /** Roles with CONNECT; "PUBLIC" means everyone (the default). */
  connect: string[];
  /** Roles granted CREATE on schema public (besides the database owner). */
  schemaCreate: string[];
}

export interface Role {
  name: string;
  login: boolean;
  superuser: boolean;
  createdb: boolean;
  createrole: boolean;
  /** Plain text in the simulator (real PostgreSQL stores a SCRAM verifier). */
  password?: string;
}

export interface HbaRule {
  line: number;
  type: 'local' | 'host' | 'hostssl' | 'hostnossl';
  databases: string[];
  users: string[];
  address?: string;
  method: string;
}

export interface PgCluster {
  version: string;
  roles: Record<string, Role>;
  databases: Record<string, Database>;
  /** What the running server loaded from its config files. */
  loaded: { listen: string[]; port: number; hba: HbaRule[] };
}
