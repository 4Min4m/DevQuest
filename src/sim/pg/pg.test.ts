import { describe, expect, it } from 'vitest';
import '../../game/packs/platform';
import { buildInitialState } from '../../game/initialState';
import { evaluatePlatform } from '../../game/platformChecks';
import { makeShell } from '../testing';

const SCHEMA = `CREATE ROLE shop LOGIN PASSWORD 'shop-pw';
CREATE DATABASE shop OWNER shop;`;
const DATA = `CREATE TABLE orders (id serial PRIMARY KEY, customer text NOT NULL, total numeric(10,2));
INSERT INTO orders (customer, total) VALUES ('alice', 12.5), ('bob', 30), ('carol', 7.25);
ALTER TABLE orders OWNER TO shop;`;

function world() {
  const t = makeShell(
    buildInitialState({
      machines: [
        { hostname: 'db1', ip: '10.0.2.21', packages: ['postgresql'] },
        { hostname: 'app1', ip: '10.0.2.11' },
      ],
      postgres: [
        { host: 'db1', sql: SCHEMA },
        { host: 'db1', db: 'shop', sql: DATA },
      ],
    }),
  );
  t.setup('ssh ubuntu@db1 true 2>/dev/null; true');
  return t;
}

const onDb = (sql: string) => `ssh ubuntu@db1 "sudo -u postgres psql -d shop -c \\"${sql}\\""`;

describe('psql on the server', () => {
  it('connects as postgres with peer authentication and formats results like psql', () => {
    const t = world();
    expect(t.run('ssh ubuntu@db1 psql').err).toBe('psql: error: connection to server on socket "/var/run/postgresql/.s.PGSQL.5432" failed: FATAL:  role "ubuntu" does not exist\n');
    expect(t.run('ssh ubuntu@db1 psql -U postgres').err).toContain('FATAL:  Peer authentication failed for user "postgres"');
    expect(t.run(onDb('SELECT * FROM orders ORDER BY id')).out).toBe(' id | customer | total \n----+----------+-------\n  1 | alice    | 12.50\n  2 | bob      | 30.00\n  3 | carol    |  7.25\n(3 rows)\n\n'.replace(' total \n', ' total\n'));
    expect(t.run(onDb('SELECT count(*), sum(total) FROM orders WHERE total > 10')).out).toBe(' count |  sum\n-------+-------\n     2 | 42.50\n(1 row)\n\n');
    expect(t.run(`ssh ubuntu@db1 "sudo -u postgres psql -d shop -tA -c \\"SELECT customer FROM orders WHERE customer LIKE 'b%'\\""`).out).toBe('bob\n');
    expect(t.run(onDb("INSERT INTO orders (customer) VALUES ('dave')")).out).toBe('INSERT 0 1\n');
    expect(t.run(onDb('INSERT INTO orders (id, customer) VALUES (1, \'x\')')).err).toBe('ERROR:  duplicate key value violates unique constraint "orders_pkey"\nDETAIL:  Key (id)=(1) already exists.\n');
    expect(t.run(onDb('INSERT INTO orders (total) VALUES (1)')).err).toContain('ERROR:  null value in column "customer" of relation "orders" violates not-null constraint');
    expect(t.run(onDb('SELECT * FROM nope')).err).toBe('ERROR:  relation "nope" does not exist\n');
    expect(t.run(onDb('SELEC 1')).err).toBe('ERROR:  syntax error at or near "selec"\n');
    expect(t.run(onDb("UPDATE orders SET total = 9 WHERE customer = 'dave'")).out).toBe('UPDATE 1\n');
    expect(t.run(onDb('DELETE FROM orders WHERE id = 4')).out).toBe('DELETE 1\n');
    expect(t.run('ssh ubuntu@db1 "sudo -u postgres psql -c \'\\\\l\'"').out).toMatch(/List of databases\n.*\n.*\n postgres\s+\| postgres \| UTF8/);
    expect(t.run('ssh ubuntu@db1 "sudo -u postgres psql -c \'\\\\du\'"').out).toMatch(/ postgres\s+\| Superuser, Create role, Create DB, Replication, Bypass RLS\n shop\s+\|/);
    expect(t.run('ssh ubuntu@db1 "sudo -u postgres psql -d shop -c \'\\\\dt\'"').out).toBe('        List of relations\n Schema |  Name  | Type  | Owner\n--------+--------+-------+-------\n public | orders | table | shop\n(1 row)\n\n');
    expect(t.run('ssh ubuntu@db1 pg_lsclusters').out).toContain('16  main    5432 online postgres');
    expect(t.run('ssh ubuntu@db1 "sudo -u postgres psql"').err).toContain('interactive psql is not simulated');
    expect(t.run('ssh ubuntu@db1 "sudo -u postgres psql -d nope -c \'select 1\'"').err).toContain('FATAL:  database "nope" does not exist');
  });

  it('runs scripts from here-documents and files, stopping on error when asked', () => {
    const t = world();
    const out = t.run(`ssh ubuntu@db1 "sudo -u postgres psql -d shop <<'EOF'\nCREATE TABLE notes (id int, body text);\nINSERT INTO notes VALUES (1, 'hi');\nSELECT body FROM notes;\nEOF"`);
    expect(out.out).toBe('CREATE TABLE\nINSERT 0 1\n body\n------\n hi\n(1 row)\n\n');
    t.setup(`ssh ubuntu@db1 "printf 'SELECT 1;\\nSELECT nope FROM notes;\\nSELECT 2;\\n' > /tmp/s.sql"`);
    const r = t.run('ssh ubuntu@db1 "sudo -u postgres psql -d shop -tA -v ON_ERROR_STOP=1 -f /tmp/s.sql"');
    expect(r.err).toBe('psql:/tmp/s.sql:2: ERROR:  column "nope" does not exist\n');
    expect(r.out).toBe('1\n');
    expect(r.code).toBe(3);
  });
});

