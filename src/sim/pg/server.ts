/**
 * The PostgreSQL server on a machine: its cluster (created on first start), the config files it reads
 * (postgresql.conf, pg_hba.conf) at start and reload, and libpq's view of connecting to it.
 */
import { appStart, reloadHooks } from '../systemd/hooks';
import { findMachine, reach, worldOf } from '../machines';
import { resolveHost } from '../netsim/resolve';
import type { SimState } from '../state';
import { Vfs } from '../vfs/vfs';
import { canConnect } from './engine';
import type { Database, HbaRule, PgCluster } from './types';

export const PG_VERSION = '16.4';
export const CONF = '/etc/postgresql/16/main/postgresql.conf';
export const HBA = '/etc/postgresql/16/main/pg_hba.conf';
export const SOCKET = '/var/run/postgresql/.s.PGSQL.5432';

export const DEFAULT_CONF = `# -----------------------------
# PostgreSQL configuration file
# -----------------------------
#
# This file consists of lines of the form:
#
#   name = value
#
# Changes that are marked "(change requires restart)" need a restart of the
# server; the others take effect on reload (systemctl reload postgresql).

data_directory = '/var/lib/postgresql/16/main'		# use data in another directory
hba_file = '/etc/postgresql/16/main/pg_hba.conf'	# host-based authentication file

#------------------------------------------------------------------------------
# CONNECTIONS AND AUTHENTICATION
#------------------------------------------------------------------------------

#listen_addresses = 'localhost'		# what IP address(es) to listen on;
					# comma-separated list of addresses;
					# defaults to 'localhost'; use '*' for all
					# (change requires restart)
port = 5432				# (change requires restart)
max_connections = 100			# (change requires restart)
password_encryption = scram-sha-256	# scram-sha-256 or md5
`;

export const DEFAULT_HBA = `# PostgreSQL Client Authentication Configuration File
# ===================================================
#
# TYPE  DATABASE        USER            ADDRESS                 METHOD

# Database administrative login by Unix domain socket
local   all             postgres                                peer

# "local" is for Unix domain socket connections only
local   all             all                                     peer
# IPv4 local connections:
host    all             all             127.0.0.1/32            scram-sha-256
# IPv6 local connections:
host    all             all             ::1/128                 scram-sha-256
# Allow replication connections from localhost, by a user with the
# replication privilege.
local   replication     all                                     peer
host    replication     all             127.0.0.1/32            scram-sha-256
`;

const rootVfs = (s: SimState) => new Vfs(s.fs, { name: 'root', groups: ['root'] }, () => s.clock);

function read(s: SimState, path: string): string | null {
  try {
    return rootVfs(s).readFile(path);
  } catch {
    return null;
  }
}

/** listen_addresses and port from postgresql.conf. */
export function parseConf(text: string): { listen: string[]; port: number } {
  const get = (k: string) => {
    let v: string | undefined;
    for (const line of text.split('\n')) {
      const m = new RegExp(`^\\s*${k}\\s*=\\s*('([^']*)'|[^\\s#]+)`).exec(line);
      if (m) v = m[2] ?? m[1];
    }
    return v;
  };
  return { listen: (get('listen_addresses') ?? 'localhost').split(',').map((x) => x.trim()).filter(Boolean), port: Number(get('port') ?? 5432) };
}

const METHODS = ['trust', 'reject', 'peer', 'md5', 'scram-sha-256', 'password', 'ident'];

export function parseHba(text: string): { rules: HbaRule[] } | { errors: string[] } {
  const rules: HbaRule[] = [];
  const errors: string[] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.replace(/#.*$/, '').trim();
    if (!line) return;
    const f = line.split(/\s+/);
    const type = f[0] as HbaRule['type'];
    const at = `line ${i + 1} of configuration file "${HBA}"`;
    if (!['local', 'host', 'hostssl', 'hostnossl'].includes(type)) {
      errors.push(`invalid connection type "${f[0]}"`, `CONTEXT:  ${at}`);
      return;
    }
    const n = type === 'local' ? 4 : 5;
    if (f.length < n) {
      errors.push(`end-of-line before authentication method`, `CONTEXT:  ${at}`);
      return;
    }
    const method = f[n - 1];
    if (!METHODS.includes(method)) {
      errors.push(`invalid authentication method "${method}"`, `CONTEXT:  ${at}`);
      return;
    }
    let address = type === 'local' ? undefined : f[3];
    if (address && !address.includes('/') && /^\d+\.\d+\.\d+\.\d+$/.test(address) && f.length > n) address = `${address}/${f[4]}`;
    if (address && /^\d+\.\d+\.\d+\.\d+$/.test(address)) {
      errors.push(`invalid IP mask "${address}": Name or service not known`, `CONTEXT:  ${at}`);
      return;
    }
    rules.push({ line: i + 1, type, databases: f[1].split(','), users: f[2].split(','), address, method });
  });
  return errors.length ? { errors } : { rules };
}

