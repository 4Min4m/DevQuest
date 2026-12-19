/**
 * The drift check (step 152): compares what lives outside the code with the code (scripts/lib/drift.ts).
 *   npm run drift                     print the report; exit 1 when something is out of step
 *   npm run drift -- --wait 900       let the live hosts catch up with `main` for up to 900 s first (after a push)
 *   npm run drift -- --out file.md    also write the report to a file (the workflow's issue body)
 * Reads GitHub's REST API (GITHUB_TOKEN or GH_TOKEN if set, anonymous otherwise), the primary address (.env) and
 * the mirror (MIRROR_URL, the repository variable in the workflow).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { REPO_URL, SITE_URL } from '../src/config/site';
import {
  aboutFindings, buildIgnores, hostFinding, issueFormLabels, labelFindings, report, statusFindings, versionFinding, type Finding,
} from './lib/drift';

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const waitSeconds = Number(opt('--wait') ?? 0);
const out = opt('--out');
const repo = process.env.GITHUB_REPOSITORY || new URL(REPO_URL).pathname.slice(1);
const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;

async function gh<T>(path: string): Promise<T | null> {
  const res = await fetch(`https://api.github.com/repos/${repo}${path}`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'opsipelago-drift-check', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  if (res.status === 404 || res.status === 422) return null;
  if (!res.ok) throw new Error(`GitHub ${path}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

async function served(url: string): Promise<string | null> {
  try {
    const res = await fetch(`${url}/version.json`, { headers: { 'Cache-Control': 'no-cache' } });
    if (!res.ok) return null;
    const body = (await res.json()) as { commit?: unknown };
    return typeof body.commit === 'string' && /^[0-9a-f]{40}$/i.test(body.commit) ? body.commit.toLowerCase() : null;
  } catch {
    return null;
  }
}

async function hostFindings(hosts: { name: string; url: string }[], ignores: string[]): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const h of hosts) {
    const sha = await served(h.url);
    const cmp = sha ? await gh<{ status: string; files?: { filename: string }[] }>(`/compare/${sha}...main`) : null;
    findings.push(hostFinding(h.name, h.url, sha, cmp && { status: cmp.status, files: (cmp.files ?? []).map((f) => f.filename) }, ignores));
  }
  return findings;
}

const mirror = (process.env.MIRROR_URL ?? '').trim().replace(/\/+$/, '');
const hosts = [{ name: 'The primary', url: SITE_URL }, ...(mirror ? [{ name: 'The mirror', url: mirror }] : [])];
const ignores = buildIgnores(readFileSync('netlify.toml', 'utf8'));

// After a push the hosts need a few minutes to build: wait for them before calling them out of date.
let live = await hostFindings(hosts, ignores);
for (const until = Date.now() + waitSeconds * 1000; live.some((f) => !f.ok) && Date.now() < until;) {
  await new Promise((r) => setTimeout(r, 60_000));
  live = await hostFindings(hosts, ignores);
}

const about = await gh<{ description: string | null; homepage: string | null; topics?: string[] }>('');
if (!about) throw new Error(`GitHub doesn't know the repository ${repo}`);
const labels = ((await gh<{ name: string }[]>('/labels?per_page=100')) ?? []).map((l) => l.name);
const tags = ((await gh<{ name: string }[]>('/tags?per_page=100')) ?? []).map((t) => t.name);
const version = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;

const findings = [
  ...aboutFindings({ description: about.description, homepage: about.homepage, topics: about.topics ?? [] }, SITE_URL),
  ...labelFindings(issueFormLabels(), labels),
  ...live,
  versionFinding(version, tags),
  ...statusFindings(readFileSync('docs/STATUS.md', 'utf8'), { version, tags, hosts: hosts.map((h) => new URL(h.url).host) }),
];
const text = report(findings, new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC');
console.log(text);
if (out) writeFileSync(out, `${text}\n`);
process.exitCode = findings.every((f) => f.ok) ? 0 : 1;
