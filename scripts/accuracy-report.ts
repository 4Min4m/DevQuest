/**
 * `npm run accuracy`: the technical-accuracy report of step 111, written to docs/prelaunch/accuracy-report.md.
 *
 * 1. ShellCheck over every reference solution, capstone stage, exam-simulator task and Learn example (one script per
 *    mission, so variables set by one line reach the next). A report, not a gate: the simulator's shell is a bash
 *    subset and several lines are written for it. Needs `shellcheck` on PATH (`pip install shellcheck-py`).
 * 2. The cheatsheets: which entries are shell commands, which of those the simulator answers with "not simulated",
 *    and which entries start with a word that is neither a simulated command nor obviously a snippet.
 * 3. "Versions this content follows": what the simulated tools print when asked for their version.
 *
 * The doubts a person has to judge are kept by hand in docs/prelaunch/accuracy-review.md.
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import '../src/sim/index';
import { createShell } from '../src/sim/core';
import { capstones, examSims, lessons } from '../src/content/index';
import { cheatsheetEntries } from './lib/cheatsheet';

const ROOT = join(__dirname, '..');
const OUT = join(ROOT, 'docs/prelaunch/accuracy-report.md');

// ---------- 1. ShellCheck ----------

interface Snippet {
  where: string;
  lines: string[];
}

function snippets(): Snippet[] {
  const out: Snippet[] = [];
  for (const l of lessons) {
    for (const m of l.missions) {
      if (m.type === 'quiz' || m.notebook || !m.solution?.length) continue;
      out.push({ where: `${l.id} / ${m.id}`, lines: m.solution });
    }
    const ex = l.learn?.example;
    if (ex) out.push({ where: `${l.id} / learn example`, lines: [...(ex.setup ?? []), ...ex.steps.map((s) => s.cmd)] });
  }
  for (const c of capstones) for (const s of c.stages) out.push({ where: `${c.id} / ${s.id}`, lines: [...(s.setup ?? []), ...s.solution] });
  for (const e of examSims) for (const t of e.tasks) out.push({ where: `${e.id} / ${t.id}`, lines: [...(t.setup ?? []), ...t.solution] });
  return out;
}

/** One-line snippets make these meaningless: no shebang, cd without `|| exit`, variables used by later lines. */
const IGNORED = ['SC2148', 'SC2164', 'SC2034', 'SC1091', 'SC2154'];

interface Finding {
  code: string;
  level: string;
  message: string;
  where: string;
  line: string;
}

function shellcheck(list: Snippet[]): Finding[] | null {
  if (spawnSync('shellcheck', ['--version']).status !== 0) return null;
  const found: Finding[] = [];
  for (const s of list) {
    const text = '#!/bin/bash\n' + s.lines.join('\n') + '\n';
    // Map script lines back to solution lines (a solution line may hold a here-document).
    const owner: number[] = [-1];
    s.lines.forEach((l, i) => l.split('\n').forEach(() => owner.push(i)));
    const r = spawnSync('shellcheck', ['-s', 'bash', '-f', 'json', '-e', IGNORED.join(','), '-'], { input: text, encoding: 'utf8' });
    if (!r.stdout) continue;
    for (const f of JSON.parse(r.stdout) as { code: number; level: string; message: string; line: number }[]) {
      found.push({ code: `SC${f.code}`, level: f.level, message: f.message, where: s.where, line: s.lines[owner[f.line - 1]] ?? '' });
    }
  }
  return found;
}

// ---------- 2. Cheatsheets ----------

function cheatsheets() {
  const notSimulated: string[] = [];
  const unknown: string[] = [];
  let shell = 0;
  let snippetsCount = 0;
  for (const l of lessons) {
    for (const c of l.learn?.cheatsheet ?? []) {
      for (const e of cheatsheetEntries(c.cmd)) {
        if (e.kind === 'snippet') snippetsCount++;
        else if (e.kind === 'unknown') unknown.push(`${l.id}: \`${e.text}\``);
        else {
          shell++;
          const r = createShell().run(e.runnable);
          const t = r.output.map((o) => o.text).join('');
          const m = /^devquest: .*$/m.exec(t);
          if (m) notSimulated.push(`${l.id}: \`${e.text}\` — ${m[0]}`);
        }
      }
    }
  }
  return { shell, snippets: snippetsCount, notSimulated, unknown };
}

