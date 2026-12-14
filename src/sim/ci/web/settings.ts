/** Page models for a repository's settings: general, branch protection rules, Actions secrets and variables. */
import type { BranchProtection } from '../../forge/types';
import { defaultBranch, rulesOf, type RepoCtx } from './common';
import { repoHeader } from './code';

type J = Record<string, unknown>;

const SECTIONS = [
  { id: 'general', title: 'General', path: '' },
  { id: 'branches', title: 'Branches', path: '/branches' },
  { id: 'secrets', title: 'Secrets', path: '/secrets/actions' },
  { id: 'variables', title: 'Variables', path: '/variables/actions' },
];

function frame(c: RepoCtx, section: string, title: string): J {
  return { page: 'settings', section, title: `${title} · ${c.slug}`, repo: repoHeader(c, 'settings'), sections: SECTIONS };
}

const ruleJson = (branch: string, r: BranchProtection): J => ({
  branch,
  requirePullRequest: r.requirePullRequest !== false,
  requiredApprovals: r.requiredApprovals ?? 0,
  dismissStaleReviews: !!r.dismissStaleReviews,
  requiredChecks: r.requiredChecks ?? [],
  strict: !!r.strict,
  enforceAdmins: !!r.enforceAdmins,
});

/** Check names the rule form offers: the job names of recent runs ("Status checks found in the last week"). */
function knownChecks(c: RepoCtx): string[] {
  const week = c.now - 7 * 86400_000;
  return [...new Set(c.repo.runs.filter((r) => r.createdAt >= week).flatMap((r) => r.jobs.map((j) => j.name)))].sort();
}

export function settingsPage(c: RepoCtx, section: string, rest: string[]): J | null {
  if (section === 'general') {
    return { ...frame(c, 'general', 'General'), defaultBranch: defaultBranch(c.remote), branches: Object.keys(c.remote.heads).sort(), name: c.name, owner: c.owner };
  }
  if (section === 'branches') {
    return { ...frame(c, 'branches', 'Branches'), defaultBranch: defaultBranch(c.remote), rules: Object.entries(rulesOf(c)).map(([b, r]) => ruleJson(b, r)) };
  }
  if (section === 'rule') {
    const branch = rest[0] === 'new' ? null : rest[0];
    const rule = branch ? rulesOf(c)[branch] : undefined;
    if (branch && !rule) return null;
    return {
      ...frame(c, 'branches', branch ? `Edit ${branch} protection` : 'New branch protection rule'),
      editing: branch,
      rule: ruleJson(branch ?? '', rule ?? { requirePullRequest: true }),
      branches: Object.keys(c.remote.heads).sort(),
      knownChecks: knownChecks(c),
    };
  }
  if (section === 'secrets') {
    return {
      ...frame(c, 'secrets', 'Actions secrets'),
      secrets: Object.entries(c.repo.secrets).sort(([a], [b]) => a.localeCompare(b)).map(([name, v]) => ({ name, updatedAt: v.updatedAt })),
      environments: Object.entries(c.repo.environments).map(([env, e]) => ({ name: env, secrets: Object.entries(e.secrets).map(([name, v]) => ({ name, updatedAt: v.updatedAt })) })),
    };
  }
  if (section === 'variables') {
    return { ...frame(c, 'variables', 'Actions variables'), variables: Object.entries(c.repo.variables).sort(([a], [b]) => a.localeCompare(b)).map(([name, v]) => ({ name, value: v.value, updatedAt: v.updatedAt })) };
  }
  return null;
}
