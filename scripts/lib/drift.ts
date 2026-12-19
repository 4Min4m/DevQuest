import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_TAGLINE } from '../../src/config/site';

/**
 * The drift check (step 152, `npm run drift`, workflow `drift.yml`): the facts that live outside the code and can
 * fall out of step with it without any test noticing. The GitHub "About" box, the labels the issue forms use, the
 * commit each live host serves, the release tags and the status snapshot's hand-written rows. This module holds the
 * expected values and the pure comparisons; `scripts/drift.ts` fetches the live values.
 */

/** The repository's About box: what `docs/ops/repository-settings.md` §2 asks for (a test keeps the two equal). */
export const REPO_DESCRIPTION = `${APP_TAGLINE} Free, no account, runs in your browser.`;
export const REPO_TOPICS = [
  'devops', 'learning', 'education', 'linux', 'docker', 'kubernetes', 'terraform', 'aws', 'sre', 'platform-engineering',
  'gitops', 'ci-cd', 'observability', 'simulator', 'terminal', 'gamification', 'typescript', 'react', 'browser',
  'hands-on-labs',
];

/** What `/version.json` holds: written by every build (`vite.config.ts`), read by the drift check. */
export interface BuildInfo {
  version: string;
  commit: string;
}
export function versionJson(version: string, commit: string): string {
  return `${JSON.stringify({ version, commit: commit.trim() } satisfies BuildInfo, null, 2)}\n`;
}

/** One finding: `ok` false is drift. */
export interface Finding {
  area: string;
  ok: boolean;
  text: string;
}

export function aboutFindings(live: { description: string | null; homepage: string | null; topics: string[] }, siteUrl: string): Finding[] {
  const out: Finding[] = [];
  out.push(live.description === REPO_DESCRIPTION
    ? { area: 'About', ok: true, text: 'Description matches the tagline.' }
    : { area: 'About', ok: false, text: `Description is "${live.description ?? ''}", expected "${REPO_DESCRIPTION}".` });
  const home = (live.homepage ?? '').replace(/\/+$/, '');
  out.push(home === siteUrl
    ? { area: 'About', ok: true, text: `Website is ${siteUrl}.` }
    : { area: 'About', ok: false, text: `Website is "${live.homepage ?? ''}", expected ${siteUrl}.` });
  const missing = REPO_TOPICS.filter((t) => !live.topics.includes(t));
  const extra = live.topics.filter((t) => !REPO_TOPICS.includes(t));
  out.push(!missing.length && !extra.length
    ? { area: 'About', ok: true, text: `All ${REPO_TOPICS.length} topics are set.` }
    : { area: 'About', ok: false, text: [missing.length ? `missing topics: ${missing.join(', ')}` : '', extra.length ? `unexpected topics: ${extra.join(', ')}` : ''].filter(Boolean).join('; ').replace(/^./, (c) => c.toUpperCase()) + '.' });
  return out;
}

/** The labels the issue forms put on new issues (`labels: [..]` in `.github/ISSUE_TEMPLATE/*.yml`). */
export function issueFormLabels(dir = '.github/ISSUE_TEMPLATE'): string[] {
  const labels = new Set<string>();
  for (const f of readdirSync(dir).filter((n) => /\.ya?ml$/.test(n))) {
    const m = /^labels:\s*\[([^\]]*)\]/m.exec(readFileSync(join(dir, f), 'utf8'));
    for (const l of m?.[1].split(',') ?? []) if (l.trim()) labels.add(l.trim().replace(/^['"]|['"]$/g, ''));
  }
  return [...labels].sort();
}

export function labelFindings(wanted: string[], live: string[]): Finding[] {
  const missing = wanted.filter((l) => !live.includes(l));
  return [missing.length
    ? { area: 'Labels', ok: false, text: `The issue forms use labels that don't exist: ${missing.join(', ')}.` }
    : { area: 'Labels', ok: true, text: `The issue forms' labels exist (${wanted.join(', ')}).` }];
}

/**
 * The paths a build doesn't depend on, from `netlify.toml`'s `ignore` command (`:(exclude)x` and
 * `:(glob,exclude)x`), so a host that skipped a documentation-only commit is not called out of date.
 */
export function buildIgnores(netlifyToml: string): string[] {
  const line = /^\s*ignore\s*=\s*"(.*)"\s*$/m.exec(netlifyToml)?.[1] ?? '';
  return [...line.matchAll(/':\((?:glob,)?exclude\)([^']+)'/g)].map((m) => m[1]);
}

function globToRegExp(glob: string): RegExp {
  const src = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\//g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '(?:.*/)?');
  return new RegExp(`^${src}$`);
}

/** Whether a changed file can change what the hosts build. */
export function affectsBuild(file: string, ignores: string[]): boolean {
  return !ignores.some((p) => (p.includes('*') ? globToRegExp(p).test(file) : file === p || file.startsWith(`${p}/`)));
}

/**
 * A host's freshness: `served` is the commit in its `/version.json` (null when it has none), `compare` GitHub's
 * comparison of that commit with `main` (null when GitHub doesn't know the commit).
 */
export function hostFinding(name: string, url: string, served: string | null, compare: { status: string; files: string[] } | null, ignores: string[]): Finding {
  const area = 'Live site';
  if (!served) return { area, ok: false, text: `${name} (${url}) serves no /version.json: it was built before step 152, or the address is wrong.` };
  const short = served.slice(0, 7);
  if (!compare) return { area, ok: false, text: `${name} (${url}) serves commit ${short}, which is not on GitHub.` };
  if (compare.status === 'identical') return { area, ok: true, text: `${name} serves the newest \`main\` (${short}).` };
  if (compare.status !== 'ahead') return { area, ok: false, text: `${name} serves commit ${short}, which is not on \`main\` (${compare.status}).` };
  const pending = compare.files.filter((f) => affectsBuild(f, ignores));
  return pending.length
    ? { area, ok: false, text: `${name} serves ${short}; \`main\` has since changed ${pending.length} file(s) the build uses (${pending.slice(0, 5).join(', ')}${pending.length > 5 ? ', …' : ''}). Check the host's deploys.` }
    : { area, ok: true, text: `${name} serves ${short}; \`main\` has only changed files the build doesn't use since.` };
}

function semver(v: string): number[] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v.trim());
  return m ? m.slice(1).map(Number) : null;
}