// ---------- 3. Versions ----------

const VERSION_COMMANDS: [tool: string, cmd: string][] = [
  ['Workstation (Ubuntu-like, own name)', 'grep ^NAME /etc/os-release'],
  ['kubectl / Kubernetes', 'kubectl version'],
  ['Bash', 'bash --version'],
  ['AWS CLI', 'aws --version'],
  ['jq', 'jq --version'],
  ['Helm', 'helm version --short'],
  ['Docker Engine', 'docker --version'],
  ['Git', 'git --version'],
  ['Terraform', 'terraform version'],
  ['Packer', 'packer version'],
  ['Ansible', 'ansible --version'],
  ['Argo CD CLI', 'argocd version --client'],
  ['Vault', 'vault version'],
  ['Istio (istioctl)', 'istioctl version --remote=false'],
  ['cert-manager (cmctl)', 'cmctl version --client'],
  ['Crossplane CLI', 'crossplane --version'],
  ['Trivy', 'trivy --version'],
  ['Syft', 'syft version'],
  ['Gitleaks', 'gitleaks version'],
  ['GitHub CLI', 'gh --version'],
  ['GitLab CLI', 'glab --version'],
  ['Node.js / npm', 'node --version; npm --version'],
  ['Kustomize', 'kustomize version'],
  ['OpenSSL', 'openssl version'],
  ['Python', 'python3 --version'],
  ['Prometheus (promtool)', 'promtool --version'],
  ['Alertmanager (amtool)', 'amtool --version'],
  ['Loki (logcli)', 'logcli --version'],
  ['PostgreSQL (psql)', 'psql --version'],
  ['Kafka', 'kafka-topics.sh --version'],
  ['MLflow', 'mlflow --version'],
  ['DVC', 'dvc --version'],
];

/** Versions that no command prints in a fresh workstation: read from the simulator's own constants. */
const FROM_CODE: [tool: string, version: string, where: string][] = [
  ['Terraform AWS provider', '5.72.1', 'src/sim/terraform/providers.ts'],
  ['Grafana', '11.3.0', 'src/sim/grafana/types.ts'],
  ['Falco', '0.39.2', 'src/sim/falco/defaults.ts'],
  ['nginx (Ubuntu package)', '1.24.0', 'src/sim/web/nginx.ts'],
  ['Ubuntu (servers reached by ssh)', '24.04.1 LTS', 'src/sim/machines/ssh.ts'],
  ['containerd (nodes)', '1.7.18', 'src/sim/kube/cluster.ts'],
  ['etcd / etcdctl', '3.5.15', 'src/sim/kube/nodes/tools.ts'],
  ['ingress-nginx controller', 'v1.11.3', 'src/sim/kube/cluster.ts'],
  ['Gateway API', 'v1.2.1', 'src/sim/gateway/kinds.ts'],
  ['Envoy proxy (Envoy Gateway)', 'v1.32.1', 'src/sim/gateway/kinds.ts'],
  ['Headlamp', '0.36.0', 'src/sim/headlamp/chart.ts'],
  ['Chaos Mesh', 'v2.7.0', 'src/sim/kube/chaos.ts'],
  ['cosign', 'v2.4.1', 'src/sim/security/cosign.ts'],
  ['RDS PostgreSQL engine versions', '17.2, 16.6, 16.4, 16.3, 15.10', 'src/sim/aws/rds.ts'],
  ['boto3 (Lambda runtime)', '1.34.145', 'src/sim/aws/lambdart.ts'],
];