describe('roles and privileges', () => {
  it('follows PostgreSQL 16 rules: public schema, table grants, CONNECT', () => {
    const t = world();
    t.setup(`ssh ubuntu@db1 "sudo -u postgres psql -c \\"CREATE ROLE reporting LOGIN PASSWORD 'r'\\""`);
    // Local TCP connections use scram-sha-256: a password is needed.
    expect(t.run('ssh ubuntu@db1 psql -h localhost -U reporting -d shop -c "select 1"').err).toBe('psql: error: connection to server at "localhost" (127.0.0.1), port 5432 failed: fe_sendauth: no password supplied\n');
    expect(t.run('ssh ubuntu@db1 "PGPASSWORD=bad psql -h localhost -U reporting -d shop -c \'select 1\'"').err).toContain('FATAL:  password authentication failed for user "reporting"');
    const asReporting = (sql: string) => t.run(`ssh ubuntu@db1 "PGPASSWORD=r psql -h localhost -U reporting -d shop -c \\"${sql}\\""`);
    expect(asReporting('SELECT count(*) FROM orders').err).toBe('ERROR:  permission denied for table orders\n');
    expect(asReporting('CREATE TABLE x (id int)').err).toBe('ERROR:  permission denied for schema public\n');
    t.setup(`ssh ubuntu@db1 "PGPASSWORD=shop-pw psql -h localhost -U shop -d shop -c 'GRANT SELECT ON ALL TABLES IN SCHEMA public TO reporting'"`);
    expect(asReporting('SELECT count(*) FROM orders').out).toBe(' count\n-------\n     3\n(1 row)\n\n');
    expect(asReporting("INSERT INTO orders (customer) VALUES ('x')").err).toBe('ERROR:  permission denied for table orders\n');
    t.setup(`ssh ubuntu@db1 "sudo -u postgres psql -c 'REVOKE CONNECT ON DATABASE shop FROM PUBLIC'"`);
    expect(asReporting('SELECT 1').err).toBe('psql: error: connection to server at "localhost" (127.0.0.1), port 5432 failed: FATAL:  permission denied for database "shop"\nDETAIL:  User does not have CONNECT privilege.\n');
    expect(asReporting('SELECT 1').code).toBe(2);
    t.setup(`ssh ubuntu@db1 "sudo -u postgres psql -c 'ALTER ROLE reporting NOLOGIN'"`);
    expect(asReporting('SELECT 1').err).toContain('FATAL:  role "reporting" is not permitted to log in');
  });
});

