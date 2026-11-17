import { describe, expect, it } from 'vitest';
import { buildInitialState } from '../../game/initialState';
import { makeShell } from '../testing';

function world() {
  const t = makeShell(buildInitialState({ machines: [{ hostname: 'web1', ip: '10.0.2.11', packages: ['nginx'] }] }));
  t.setup('ssh ubuntu@web1 true 2>/dev/null; true');
  return t;
}
const on = (t: ReturnType<typeof makeShell>, cmd: string) => t.run(`ssh ubuntu@web1 ${cmd}`);

describe('iptables', () => {
  it('needs root and starts empty with ACCEPT policies', () => {
    const t = world();
    expect(on(t, 'iptables -L')).toMatchObject({ code: 4, err: 'iptables v1.8.10 (nf_tables): Could not fetch rule set generation id: Permission denied (you must be root)\n' });
    expect(on(t, 'sudo iptables -S').out).toBe('-P INPUT ACCEPT\n-P FORWARD ACCEPT\n-P OUTPUT ACCEPT\n');
    expect(on(t, 'sudo iptables -L INPUT -n').out).toBe('Chain INPUT (policy ACCEPT)\ntarget     prot opt source               destination         \n');
  });

  it('decides what reaches the machine: DROP times out, REJECT is refused, order matters', () => {
    const t = world();
    expect(t.run('curl -s -o /dev/null -w "%{http_code}" web1').out).toBe('200');
    t.setup('ssh ubuntu@web1 sudo iptables -A INPUT -p tcp --dport 80 -j DROP');
    expect(t.run('curl -s web1').code).toBe(28);
    t.setup('ssh ubuntu@web1 sudo iptables -R INPUT 1 -p tcp --dport 80 -j REJECT');
    expect(t.run('curl -s web1').code).toBe(7);
    // An ACCEPT inserted before the REJECT wins.
    t.setup('ssh ubuntu@web1 sudo iptables -I INPUT -p tcp --dport 80 -s 10.0.1.0/24 -j ACCEPT');
    expect(t.run('curl -s -o /dev/null -w "%{http_code}" web1').out).toBe('200');
    expect(on(t, 'sudo iptables -L INPUT --line-numbers').out).toBe(
      'Chain INPUT (policy ACCEPT)\nnum  target     prot opt source               destination         \n' +
        '1    ACCEPT     tcp  --  10.0.1.0/24          anywhere             tcp dpt:http\n' +
        '2    REJECT     tcp  --  anywhere             anywhere             tcp dpt:http reject-with icmp-port-unreachable\n',
    );
  });

  it('locks out everything not allowed by a DROP policy, including ssh', () => {
    const t = world();
    t.setup('ssh ubuntu@web1 "sudo iptables -A INPUT -i lo -j ACCEPT; sudo iptables -A INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT; sudo iptables -A INPUT -p tcp --dport 80 -j ACCEPT"');
    t.setup('ssh ubuntu@web1 sudo iptables -P INPUT DROP');
    expect(t.run('curl -s -o /dev/null -w "%{http_code}" web1').out).toBe('200');
    // Port 22 was not allowed: the next ssh connection times out.
    expect(on(t, 'true').code).toBe(255);
  });

  it('deletes by number or by specification, saves and restores', () => {
    const t = world();
    t.setup('ssh ubuntu@web1 "sudo iptables -A INPUT -p tcp --dport 22 -j ACCEPT; sudo iptables -A INPUT -p tcp --dport 80 -m comment --comment \'web traffic\' -j ACCEPT; sudo iptables -P INPUT DROP"');
    const saved = on(t, 'sudo iptables-save').out;
    expect(saved).toContain('*filter\n:INPUT DROP [0:0]\n:FORWARD ACCEPT [0:0]\n:OUTPUT ACCEPT [0:0]\n-A INPUT -p tcp -m tcp --dport 22 -j ACCEPT\n-A INPUT -p tcp -m tcp --dport 80 -m comment --comment "web traffic" -j ACCEPT\nCOMMIT\n');
    // Back to ACCEPT before deleting the ssh rule, or the next ssh would be locked out.
    t.setup('ssh ubuntu@web1 sudo iptables -P INPUT ACCEPT');
    expect(on(t, 'sudo iptables -D INPUT -p tcp --dport 80 -m comment --comment x -j ACCEPT').code).toBe(0);
    expect(on(t, 'sudo iptables -D INPUT 1').code).toBe(0);
    expect(on(t, 'sudo iptables -D INPUT 1').err).toBe('iptables v1.8.10 (nf_tables): Index of deletion too big.\n');
    expect(on(t, 'sudo iptables -C INPUT -p tcp --dport 22 -j ACCEPT').code).toBe(1);
    t.setup('ssh ubuntu@web1 sudo iptables -F');
    expect(on(t, 'sudo iptables -S INPUT').out).toBe('-P INPUT ACCEPT\n');
  });

  it('restores a saved rule set and reports bad input like iptables', () => {
    const t = makeShell();
    t.vfs().writeFile('/home/student/rules.v4', '*filter\n:INPUT DROP [0:0]\n:FORWARD DROP [0:0]\n:OUTPUT ACCEPT [0:0]\n-A INPUT -p tcp -m tcp --dport 22 -j ACCEPT\nCOMMIT\n');
    expect(t.run('sudo iptables-restore rules.v4').code).toBe(0);
    expect(t.run('sudo iptables -S').out).toBe('-P INPUT DROP\n-P FORWARD DROP\n-P OUTPUT ACCEPT\n-A INPUT -p tcp -m tcp --dport 22 -j ACCEPT\n');
    t.vfs().writeFile('/home/student/bad.v4', '*filter\n-A INPUT --dport 22 -j ACCEPT\nCOMMIT\n');
    expect(t.run('sudo iptables-restore bad.v4')).toMatchObject({ err: 'iptables-restore: line 2 failed\n', code: 1 });
    expect(t.run('sudo iptables -A INPUT -p tcp --dport 22 -j YES').err).toBe("iptables v1.8.10 (nf_tables): Couldn't load target `YES':No such file or directory\n");
    expect(t.run('sudo iptables -A input -j ACCEPT').err).toContain("chain `input' does not exist");
    expect(t.run('sudo iptables -t nat -L').err).toContain('only the filter table is simulated');
    expect(t.run('sudo iptables').err).toContain('no command specified');
  });
});
