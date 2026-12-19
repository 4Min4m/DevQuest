import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  aboutFindings, affectsBuild, buildIgnores, hostFinding, issueFormLabels, labelFindings, REPO_DESCRIPTION, REPO_TOPICS, report,
  statusFindings, versionFinding, versionJson,
} from './drift';

const SITE = 'https://example.pages.dev';
const ignores = buildIgnores(readFileSync('netlify.toml', 'utf8'));
const sha = 'a'.repeat(40);

describe('drift check (step 152)', () => {
  it('the About box it expects is the one docs/ops/repository-settings.md asks for', () => {
    const doc = readFileSync('docs/ops/repository-settings.md', 'utf8').replace(/\s+/g, ' ');
    const topics = /\*\*Topics\*\*[^:]*:(.*?)\. - \[/.exec(doc)?.[1] ?? '';
    expect([...topics.matchAll(/`([^`]+)`/g)].map((m) => m[1])).toEqual(REPO_TOPICS);
    expect(doc).toContain(`"${REPO_DESCRIPTION}"`);
  });

  it('a matching About box passes; a typo in a topic or another website is drift', () => {
    expect(aboutFindings({ description: REPO_DESCRIPTION, homepage: `${SITE}/`, topics: [...REPO_TOPICS] }, SITE).every((f) => f.ok)).toBe(true);
    const bad = aboutFindings({ description: 'old', homepage: 'https://old.example', topics: REPO_TOPICS.map((t) => t.replace('platform', 'paltform')) }, SITE);
    expect(bad.map((f) => f.ok)).toEqual([false, false, false]);
    expect(bad[2].text).toBe('Missing topics: platform-engineering; unexpected topics: paltform-engineering.');
  });

  it('reads the labels the issue forms use, and names the missing ones', () => {
    expect(issueFormLabels()).toEqual(['bug', 'content', 'lesson-request']);
    expect(labelFindings(['bug', 'content'], ['bug'])[0]).toMatchObject({ ok: false, text: expect.stringContaining('content') });
  });

  it("takes the paths a build doesn't use from netlify.toml", () => {
    expect(ignores).toEqual(expect.arrayContaining(['docs', 'README.md', '.github', '**/*.test.ts']));
    expect(affectsBuild('docs/STATUS.md', ignores)).toBe(false);
    expect(affectsBuild('src/sim/core.test.ts', ignores)).toBe(false);
    expect(affectsBuild('README.md', ignores)).toBe(false);
    expect(affectsBuild('src/sim/core.ts', ignores)).toBe(true);
    expect(affectsBuild('docsy.ts', ignores)).toBe(true);
  });

  it('a host is fresh when it serves main, or main changed only files the build ignores', () => {
    expect(hostFinding('P', SITE, sha, { status: 'identical', files: [] }, ignores).ok).toBe(true);
    expect(hostFinding('P', SITE, sha, { status: 'ahead', files: ['docs/x.md', 'e2e/a.e2e.ts'] }, ignores).ok).toBe(true);
    const stale = hostFinding('P', SITE, sha, { status: 'ahead', files: ['docs/x.md', 'src/a.ts'] }, ignores);
    expect(stale).toMatchObject({ ok: false, text: expect.stringContaining('1 file(s) the build uses (src/a.ts)') });
    expect(hostFinding('P', SITE, null, null, ignores).ok).toBe(false);
    expect(hostFinding('P', SITE, sha, null, ignores).ok).toBe(false);
    expect(hostFinding('P', SITE, sha, { status: 'diverged', files: [] }, ignores).ok).toBe(false);
  });

  it('package.json may not be older than the newest v* release tag', () => {
    expect(versionFinding('0.1.0', ['last-mit-release']).ok).toBe(true);
    expect(versionFinding('1.0.0', ['v1.0.0', 'v0.9.0']).ok).toBe(true);
    expect(versionFinding('0.1.0', ['v0.9.0', 'v1.0.0'])).toMatchObject({ ok: false, text: expect.stringContaining('v1.0.0') });
  });

  it("checks STATUS.md's version, tags and host rows", () => {
    const status = readFileSync('docs/STATUS.md', 'utf8');
    const version = (JSON.parse(readFileSync('package.json', 'utf8')) as { version: string }).version;
    const ok = statusFindings(status, { version, tags: ['last-mit-release'], hosts: ['opsipelago.pages.dev', 'opsipelago.netlify.app'] });
    expect(ok.filter((f) => !f.ok)).toEqual([]);
    const bad = statusFindings(status, { version: '9.9.9', tags: ['v9.9.9'], hosts: ['elsewhere.example'] });
    expect(bad.map((f) => f.ok)).toEqual([false, false, false]);
  });

  it('writes /version.json and a report that lists drift as tasks', () => {
    expect(JSON.parse(versionJson('0.1.0', `${sha}\n`))).toEqual({ version: '0.1.0', commit: sha });
    const text = report([{ area: 'About', ok: false, text: 'x.' }, { area: 'Labels', ok: true, text: 'y.' }], 'now');
    expect(text).toContain('- [ ] **About:** x.');
    expect(text).toContain('- Labels: y.');
    expect(report([], 'now')).toMatch(/^Everything matches/);
  });
});
