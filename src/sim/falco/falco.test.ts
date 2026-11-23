import { describe, expect, it } from 'vitest';
import { makeShell } from '../testing';
import { clusterSpec, createKubeState } from '../kube/cluster';
import { addCluster } from '../kube/contexts';
import { compile, evaluate, loadRules, type FalcoEvent, type RuleSet } from './rules';
import { FALCO_RULES } from './defaults';
import { scriptSteps } from './engine';

function cluster() {
  const t = makeShell();
  addCluster(t.state, createKubeState(t.state.clock, clusterSpec('cluster1', 1, 100)));
  t.setup('kubectl config use-context cluster1', "ssh cluster1-node1 'sudo apt-get update -qq >/dev/null 2>&1; sudo apt-get install -y falco >/dev/null 2>&1'");
  return t;
}
const node = (c: string) => `ssh cluster1-node1 '${c}'`;

const READER = `kubectl apply -f - <<'EOF'
apiVersion: apps/v1
kind: Deployment
metadata: {name: collector, namespace: default}
spec:
  selector: {matchLabels: {app: collector}}
  template:
    metadata: {labels: {app: collector}}
    spec:
      containers:
      - name: collector
        image: busybox:1.37
        command: [sh, -c, "while true; do cat /etc/shadow > /dev/null; sleep 10; done"]
EOF`;

describe('Falco rules engine', () => {
  const set: RuleSet = { lists: {}, macros: {}, rules: [] };
  loadRules(set, 'falco_rules.yaml', FALCO_RULES);
  const ev = (over: Partial<FalcoEvent>): FalcoEvent => ({ time: 0, type: 'execve', proc: { name: 'sh', cmdline: 'sh', args: '', exepath: '/bin/sh', pname: 'runc', tty: 34816, pid: 1 }, user: { name: 'root', uid: 0 }, container: { id: 'abc', name: 'c', image: 'docker.io/library/nginx', tag: '1.27', pod: 'p', ns: 'default' }, ...over });
  const fires = (rule: string, e: FalcoEvent) => evaluate(compile(set.rules.find((r) => r.rule === rule)!.condition, set), e);

  it('compiles the default rules and matches events', () => {
    expect(fires('Terminal shell in container', ev({}))).toBe(true);
    expect(fires('Terminal shell in container', ev({ proc: { ...ev({}).proc, tty: 0 } }))).toBe(false);
    expect(fires('Read sensitive file untrusted', ev({ type: 'openat', fd: { name: '/etc/shadow', write: false } }))).toBe(true);
    expect(fires('Read sensitive file untrusted', ev({ type: 'openat', fd: { name: '/etc/hosts', write: false } }))).toBe(false);
    expect(fires('Launch Package Management Process in Container', ev({ proc: { ...ev({}).proc, name: 'apt-get' } }))).toBe(true);
    expect(fires('Write below etc', ev({ type: 'openat', fd: { name: '/etc/passwd', write: true } }))).toBe(true);
    expect(() => compile('spawned_process and proc.nme = x', set)).toThrow('filter_check called with nonexistent field proc.nme');
    expect(() => compile('spawned_process and not_a_macro', set)).toThrow("undefined macro 'not_a_macro' used in filter.");
  });

  it('local overrides replace, append and override', () => {
    const s: RuleSet = JSON.parse(JSON.stringify(set));
    loadRules(s, 'local', `- rule: Terminal shell in container\n  condition: spawned_process and container and shell_procs\n  output: "%evt.time,%container.id,%user.name"\n  priority: WARNING\n- list: sensitive_file_names\n  items: [/etc/hosts]\n  append: true\n- rule: Write below etc\n  enabled: false\n  override: {enabled: replace}`);
    expect(evaluate(compile(s.rules[0].condition, s), ev({ proc: { ...ev({}).proc, tty: 0 } }))).toBe(true);
    expect(s.rules[0].priority).toBe('WARNING');
    expect(s.lists.sensitive_file_names).toContain('/etc/hosts');
    expect(s.rules.find((r) => r.rule === 'Write below etc')!.enabled).toBe(false);
  });

  it('reads a container script', () => {
    expect(scriptSteps('while true; do cat /etc/shadow > /dev/null; sleep 10; done')).toEqual([{ proc: 'cat', cmdline: 'cat /etc/shadow', args: '/etc/shadow', reads: ['/etc/shadow'], writes: [] }]);
    expect(scriptSteps('apt-get update && echo pwned > /usr/bin/ls').map((x) => [x.proc, x.writes])).toEqual([['apt-get', []], ['sh', ['/usr/bin/ls']]]);
  });
});