function ipInCidr(ip: string, cidr: string): boolean {
  if (cidr === 'all') return true;
  if (cidr.includes(':')) return ip === '::1' && cidr.startsWith('::1');
  const [base, bitsRaw] = cidr.split('/');
  const bits = Number(bitsRaw ?? 32);
  const toInt = (x: string) => x.split('.').reduce((a, o) => (a << 8) + Number(o), 0) >>> 0;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(ip) || !/^\d+\.\d+\.\d+\.\d+$/.test(base)) return false;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (toInt(ip) & mask) === (toInt(base) & mask);
}

export function matchHba(rules: HbaRule[], local: boolean, db: string, user: string, ip?: string): HbaRule | undefined {
  return rules.find((r) => {
    if (local !== (r.type === 'local')) return false;
    if (!r.databases.some((d) => d === 'all' || d === db || (d === 'sameuser' && db === user))) return false;
    if (!r.users.some((u) => u === 'all' || u === user)) return false;
    if (!local && r.address && !ipInCidr(ip ?? '', r.address)) return false;
    return true;
  });
}

function newCluster(): PgCluster {
  const db = (name: string): Database => ({ name, owner: 'postgres', tables: {}, sequences: {}, connect: ['PUBLIC'], schemaCreate: [] });
  return {
    version: PG_VERSION,
    roles: { postgres: { name: 'postgres', login: true, superuser: true, createdb: true, createrole: true } },
    databases: { postgres: db('postgres'), template1: db('template1') },
    loaded: { listen: ['localhost'], port: 5432, hba: (parseHba(DEFAULT_HBA) as { rules: HbaRule[] }).rules },
  };
}

/** Make sure the config files exist (the package ships them) and return the machine's cluster. */
export function clusterOf(m: SimState): PgCluster {
  if (!m.pg) {
    const v = rootVfs(m);
    v.mkdir('/etc/postgresql/16/main', { parents: true });
    if (!v.exists(CONF)) v.writeFile(CONF, DEFAULT_CONF);
    if (!v.exists(HBA)) {
      v.writeFile(HBA, DEFAULT_HBA);
      v.chmod(HBA, 0o640);
    }
    m.pg = newCluster();
  }
  return m.pg;
}

/** Whether the postgres server process is running on the machine. */
export function running(m: SimState): boolean {
  return m.processes.some((p) => /postgres/.test(p.command) && p.ports?.length);
}

// Start: read both files; a broken pg_hba.conf stops the server from starting.
appStart.postgres = (state) => {
  const c = clusterOf(state);
  const conf = parseConf(read(state, CONF) ?? DEFAULT_CONF);
  const hba = parseHba(read(state, HBA) ?? DEFAULT_HBA);
  if ('errors' in hba) return { error: [...hba.errors.map((e) => `LOG:  ${e}`), 'FATAL:  could not load /etc/postgresql/16/main/pg_hba.conf'] };
  c.loaded = { listen: conf.listen, port: conf.port, hba: hba.rules };
  return { ports: [conf.port], bind: { [conf.port]: bindAddresses(conf.listen) } };
};

/** The sockets listen_addresses opens: '*' = every interface, 'localhost' = loopback. */
export function bindAddresses(listen: string[]): string[] {
  if (listen.some((l) => l === '*' || l === '0.0.0.0')) return ['0.0.0.0'];
  const out = listen.map((l) => (l === 'localhost' ? '127.0.0.1' : l)).filter((l) => /^\d+\.\d+\.\d+\.\d+$/.test(l));
  return out.length ? [...new Set(out)] : ['127.0.0.1'];
}

/** Reload: pg_hba.conf applies now; listen_addresses and port wait for a restart. */
export function reloadCluster(state: SimState): { msg: string; prio: number }[] {
  const c = clusterOf(state);
  const out = [{ msg: 'LOG:  received SIGHUP, reloading configuration files', prio: 6 }];
  const conf = parseConf(read(state, CONF) ?? DEFAULT_CONF);
  if (conf.listen.join(',') !== c.loaded.listen.join(',')) out.push({ msg: 'LOG:  parameter "listen_addresses" cannot be changed without restarting the server', prio: 6 });
  if (conf.port !== c.loaded.port) out.push({ msg: 'LOG:  parameter "port" cannot be changed without restarting the server', prio: 6 });
  const hba = parseHba(read(state, HBA) ?? DEFAULT_HBA);
  if ('errors' in hba) out.push(...hba.errors.map((msg) => ({ msg: `LOG:  ${msg}`, prio: 3 })), { msg: 'LOG:  pg_hba.conf was not reloaded', prio: 3 });
  else c.loaded.hba = hba.rules;
  return out;
}

reloadHooks.push((state, _unit, exe) => (/\/postgres$/.test(exe) ? reloadCluster(state) : undefined));

