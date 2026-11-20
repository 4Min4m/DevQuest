import { describe, expect, it } from 'vitest';
import { buildInitialState } from '../../game/initialState';
import { makeShell } from '../testing';
import { Vfs } from '../vfs/vfs';
import { parseNamedConf, parseZone } from './zone';

const ZONE = `$TTL 3600
@       IN  SOA ns1.shop.internal. admin.shop.internal. (
            2026111701 ; serial
            3600       ; refresh
            900        ; retry
            604800     ; expire
            300 )      ; negative cache TTL
        IN  NS  ns1
ns1     IN  A   10.0.2.53
www     IN  A   10.0.2.10
api     300 IN A 10.0.2.20
shop.internal.  IN  MX  10 mail
mail    IN  A   10.0.2.25
cdn     IN  CNAME www
`;

const LOCAL = 'zone "shop.internal" {\n    type master;\n    file "/etc/bind/db.shop.internal";\n};\n';

function world() {
  const t = makeShell(buildInitialState({ machines: [{ hostname: 'ns1', ip: '10.0.2.53', packages: ['bind9'] }] }));
  t.setup('ssh ubuntu@ns1 true 2>/dev/null; true');
  return t;
}

/** Write files on ns1 as root. */
function put(t: ReturnType<typeof makeShell>, files: Record<string, string>) {
  const m = t.state.machines!.ns1;
  const vfs = new Vfs(m.fs, { name: 'root', groups: ['root'] }, () => m.clock);
  for (const [p, c] of Object.entries(files)) vfs.writeFile(p, c);
}

describe('zone files', () => {
  it('parses $TTL, SOA in parentheses, relative and absolute names, MX and CNAME', () => {
    const r = parseZone(ZONE, 'shop.internal', 'db');
    expect(r.errors).toEqual([]);
    expect(r.zone?.serial).toBe(2026111701);
    const rec = (name: string, type: string) => r.zone?.records.filter((x) => x.name === name && x.type === type).map((x) => [x.value, x.ttl]);
    expect(rec('www.shop.internal', 'A')).toEqual([['10.0.2.10', 3600]]);
    expect(rec('api.shop.internal', 'A')).toEqual([['10.0.2.20', 300]]);
    expect(rec('shop.internal', 'MX')).toEqual([['10 mail.shop.internal', 3600]]);
    expect(rec('cdn.shop.internal', 'CNAME')).toEqual([['www.shop.internal', 3600]]);
    expect(rec('shop.internal', 'NS')).toEqual([['ns1.shop.internal', 3600]]);
  });

  it('reports what named-checkzone reports', () => {
    const errs = (text: string) => parseZone(text, 'shop.internal', 'db').errors;
    expect(errs(ZONE.replace('www     IN  A   10.0.2.10', 'www     IN  AA  10.0.2.10'))).toEqual(["db:10: unknown RR type 'AA'"]);
    expect(errs(ZONE.replace('10.0.2.10', '10.0.2.300'))).toEqual(['db:10: bad dotted quad']);
    expect(errs(ZONE.replace('ns1     IN  A   10.0.2.53\n', ''))).toEqual(["zone shop.internal/IN: NS 'ns1.shop.internal' has no address records (A or AAAA)"]);
    expect(errs(ZONE.replace('        IN  NS  ns1\n', ''))).toEqual(['zone shop.internal/IN: has no NS records']);
    expect(errs('$TTL 1h\nwww IN A 10.0.0.1\n')).toEqual(['zone shop.internal/IN: has 0 SOA records']);
    expect(errs(ZONE + 'cdn IN A 10.0.2.11\n')).toEqual(['zone shop.internal/IN: cdn.shop.internal: CNAME and other data']);
  });

  it('parses named.conf zone statements and reports syntax errors', () => {
    const t = world();
    put(t, { '/etc/bind/named.conf.local': LOCAL });
    const vfs = new Vfs(t.state.machines!.ns1.fs, { name: 'root', groups: ['root'] });
    expect(parseNamedConf(vfs).zones).toEqual([{ name: 'shop.internal', type: 'master', file: '/etc/bind/db.shop.internal', at: '/etc/bind/named.conf.local:1' }]);
    put(t, { '/etc/bind/named.conf.local': LOCAL.replace('type master;', 'type master') });
    expect(parseNamedConf(vfs).errors).toEqual(["/etc/bind/named.conf.local:3: missing ';' before 'file'"]);
    put(t, { '/etc/bind/named.conf.local': LOCAL.replace('};\n', '}\n') });
    expect(parseNamedConf(vfs).errors).toEqual(["/etc/bind/named.conf.local:4: missing ';' before end of zone statement"]);
  });
});