function versions(): string[] {
  const sh = createShell();
  return VERSION_COMMANDS.map(([tool, cmd]) => {
    const text = sh.run(cmd).output.map((o) => o.text).join('');
    const lines = text.split('\n').filter((l) => l.trim());
    const versioned = lines.filter((l) => /\d+\.\d+/.test(l));
    const first = (versioned.length ? versioned : lines).slice(0, cmd.startsWith('kubectl') ? 3 : cmd.includes(';') ? 2 : 1);
    return `| ${tool} | \`${cmd}\` | ${first.map((l) => l.trim().replace(/\|/g, '\\|')).join('<br>')} |`;
  });
}

// ---------- report ----------

const list = snippets();
const sc = shellcheck(list);
const cs = cheatsheets();
const md: string[] = [
  '# Technical accuracy report (generated)',
  '',
  'Written by `npm run accuracy` (`scripts/accuracy-report.ts`); do not edit by hand. The judged doubts are in',
  '[accuracy-review.md](accuracy-review.md).',
  '',
  '## ShellCheck',
  '',
];
if (!sc) md.push('ShellCheck is not installed, so this section was skipped (`pip install shellcheck-py`).', '');
else {
  const byCode = new Map<string, Finding[]>();
  for (const f of sc) byCode.set(f.code, [...(byCode.get(f.code) ?? []), f]);
  const levels = ['error', 'warning', 'info', 'style'];
  md.push(
    `${list.length} scripts (${list.reduce((n, s) => n + s.lines.length, 0)} lines): every reference solution, capstone stage, exam-simulator task and Learn example, one script each. Ignored as meaningless for snippets: ${IGNORED.join(', ')}.`,
    '',
    '| Level | Findings |',
    '|---|---|',
    ...levels.map((l) => `| ${l} | ${sc.filter((f) => f.level === l).length} |`),
    '',
  );
  for (const level of levels) {
    const codes = [...byCode].filter(([, fs]) => fs[0].level === level).sort((a, b) => b[1].length - a[1].length);
    if (!codes.length) continue;
    md.push(`### ${level}`, '');
    for (const [code, fs] of codes) {
      md.push(`**${code}** (${fs.length}×): ${fs[0].message}`, '');
      const shown = level === 'error' || level === 'warning' ? fs : fs.slice(0, 3);
      for (const f of shown) md.push(`- ${f.where}: \`${f.line.split('\n')[0].slice(0, 140).replace(/`/g, "'")}\``);
      if (shown.length < fs.length) md.push(`- … and ${fs.length - shown.length} more`);
      md.push('');
    }
  }
}
md.push(
  '## Cheatsheets',
  '',
  `${cs.shell} entries are shell commands, ${cs.snippets} are snippets (YAML, HCL, PromQL, LogQL, Dockerfile lines, UI paths). Each shell command ran on a fresh workstation with every pack loaded.`,
  '',
  `### Answered with a \`devquest:\` note (${cs.notSimulated.length})`,
  '',
  ...cs.notSimulated.map((s) => `- ${s}`),
  '',
  `### Starting with a word the simulator does not know (${cs.unknown.length})`,
  '',
  'Either a real command that is not simulated or a fragment (a flag, a subcommand) that leans on the entry above it.',
  '',
  ...cs.unknown.map((s) => `- ${s}`),
  '',
  '## Versions this content follows',
  '',
  'What the simulated tools print, on a fresh workstation:',
  '',
  '| Tool | Command | Prints |',
  '|---|---|---|',
  ...versions(),
  '',
  'Versions no command prints there, read from the simulator code:',
  '',
  '| Tool | Version | Source |',
  '|---|---|---|',
  ...FROM_CODE.map(([t, v, w]) => `| ${t} | ${v} | \`${w}\` |`),
  '',
);
writeFileSync(OUT, md.join('\n'));
console.log(`accuracy: ${list.length} scripts, ${sc ? sc.length + ' ShellCheck findings' : 'ShellCheck skipped'}, ${cs.notSimulated.length} cheatsheet notes, ${cs.unknown.length} unknown cheatsheet words → ${OUT}`);