/** `package.json`'s version may not be older than the newest `v*` release tag. */
export function versionFinding(pkg: string, tags: string[]): Finding {
  const releases = tags.map((t) => ({ t, v: semver(t) })).filter((x): x is { t: string; v: number[] } => !!x.v && x.t.startsWith('v'));
  if (!releases.length) return { area: 'Version', ok: true, text: `No \`v*\` release tag yet; \`package.json\` says ${pkg}.` };
  const cmp = (a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const newest = releases.sort((a, b) => cmp(b.v, a.v))[0];
  const own = semver(pkg);
  return own && cmp(own, newest.v) >= 0
    ? { area: 'Version', ok: true, text: `\`package.json\` ${pkg} is not older than the newest release tag ${newest.t}.` }
    : { area: 'Version', ok: false, text: `\`package.json\` says ${pkg}, older than the release tag ${newest.t}: raise it.` };
}

/** The status snapshot's rows that the drift check can verify: the app version, the tags and the hosts. */
export function statusFindings(status: string, facts: { version: string; tags: string[]; hosts: string[] }): Finding[] {
  const row = (name: string) => new RegExp(`^\\|\\s*${name}\\s*\\|(.*)\\|\\s*$`, 'm').exec(status)?.[1] ?? '';
  const out: Finding[] = [];
  const version = row('App version');
  out.push(version.includes(`\`${facts.version}\``)
    ? { area: 'STATUS.md', ok: true, text: `"App version" says ${facts.version}.` }
    : { area: 'STATUS.md', ok: false, text: `"App version" doesn't say \`${facts.version}\` (package.json).` });
  const tagRow = row('Tags');
  const unnamed = facts.tags.filter((t) => !tagRow.includes(`\`${t}\``));
  out.push(unnamed.length
    ? { area: 'STATUS.md', ok: false, text: `"Tags" doesn't name: ${unnamed.join(', ')}.` }
    : { area: 'STATUS.md', ok: true, text: `"Tags" names every tag on GitHub (${facts.tags.length}).` });
  const hostRows = `${row('Primary host')} ${row('Mirror')}`;
  const absent = facts.hosts.filter((h) => !hostRows.includes(h));
  out.push(absent.length
    ? { area: 'STATUS.md', ok: false, text: `The host rows don't name: ${absent.join(', ')}.` }
    : { area: 'STATUS.md', ok: true, text: `The host rows name ${facts.hosts.join(' and ')}.` });
  return out;
}

/** The issue body: what drifted first, then what still matches. */
export function report(findings: Finding[], when: string): string {
  const bad = findings.filter((f) => !f.ok);
  const good = findings.filter((f) => f.ok);
  const lines = [
    bad.length ? `The drift check found ${bad.length} thing(s) out of step (${when}).` : `Everything matches (${when}).`,
    '',
    ...(bad.length ? ['**Out of step:**', '', ...bad.map((f) => `- [ ] **${f.area}:** ${f.text}`), ''] : []),
    '**Matches:**',
    '',
    ...good.map((f) => `- ${f.area}: ${f.text}`),
    '',
    'Not checked (no API reads it): the social preview image, *Settings → General → Social preview* = `.github/social-preview.png`.',
    'How to fix each one: `docs/ops/monitoring.md`, "Drift check".',
  ];
  return lines.join('\n');
}