describe('named', () => {
  it('serves its zones to dig @server, authoritatively, and refuses other names', () => {
    const t = world();
    put(t, { '/etc/bind/named.conf.local': LOCAL, '/etc/bind/db.shop.internal': ZONE });
    expect(t.run('ssh ubuntu@ns1 sudo named-checkconf -z').out).toBe('zone shop.internal/IN: loaded serial 2026111701\n');
    expect(t.run('ssh ubuntu@ns1 named-checkzone shop.internal /etc/bind/db.shop.internal').out).toBe('zone shop.internal/IN: loaded serial 2026111701\nOK\n');
    // Not loaded yet: named started before the zone existed.
    expect(t.run('dig +short @ns1 www.shop.internal').out).toBe('');
    expect(t.run('ssh ubuntu@ns1 sudo rndc reload').out).toBe('server reload successful\n');
    expect(t.run('dig +short @ns1 www.shop.internal').out).toBe('10.0.2.10\n');
    expect(t.run('dig +short @10.0.2.53 cdn.shop.internal').out).toBe('www.shop.internal.\n10.0.2.10\n');
    expect(t.run('dig +short @ns1 shop.internal MX').out).toBe('10 mail.shop.internal.\n');
    const full = t.run('dig @ns1 www.shop.internal').out;
    expect(full).toContain('status: NOERROR');
    expect(full).toContain('flags: qr aa rd;');
    expect(t.run('dig @ns1 nope.shop.internal').out).toContain('status: NXDOMAIN');
    expect(t.run('dig @ns1 example.com').out).toContain('status: REFUSED');
    expect(t.run('nslookup api.shop.internal ns1').out).toBe('Server:\t\tns1\nAddress:\tns1#53\n\nName:\tapi.shop.internal\nAddress: 10.0.2.20\n\n');
    expect(t.run('nslookup example.com ns1').out).toContain("** server can't find example.com: REFUSED");
  });

  it('keeps the old data when a reload fails, and refuses to start with a broken zone', () => {
    const t = world();
    put(t, { '/etc/bind/named.conf.local': LOCAL, '/etc/bind/db.shop.internal': ZONE });
    t.setup('ssh ubuntu@ns1 sudo systemctl reload named');
    put(t, { '/etc/bind/db.shop.internal': ZONE.replace('www     IN  A   10.0.2.10', 'www     IN  A   10.0.2.999') });
    expect(t.run('ssh ubuntu@ns1 sudo rndc reload')).toMatchObject({ code: 1, err: "rndc: 'reload' failed: failure\n" });
    expect(t.run('dig +short @ns1 www.shop.internal').out).toBe('10.0.2.10\n');
    expect(t.run('ssh ubuntu@ns1 sudo journalctl -u named --no-pager | grep -c "bad dotted quad"').out).toBe('1\n');
    t.run('ssh ubuntu@ns1 sudo systemctl restart named');
    expect(t.run('ssh ubuntu@ns1 systemctl is-active named').out).toBe('failed\n');
    expect(t.run('dig @ns1 www.shop.internal').out).toContain('communications error to ns1#53: connection refused');
  });

  it('is unreachable through a firewall, and needs root for rndc', () => {
    const t = world();
    put(t, { '/etc/bind/named.conf.local': LOCAL, '/etc/bind/db.shop.internal': ZONE });
    // DNS queries are UDP: dropping tcp/53 does not stop them, dropping udp/53 does.
    t.setup('ssh ubuntu@ns1 sudo rndc reload', 'ssh ubuntu@ns1 sudo iptables -A INPUT -p tcp --dport 53 -j DROP');
    expect(t.run('dig +short @ns1 www.shop.internal').out).toBe('10.0.2.10\n');
    t.setup('ssh ubuntu@ns1 sudo iptables -A INPUT -p udp --dport 53 -j DROP');
    expect(t.run('dig +short @ns1 www.shop.internal')).toMatchObject({ code: 9, out: expect.stringContaining('timed out') });
    expect(t.run('ssh ubuntu@ns1 rndc reload').err).toContain('rndc: open: /etc/bind/rndc.key: permission denied');
    expect(t.run('named-checkzone x y').code).toBe(127);
  });
});
