import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../game/packs/all';
import { extractYaml, parseArgs, takenIds } from '../../scripts/lib/draft';
import { verifyDraft } from './verify';

const FIREWALLS = readFileSync('src/content/devops/43-firewalls.yaml', 'utf8');

describe('lesson drafts', () => {
  it('accepts a published lesson and reports taken ids', () => {
    expect(verifyDraft(FIREWALLS, 'devops').problems).toEqual([]);
    expect(verifyDraft(FIREWALLS, 'devops', new Set(['fw-basic'])).problems).toEqual(["mission id 'fw-basic' is already used by another lesson"]);
  });

  it('explains what is wrong with a broken draft', () => {
    expect(verifyDraft('id: x\ntitle: [', 'devops').problems[0]).toMatch(/Flow sequence|Unexpected|YAML|end of/i);
    const broken = FIREWALLS.replace('      - sudo iptables -A INPUT -p tcp --dport 80 -j ACCEPT\n      - sudo iptables -P INPUT DROP', '      - sudo iptables -P INPUT DROP')
      .replace('      - sudo iptables -A INPUT -p tcp --dport 5432 -j REJECT', '      - sudo iptables -A INPUT -p tcp --dport 5432 -j REJECT\n      - ls /nope');
    const problems = verifyDraft(broken, 'devops').problems;
    expect(problems.some((p) => /mission fw-basic: the reference solution does not solve it; failing checks: .*port 80/i.test(p) || /fw-basic.*does not solve/.test(p))).toBe(true);
    expect(problems).toContain("mission fw-db-subnet: solution line `ls /nope` exits with 2: ls: cannot access '/nope': No such file or directory");
    const solved = FIREWALLS.replace("        - type: portState\n          host: web1\n          port: 5432\n          state: timeout\n          message: \"PostgreSQL on 5432 should be dropped (policy DROP).\"\n", '').replace('          port: 80\n          state: ok\n        - type', '          port: 80\n          state: ok\n        - type');
    expect(verifyDraft(solved.replace(/(id: fw-basic[\s\S]*?checks:\n)        - type: portState\n          host: web1\n          port: 80\n          state: ok\n/, '$1        - type: portState\n          host: web1\n          port: 22\n          state: ok\n'), 'devops').problems).toContain('mission fw-basic: already solved before the learner types anything (the checks pass on the starting state)');
  });

  it('parses arguments, fenced answers and existing ids', () => {
    expect(parseArgs(['a.md', '--roadmap', 'devops', '--id=x', 'b.md'])).toEqual({ notes: ['a.md', 'b.md'], flags: { roadmap: 'devops', id: 'x' } });
    expect(extractYaml('Here it is:\n```yaml\nid: x\n```\nDone.')).toBe('id: x\n');
    expect(extractYaml('id: y')).toBe('id: y\n');
    expect([...takenIds([FIREWALLS])]).toEqual(['firewalls', 'fw-basic', 'fw-db-subnet', 'fw-persist', 'fw-check', 'boss-firewall']);
  });
});