// ---------------------------------------------------------------- connecting

export interface ConnectRequest {
  host?: string;
  port?: number;
  user: string;
  db: string;
  password?: string;
  /** The OS user running the client (peer authentication). */
  osUser: string;
}

export type Connected = { ok: true; machine: SimState; cluster: PgCluster; user: string; db: Database } | { ok: false; error: string };

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);

/** libpq's connection attempt, with its exact failure messages. */
export function connect(client: SimState, req: ConnectRequest): Connected {
  const port = req.port ?? 5432;
  const local = !req.host || req.host.startsWith('/');
  const where = local ? `on socket "/var/run/postgresql/.s.PGSQL.${port}"` : '';
  let target: SimState | undefined;
  let clientIp = '127.0.0.1';
  let at = '';
  if (local || LOOPBACK.has(req.host!) || req.host === client.hostname) {
    target = client;
    if (!local) at = `at "${req.host}" (${req.host === 'localhost' ? '127.0.0.1' : req.host === client.hostname ? client.machine?.ip ?? '127.0.1.1' : req.host}), port ${port}`;
  } else {
    const world = client.machines ? client : worldOf(client);
    const ip = /^\d+\.\d+\.\d+\.\d+$/.test(req.host!) ? req.host! : world ? resolveHost(world, req.host!) : null;
    if (!ip) return { ok: false, error: `could not translate host name "${req.host}" to address: Name or service not known` };
    at = `at "${req.host}" (${ip}), port ${port}`;
    target = world ? findMachine(world, req.host!) : undefined;
    clientIp = client.machine?.ip ?? client.net?.interfaces.find((i) => i.name !== 'lo')?.ip ?? '10.0.1.15';
    if (!target) return { ok: false, error: `connection to server ${at} failed: Connection refused\n\tIs the server running on that host and accepting TCP/IP connections?` };
    const r = reach(world!, target, ip, port, client.machine?.ip);
    if (r === 'timeout') return { ok: false, error: `connection to server ${at} failed: Connection timed out\n\tIs the server running on that host and accepting TCP/IP connections?` };
    if (r === 'refused') return { ok: false, error: `connection to server ${at} failed: Connection refused\n\tIs the server running on that host and accepting TCP/IP connections?` };
  }
  const prefix = `connection to server ${local ? where : at} failed: `;
  if (!running(target) || !target.pg) {
    return { ok: false, error: local ? `${prefix}No such file or directory\n\tIs the server running locally and accepting connections on that socket?` : `${prefix}Connection refused\n\tIs the server running on that host and accepting TCP/IP connections?` };
  }
  const c = target.pg;
  if (port !== c.loaded.port) return { ok: false, error: local ? `${prefix}No such file or directory\n\tIs the server running locally and accepting connections on that socket?` : `${prefix}Connection refused\n\tIs the server running on that host and accepting TCP/IP connections?` };
  const remote = !local && !LOOPBACK.has(req.host!);
  if (remote && !c.loaded.listen.some((l) => l === '*' || l === '0.0.0.0' || l === target!.machine?.ip)) {
    return { ok: false, error: `${prefix}Connection refused\n\tIs the server running on that host and accepting TCP/IP connections?` };
  }
  const rule = matchHba(c.loaded.hba, local, req.db, req.user, clientIp);
  const fatal = (m: string) => ({ ok: false as const, error: `${prefix}FATAL:  ${m}` });
  if (!rule) return fatal(`no pg_hba.conf entry for host "${clientIp}", user "${req.user}", database "${req.db}", no encryption`);
  const role = c.roles[req.user];
  if (rule.method === 'reject') return fatal(`pg_hba.conf rejects connection for host "${clientIp}", user "${req.user}", database "${req.db}", no encryption`);
  if (rule.method === 'peer' || rule.method === 'ident') {
    if (!local) return fatal(`Ident authentication failed for user "${req.user}"`);
    if (req.osUser !== req.user) return fatal(`Peer authentication failed for user "${req.user}"`);
    if (!role) return fatal(`role "${req.user}" does not exist`);
  } else if (rule.method !== 'trust') {
    if (req.password === undefined) return { ok: false, error: `${prefix}fe_sendauth: no password supplied` };
    if (!role || role.password === undefined || role.password !== req.password) return fatal(`password authentication failed for user "${req.user}"`);
  } else if (!role) return fatal(`role "${req.user}" does not exist`);
  if (!role!.login) return fatal(`role "${req.user}" is not permitted to log in`);
  const db = c.databases[req.db];
  if (!db) return fatal(`database "${req.db}" does not exist`);
  if (!canConnect(role!, db)) return { ok: false, error: `${prefix}FATAL:  permission denied for database "${req.db}"\nDETAIL:  User does not have CONNECT privilege.` };
  return { ok: true, machine: target, cluster: c, user: req.user, db };
}