describe('remote access', () => {
  it('needs listen_addresses (restart), a pg_hba.conf line (reload) and the password', () => {
    const t = world();
    const remote = 'PGPASSWORD=shop-pw psql -h db1 -U shop -d shop -tA -c "SELECT count(*) FROM orders"';
    expect(t.run(remote).err).toBe('psql: error: connection to server at "db1" (10.0.2.21), port 5432 failed: Connection refused\n\tIs the server running on that host and accepting TCP/IP connections?\n');
    t.setup(`ssh ubuntu@db1 "sudo sed -i \\"s/^#listen_addresses = 'localhost'/listen_addresses = '*'/\\" /etc/postgresql/16/main/postgresql.conf"`);
    t.setup('ssh ubuntu@db1 sudo systemctl reload postgresql');
    expect(t.run('ssh ubuntu@db1 sudo journalctl -u postgresql --no-pager | grep listen_addresses').out).toContain('parameter "listen_addresses" cannot be changed without restarting the server');
    expect(t.run(remote).err).toContain('Connection refused');
    t.setup('ssh ubuntu@db1 sudo systemctl restart postgresql');
    expect(t.run(remote).err).toBe('psql: error: connection to server at "db1" (10.0.2.21), port 5432 failed: FATAL:  no pg_hba.conf entry for host "10.0.1.15", user "shop", database "shop", no encryption\n');
    t.setup(`ssh ubuntu@db1 "echo 'host shop shop 10.0.1.0/24 scram-sha-256' | sudo tee -a /etc/postgresql/16/main/pg_hba.conf > /dev/null"`);
    expect(t.run(remote).err).toContain('no pg_hba.conf entry');
    t.setup('ssh ubuntu@db1 sudo systemctl reload postgresql');
    expect(t.run(remote)).toMatchObject({ code: 0, out: '3\n' });
    expect(evaluatePlatform({ type: 'pgConnect', host: 'db1', db: 'shop', user: 'shop', password: 'shop-pw' }, t.state)).toBe(true);
    expect(evaluatePlatform({ type: 'pgConnect', host: 'db1', db: 'shop', user: 'shop', password: 'shop-pw', from: 'app1' }, t.state)).toBe(false);
    // A broken pg_hba.conf is not loaded on reload, and stops a restart.
    t.setup(`ssh ubuntu@db1 "echo 'hots all all 0.0.0.0/0 trust' | sudo tee -a /etc/postgresql/16/main/pg_hba.conf > /dev/null"`, 'ssh ubuntu@db1 sudo systemctl reload postgresql');
    expect(t.run(remote).out).toBe('3\n');
    expect(t.run('ssh ubuntu@db1 sudo journalctl -u postgresql --no-pager').out).toContain('pg_hba.conf was not reloaded');
    t.run('ssh ubuntu@db1 sudo systemctl restart postgresql');
    expect(t.run('ssh ubuntu@db1 systemctl is-active postgresql').out).toBe('failed\n');
    expect(t.run(remote).err).toContain('Connection refused');
  });

  it('listen_addresses decides which sockets exist: ss, nc and pg_isready agree', () => {
    const t = world();
    t.setup('ssh ubuntu@app1 true 2>/dev/null; true');
    expect(t.run('ssh ubuntu@db1 ss -tln').out).toMatch(/127\.0\.0\.1:5432/);
    expect(t.run('ssh ubuntu@db1 pg_isready')).toMatchObject({ code: 0, out: '/var/run/postgresql:5432 - accepting connections\n' });
    expect(t.run('ssh ubuntu@db1 pg_isready -h localhost').out).toBe('localhost:5432 - accepting connections\n');
    expect(t.run('ssh ubuntu@db1 nc -zv localhost 5432').err).toBe('Connection to localhost (127.0.0.1) 5432 port [tcp/postgresql] succeeded!\n');
    // From the other machines, nothing listens on 10.0.2.21:5432 yet.
    expect(t.run('pg_isready -h db1')).toMatchObject({ code: 2, out: 'db1:5432 - no response\n' });
    expect(t.run('ssh ubuntu@app1 nc -zv db1 5432')).toMatchObject({ code: 1, err: 'nc: connect to db1 (10.0.2.21) port 5432 (tcp) failed: Connection refused\n' });
    t.setup(`ssh ubuntu@db1 "sudo sed -i \\"s/^#listen_addresses = 'localhost'/listen_addresses = '*'/\\" /etc/postgresql/16/main/postgresql.conf"`, 'ssh ubuntu@db1 sudo systemctl restart postgresql');
    expect(t.run('ssh ubuntu@db1 ss -tln').out).toMatch(/ 0\.0\.0\.0:5432 /);
    expect(t.run('ssh ubuntu@app1 nc -zv db1 5432')).toMatchObject({ code: 0, err: 'Connection to db1 (10.0.2.21) 5432 port [tcp/postgresql] succeeded!\n' });
    // Accepting connections even though pg_hba.conf would refuse this client.
    expect(t.run('pg_isready -h db1')).toMatchObject({ code: 0, out: 'db1:5432 - accepting connections\n' });
    expect(t.run('pg_isready -h nope')).toMatchObject({ code: 3, out: 'nope:5432 - no attempt\n' });
    expect(t.run('pg_isready -q -h db1')).toMatchObject({ code: 0, out: '' });
  });

  it('reads ~/.pgpass only when it is private, and URIs', () => {
    const t = world();
    t.setup(`ssh ubuntu@db1 "sudo -u postgres psql -c \\"ALTER ROLE shop PASSWORD 'p'\\""`, "ssh ubuntu@db1 \"echo 'localhost:5432:shop:shop:p' > ~/.pgpass\"");
    expect(t.run('ssh ubuntu@db1 psql -h localhost -U shop -d shop -c "select 1"').err).toContain('has group or world access');
    t.setup('ssh ubuntu@db1 chmod 600 .pgpass');
    expect(t.run('ssh ubuntu@db1 psql -h localhost -U shop -d shop -tA -c "select current_user"').out).toBe('shop\n');
    expect(t.run('ssh ubuntu@db1 psql postgresql://shop:p@localhost/shop -tA -c "select current_database()"').out).toBe('shop\n');
  });
});