describe('Falco on a node', () => {
  it('runs as a service and reports a pod that reads /etc/shadow', () => {
    const t = cluster();
    t.setup(READER, 'sleep 40');
    const log = t.run(node('journalctl -u falco --no-pager')).out;
    expect(t.run(node('systemctl is-active falco')).out).toBe('active\n');
    expect(log).toContain("Opening 'syscall' source with modern BPF probe.");
    expect(log).toMatch(/: Warning Sensitive file opened for reading by non-trusted program \(file=\/etc\/shadow .* process=cat .*command=cat \/etc\/shadow .*container_id=[0-9a-z]{12} container_name=collector\)/);
    const id = /container_id=([0-9a-z]{12})/.exec(log)![1];
    expect(t.run(node(`sudo crictl ps | grep ${id}`)).out).toMatch(/collector-\w+-\w+/);
    const n = (log.match(/Sensitive file opened/g) ?? []).length;
    expect(n).toBeGreaterThanOrEqual(2);
  });

  it('kubectl exec: a terminal shell, package managers, writes below /etc', () => {
    const t = cluster();
    t.setup('kubectl run web --image=nginx:1.27', 'kubectl wait --for=condition=Ready pod/web --timeout=60s');
    t.setup("kubectl exec web -- sh -c 'echo 1.2.3.4 evil >> /etc/hosts'", 'kubectl exec web -- cat /etc/shadow');
    const log = t.run(node('journalctl -u falco --no-pager')).out;
    expect(log).toMatch(/Error File below \/etc opened for writing \(file=\/etc\/hosts/);
    expect(log).toMatch(/Warning Sensitive file opened for reading .*command=cat \/etc\/shadow/);
  });

  it('a local rule with its own output; a broken rule stops the service', () => {
    const t = cluster();
    t.setup(
      node(`printf -- "- rule: Read sensitive file untrusted\\n  condition: open_read and sensitive_files\\n  output: \\"%%evt.time,%%container.id,%%container.name,%%user.name\\"\\n  priority: WARNING\\n" | sudo tee /etc/falco/falco_rules.local.yaml >/dev/null`),
      node('sudo sed -i "/^file_output:/,/filename/ { s/enabled: false/enabled: true/; s#filename: ./events.txt#filename: /var/log/falco.log# }" /etc/falco/falco.yaml'),
      node('sudo systemctl restart falco'),
      READER,
      'sleep 25',
    );
    const f = t.run(node('sudo cat /var/log/falco.log')).out;
    expect(f).toMatch(/^\d\d:\d\d:\d\d\.\d{9}: Warning \d\d:\d\d:\d\d\.\d{9},[0-9a-z]{12},collector,root$/m);
    expect(t.run(node('falco -V /etc/falco/falco_rules.local.yaml')).out).toContain('/etc/falco/falco_rules.local.yaml: Ok');
    t.setup(node(`printf -- "- rule: bad\\n  condition: spawned_process and proc.nme = sh\\n  output: x\\n  priority: WARNING\\n" | sudo tee -a /etc/falco/falco_rules.local.yaml >/dev/null`));
    t.setup(node('sudo systemctl restart falco'));
    expect(t.run(node('systemctl is-active falco')).out).toBe('failed\n');
    expect(t.run(node('journalctl -u falco --no-pager')).out).toContain('LOAD_ERR_COMPILE_CONDITION (Error compiling condition): filter_check called with nonexistent field proc.nme');
  });
});
