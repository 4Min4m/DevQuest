import { describe, expect, it } from 'vitest';
import '../index';
import { createShell } from '../index';
import { buildInitialState } from '../../game/initialState';
import type { InitialStateSpec } from '../../game/types';

/** workstation 10.0.1.10 — router (10.0.1.1 | 10.0.3.1) — db 10.0.3.30 */
const LAB: InitialStateSpec = {
  routing: { links: [{ name: 'eth0', addresses: ['10.0.1.10/24'] }, { name: 'eth1' , up: false }] },
  machines: [
    { hostname: 'router', ip: '10.0.1.1', user: 'student', links: [{ name: 'eth0', addresses: ['10.0.1.1/24'] }, { name: 'eth1', addresses: ['10.0.3.1/24'] }], forwarding: false },
    { hostname: 'db', ip: '10.0.3.30', user: 'student', links: [{ name: 'eth0', addresses: ['10.0.3.30/24'] }], routes: [{ to: 'default', via: '10.0.3.1', dev: 'eth0' }] },
    { hostname: 'web', ip: '10.0.2.20', user: 'student', links: [{ name: 'eth0', addresses: ['10.0.2.20/24'] }] },
  ],
};

function lab() {
  const sh = createShell(buildInitialState(LAB));
  return (line: string) => {
    const r = sh.run(line);
    return { out: r.output.filter((o) => o.stream === 'stdout').map((o) => o.text).join(''), err: r.output.filter((o) => o.stream === 'stderr').map((o) => o.text).join(''), code: r.exitCode };
  };
}

describe('routed networks', () => {
  it('ip shows links, addresses and the routing table', () => {
    const run = lab();
    expect(run('ip -br addr').out).toBe('lo               UNKNOWN        127.0.0.1/8 \neth0             UP             10.0.1.10/24 \neth1             DOWN           \n');
    expect(run('ip route').out).toBe('10.0.1.0/24 dev eth0 proto kernel scope link src 10.0.1.10\n');
    expect(run('ip addr show eth1').out).toContain('3: eth1: <BROADCAST,MULTICAST> mtu 1500 qdisc noop state DOWN');
    expect(run('ip route get 10.0.3.30').err).toBe('RTNETLINK answers: Network is unreachable\n');
    expect(run('ip route add 10.0.3.0/24 via 10.0.1.1').err).toBe('RTNETLINK answers: Operation not permitted\n');
  });

  it('no route, then a route but no forwarding, then forwarding: ping and ssh follow', () => {
    const run = lab();
    expect(run('ping -c 1 10.0.3.30')).toMatchObject({ code: 2, err: 'ping: connect: Network is unreachable\n' });
    expect(run('ssh db true').err).toContain('ssh: connect to host db port 22: Connection timed out');
    expect(run('sudo ip route add 10.0.3.0/24 via 10.0.1.1').code).toBe(0);
    expect(run('ip route get 10.0.3.30').out).toBe('10.0.3.30 via 10.0.1.1 dev eth0 src 10.0.1.10 uid 1000 \n    cache \n');
    expect(run('ping -c 1 10.0.3.30').out).toContain('1 packets transmitted, 0 received, 100% packet loss');
    expect(run('ping -c 1 router').out).toContain('1 received');
    expect(run("ssh router 'sudo sysctl -w net.ipv4.ip_forward=1'").out).toBe('net.ipv4.ip_forward = 1\n');
    expect(run('ping -c 1 10.0.3.30').out).toContain('1 received');
    expect(run('ssh db hostname').out).toBe('db\n');
  });

  it('errors like iproute2', () => {
    const run = lab();
    expect(run('sudo ip route add 10.0.3.0/24 via 10.0.9.1').err).toBe('Error: Nexthop has invalid gateway.\n');
    expect(run('sudo ip route add 10.0.3.5/24 via 10.0.1.1').err).toBe('Error: Invalid prefix for given prefix length.\n');
    expect(run('sudo ip route add 10.0.3.0/24 via 10.0.1.1').code).toBe(0);
    expect(run('sudo ip route add 10.0.3.0/24 via 10.0.1.1').err).toBe('RTNETLINK answers: File exists\n');
    expect(run('sudo ip route del 10.0.4.0/24').err).toBe('RTNETLINK answers: No such process\n');
    expect(run('sudo ip addr add 10.0.2.10/24 dev eth9').err).toBe('Cannot find device "eth9"\n');
    expect(run('sudo ip link set eth9 up').err).toBe('Cannot find device "eth9"\n');
  });

  it('an interface: address and link up reach a new subnet; link down drops its routes', () => {
    const run = lab();
    expect(run('ssh web true').code).toBe(255);
    run('sudo ip addr add 10.0.2.10/24 dev eth1');
    expect(run('ssh web true').code).toBe(255);
    run('sudo ip link set dev eth1 up');
    expect(run('ip route').out).toBe('10.0.1.0/24 dev eth0 proto kernel scope link src 10.0.1.10\n10.0.2.0/24 dev eth1 proto kernel scope link src 10.0.2.10\n');
    expect(run('ssh web hostname').out).toBe('web\n');
    run('sudo ip route add 10.0.3.0/24 via 10.0.1.1');
    run('sudo ip link set eth0 down');
    expect(run('ip route').out).toBe('10.0.2.0/24 dev eth1 proto kernel scope link src 10.0.2.10\n');
  });

  it('netplan apply makes the files the running configuration', () => {
    const run = lab();
    expect(run('sudo cat /etc/netplan/50-cloud-init.yaml').out).toContain('10.0.1.10/24');
    run(`printf 'network:\\n  version: 2\\n  ethernets:\\n    eth0:\\n      routes:\\n        - to: 10.0.3.0/24\\n          via: 10.0.1.1\\n' | sudo tee /etc/netplan/60-lab.yaml > /dev/null`);
    const apply = run('sudo netplan apply');
    expect(apply.code).toBe(0);
    expect(apply.err).toContain('Permissions for /etc/netplan/60-lab.yaml are too open');
    expect(run('ip route').out).toContain('10.0.3.0/24 via 10.0.1.1 dev eth0 proto static');
    expect(run('ip -br addr show eth0').out).toBe('eth0             UP             10.0.1.10/24 \n');
    expect(run('netplan apply').err).toContain('Permission denied');
    run(`printf 'network:\\n  ethernets:\\n    eth0: [oops\\n' | sudo tee /etc/netplan/70-bad.yaml > /dev/null`);
    expect(run('sudo netplan apply').err).toMatch(/\/etc\/netplan\/70-bad\.yaml:\d+:\d+: Invalid YAML/);
  });

  it('the simple network model is unchanged', () => {
    const sh = createShell(buildInitialState({ machines: [{ hostname: 'web1', ip: '10.0.2.11' }] }));
    expect(sh.run('ssh ubuntu@web1 hostname').output.map((o) => o.text).join('')).toContain('web1');
    expect(sh.run('ping -c 1 web1').output.map((o) => o.text).join('')).toContain('1 received');
  });
});