describe('backups', () => {
  it('pg_dump writes plain SQL that psql restores, data included', () => {
    const t = world();
    t.setup('ssh ubuntu@db1 "sudo -u postgres pg_dump shop > /tmp/shop.sql"');
    const dump = t.run('ssh ubuntu@db1 cat /tmp/shop.sql').out;
    expect(dump).toContain('CREATE TABLE public.orders (\n    id integer NOT NULL,\n    customer text NOT NULL,\n    total numeric(10,2)\n);');
    expect(dump).toContain('COPY public.orders (id, customer, total) FROM stdin;\n1\talice\t12.50\n2\tbob\t30.00\n3\tcarol\t7.25\n\\.\n');
    expect(dump).toContain("SELECT pg_catalog.setval('public.orders_id_seq', 3, true);");
    t.setup(onDb('DROP TABLE orders'));
    expect(t.run(onDb('SELECT 1 FROM orders')).err).toContain('relation "orders" does not exist');
    const r = t.run('ssh ubuntu@db1 "sudo -u postgres psql -d shop -q -f /tmp/shop.sql"');
    expect(r.err).toBe('');
    expect(t.run(`ssh ubuntu@db1 "sudo -u postgres psql -d shop -tA -c 'SELECT customer FROM orders ORDER BY id DESC LIMIT 1'"`).out).toBe('carol\n');
    // The sequence continues after the restored ids.
    expect(t.run(`ssh ubuntu@db1 "sudo -u postgres psql -d shop -tA -c \\"INSERT INTO orders (customer) VALUES ('erin'); SELECT max(id) FROM orders\\""`).out).toBe('4\n');
    expect(evaluatePlatform({ type: 'pgQuery', host: 'db1', db: 'shop', sql: 'SELECT count(*) FROM orders', expect: '4' }, t.state)).toBe(true);
  });

  it('pg_dump -Fc and pg_restore, into a new database', () => {
    const t = world();
    t.setup('ssh ubuntu@db1 "sudo -u postgres pg_dump -Fc -f /tmp/shop.dump shop"');
    expect(t.run('ssh ubuntu@db1 head -c 5 /tmp/shop.dump').out).toBe('PGDMP');
    expect(t.run('ssh ubuntu@db1 "sudo -u postgres pg_restore -l /tmp/shop.dump"').out).toMatch(/Format: CUSTOM\n;\n\d+; \d+ \d+ TABLE public orders shop/);
    t.setup('ssh ubuntu@db1 sudo -u postgres createdb shop_restore');
    t.setup('ssh ubuntu@db1 "sudo -u postgres pg_restore -d shop_restore /tmp/shop.dump"');
    expect(t.run(`ssh ubuntu@db1 "sudo -u postgres psql -d shop_restore -tA -c 'SELECT count(*) FROM orders'"`).out).toBe('3\n');
    const again = t.run('ssh ubuntu@db1 "sudo -u postgres pg_restore -d shop_restore /tmp/shop.dump"');
    expect(again.code).toBe(1);
    expect(again.err).toContain('pg_restore: error: could not execute query: ERROR:  relation "orders" already exists');
    t.setup('ssh ubuntu@db1 "sudo -u postgres pg_restore -c -d shop_restore /tmp/shop.dump"');
    expect(t.run('ssh ubuntu@db1 "sudo -u postgres pg_restore /tmp/shop.sql 2>&1 || true"').out).toContain('could not open input file');
    expect(t.run('ssh ubuntu@db1 "sudo -u postgres createdb shop"').err).toBe('createdb: error: database creation failed: ERROR:  database "shop" already exists\n');
  });
});
