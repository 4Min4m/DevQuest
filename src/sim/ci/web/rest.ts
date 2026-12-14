/**
 * A small part of GitHub's REST API at https://api.github.com: pull requests, reviews, comments, merging,
 * branch protection, Actions re-runs and dispatches, secrets and variables. The web UI's buttons call it,
 * and so can curl (with any `Authorization: token ...`). Every write goes through the same code as `gh`.
 */
import { iso, nextId, runState } from '../../forge';
import type { BranchProtection, CiRun, PullRequest } from '../../forge/types';
import type { HttpResult, Request } from '../../net';
import type { SimState } from '../../state';
import { dispatchGithub, rerunGithub } from '../github';
import { addReview, closePull, findPull, mergeability, mergePull, openPull, pullsOf, reopenPull, reviewDecision, settleAutoMerges, type MergeMethod } from '../pulls';
import { defaultBranch, GH_USER, repoCtx, ruleFor, rulesOf, type RepoCtx } from './common';

const DOCS = 'https://docs.github.com/rest';
type J = Record<string, unknown>;

const json = (status: number, data?: unknown): HttpResult => ({
  kind: 'response',
  res: { status, body: data === undefined ? '' : JSON.stringify(data, null, 2) + '\n', headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-GitHub-Api-Version': '2022-11-28' } },
});
const fail = (status: number, message: string, extra: J = {}) => json(status, { message, ...extra, documentation_url: DOCS, status: String(status) });
const invalid = (resource: string, message: string) => fail(422, 'Validation Failed', { errors: [{ resource, code: 'custom', message }] });

function bodyOf(req: Request): J | null {
  if (!req.body) return {};
  try {
    const b = JSON.parse(req.body);
    return b && typeof b === 'object' && !Array.isArray(b) ? b : null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ representations

export function pullJson(c: RepoCtx, pr: PullRequest): J {
  const m = mergeability(c.repo, c.remote, pr, c.now);
  return {
    url: `https://api.github.com/repos/${c.slug}/pulls/${pr.number}`,
    html_url: `https://github.com/${c.slug}/pull/${pr.number}`,
    number: pr.number,
    state: pr.state === 'open' ? 'open' : 'closed',
    title: pr.title,
    body: pr.body,
    user: { login: pr.author },
    draft: !!pr.draft,
    head: { ref: pr.head, sha: pr.headSha, label: `${c.owner}:${pr.head}` },
    base: { ref: pr.base, sha: c.remote.heads[pr.base] ?? pr.baseSha ?? null, label: `${c.owner}:${pr.base}` },
    labels: pr.labels.map((name) => ({ name })),
    requested_reviewers: pr.requestedReviewers.map((login) => ({ login })),
    created_at: iso(pr.createdAt),
    updated_at: iso(pr.updatedAt),
    closed_at: pr.closedAt ? iso(pr.closedAt) : null,
    merged_at: pr.mergedAt ? iso(pr.mergedAt) : null,
    merged: pr.state === 'merged',
    merged_by: pr.mergedBy ? { login: pr.mergedBy } : null,
    merge_commit_sha: pr.mergeCommit ?? null,
    mergeable: pr.state === 'open' ? m.status !== 'DIRTY' : null,
    mergeable_state: m.status === 'MERGED' || m.status === 'CLOSED' ? 'unknown' : m.status.toLowerCase(),
    review_decision: reviewDecision(c.repo, pr) || null,
  };
}

export function protectionJson(c: RepoCtx, branch: string, rule: BranchProtection): J {
  const base = `https://api.github.com/repos/${c.slug}/branches/${branch}/protection`;
  return {
    url: base,
    required_status_checks: rule.requiredChecks?.length || rule.strict ? { url: `${base}/required_status_checks`, strict: !!rule.strict, contexts: rule.requiredChecks ?? [], checks: (rule.requiredChecks ?? []).map((context) => ({ context, app_id: null })) } : undefined,
    required_pull_request_reviews: rule.requirePullRequest !== false ? { url: `${base}/required_pull_request_reviews`, dismiss_stale_reviews: !!rule.dismissStaleReviews, require_code_owner_reviews: false, required_approving_review_count: rule.requiredApprovals ?? 0 } : undefined,
    enforce_admins: { url: `${base}/enforce_admins`, enabled: !!rule.enforceAdmins },
    allow_force_pushes: { enabled: false },
    allow_deletions: { enabled: false },
  };
}

function runJson(c: RepoCtx, run: CiRun): J {
  const s = runState(run, c.now);
  return {
    id: run.id,
    name: run.workflow,
    display_title: run.title,
    run_number: run.number,
    run_attempt: run.attempt,
    event: run.event,
    status: s.status,
    conclusion: s.status === 'completed' ? s.conclusion ?? null : null,
    head_branch: run.branch,
    head_sha: run.sha,
    path: run.file,
    html_url: `https://github.com/${c.slug}/actions/runs/${run.id}`,
    created_at: iso(run.createdAt),
    pull_requests: run.pr ? [{ number: run.pr.number, head: { ref: run.pr.head }, base: { ref: run.pr.base } }] : [],
  };
}

// ------------------------------------------------------------------ handlers

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function secretOrVariable(c: RepoCtx, req: Request, kind: 'secrets' | 'variables', name: string | undefined, b: J): HttpResult {
  const store = kind === 'secrets' ? c.repo.secrets : c.repo.variables;
  const label = kind === 'secrets' ? 'Secret' : 'Variable';
  if (req.method === 'GET' && !name) {
    const list = Object.entries(store).sort(([a], [z]) => a.localeCompare(z)).map(([n, v]) => ({ name: n, ...(kind === 'variables' ? { value: v.value } : {}), created_at: iso(v.updatedAt), updated_at: iso(v.updatedAt) }));
    return json(200, { total_count: list.length, [kind]: list });
  }
  if (req.method === 'POST' && kind === 'variables' && !name) {
    const n = String(b.name ?? '');
    if (!NAME.test(n) || /^GITHUB_/i.test(n)) return invalid('ActionsVariable', `${label} names can only contain alphanumeric characters ([a-z], [A-Z], [0-9]) or underscores (_), must not start with a number or GITHUB_.`);
    if (store[n]) return fail(409, 'Already exists - Variable already exists');
    store[n] = { value: String(b.value ?? ''), updatedAt: c.now };
    return json(201, {});
  }
  if (!name) return fail(404, 'Not Found');
  if (req.method === 'GET') return store[name] ? json(200, { name, ...(kind === 'variables' ? { value: store[name].value } : {}), updated_at: iso(store[name].updatedAt) }) : fail(404, 'Not Found');
  if (req.method === 'DELETE') {
    if (!store[name]) return fail(404, 'Not Found');
    delete store[name];
    return json(204);
  }
  if (kind === 'secrets' && req.method === 'PUT') {
    if (!NAME.test(name) || /^GITHUB_/i.test(name)) return invalid('Secret', 'Secret names can only contain alphanumeric characters ([a-z], [A-Z], [0-9]) or underscores (_), must not start with a number or GITHUB_.');
    // The real API wants the value sealed with the repository's public key; the simulated one takes `value`.
    const value = typeof b.value === 'string' ? b.value : typeof b.encrypted_value === 'string' ? b.encrypted_value : null;
    if (value === null) return fail(422, 'Invalid request.\n\n"encrypted_value" wasn\'t supplied.');
    const existed = !!store[name];
    store[name] = { value, updatedAt: c.now };
    return json(existed ? 204 : 201, existed ? undefined : {});
  }
  if (kind === 'variables' && req.method === 'PATCH') {
    if (!store[name]) return fail(404, 'Not Found');
    store[name] = { ...store[name], value: String(b.value ?? store[name].value), updatedAt: c.now };
    return json(204);
  }
  return fail(404, 'Not Found');
}

function protection(c: RepoCtx, req: Request, branch: string, b: J): HttpResult {
  if (!c.remote.heads[branch] && req.method !== 'DELETE') return fail(404, 'Branch not found');
  if (req.method === 'GET') {
    const rule = ruleFor(c, branch);
    return rule ? json(200, protectionJson(c, branch, rule)) : fail(404, 'Branch not protected');
  }
  if (req.method === 'DELETE') {
    if (!rulesOf(c)[branch]) return fail(404, 'Branch not protected');
    if (c.repo.protection) delete c.repo.protection[branch];
    c.remote.protectedBranches = (c.remote.protectedBranches ?? []).filter((x) => x !== branch);
    return json(204);
  }
  if (req.method !== 'PUT') return fail(404, 'Not Found');
  for (const k of ['required_status_checks', 'enforce_admins', 'required_pull_request_reviews', 'restrictions']) {
    if (!(k in b)) return fail(422, `Invalid request.\n\n"${k}" wasn't supplied.`);
  }
  const checks = b.required_status_checks as { strict?: boolean; contexts?: unknown[] } | null;
  const reviews = b.required_pull_request_reviews as { required_approving_review_count?: number; dismiss_stale_reviews?: boolean } | null;
  const count = Number(reviews?.required_approving_review_count ?? 0);
  if (reviews && (!Number.isInteger(count) || count < 0 || count > 6)) return fail(422, 'Invalid request.\n\nrequired_approving_review_count must be between 0 and 6.');
  const rule: BranchProtection = {
    requirePullRequest: !!reviews,
    ...(count ? { requiredApprovals: count } : {}),
    ...(reviews?.dismiss_stale_reviews ? { dismissStaleReviews: true } : {}),
    ...(checks?.contexts?.length ? { requiredChecks: checks.contexts.map(String).filter(Boolean) } : {}),
    ...(checks?.strict ? { strict: true } : {}),
    ...(b.enforce_admins ? { enforceAdmins: true } : {}),
  };
  (c.repo.protection ??= {})[branch] = rule;
  c.remote.protectedBranches = (c.remote.protectedBranches ?? []).filter((x) => x !== branch);
  return json(200, protectionJson(c, branch, rule));
}

function pulls(c: RepoCtx, req: Request, rest: string[], b: J, query: URLSearchParams): HttpResult {
  const [num, sub] = rest;
  if (!num) {
    if (req.method === 'GET') {
      const state = query.get('state') ?? 'open';
      const list = pullsOf(c.repo)
        .filter((p) => state === 'all' || (state === 'open' ? p.state === 'open' : p.state !== 'open'))
        .sort((a, z) => z.number - a.number);
      return json(200, list.map((p) => pullJson(c, p)));
    }
    if (req.method !== 'POST') return fail(404, 'Not Found');
    const title = typeof b.title === 'string' ? b.title : '';
    const head = String(b.head ?? '').replace(new RegExp(`^${c.owner}:`, 'i'), '');
    const base = String(b.base ?? '');
    if (!head) return invalid('PullRequest', 'head is missing');
    if (!base) return invalid('PullRequest', 'base is missing');
    if (!title.trim()) return invalid('PullRequest', 'title is missing');
    const r = openPull(c.state, c.url, c.remote, { title, body: String(b.body ?? ''), head, base, author: GH_USER, draft: !!b.draft });
    if (typeof r === 'string') {
      const msg = r.startsWith('a pull request for branch') ? `A pull request already exists for ${c.owner}:${head}.` : /No commits between/.test(r) ? `No commits between ${base} and ${head}` : /Base ref/.test(r) ? 'base' + ' is invalid' : r;
      return invalid('PullRequest', msg);
    }
    return json(201, pullJson(c, r));
  }
  const pr = findPull(c.repo, Number(num));
  if (!pr) return fail(404, 'Not Found');
  if (!sub) {
    if (req.method === 'GET') return json(200, pullJson(c, pr));
    if (req.method !== 'PATCH') return fail(404, 'Not Found');
    if (typeof b.title === 'string') {
      if (!b.title.trim()) return invalid('PullRequest', 'title is missing');
      pr.title = b.title;
    }
    if (typeof b.body === 'string') pr.body = b.body;
    if (typeof b.base === 'string') {
      if (!c.remote.heads[b.base]) return invalid('PullRequest', `Proposed base branch '${b.base}' was not found`);
      pr.base = b.base;
    }
    // GitHub marks drafts ready through GraphQL; the simulated REST API also takes `draft` here.
    if (b.draft === false) delete pr.draft;
    if (b.draft === true && pr.state === 'open') pr.draft = true;
    if (b.state === 'closed' && pr.state === 'open') closePull(c.state, pr);
    if (b.state === 'open' && pr.state === 'closed') {
      if (!c.remote.heads[pr.head]) return invalid('PullRequest', 'state cannot be changed. The head branch was deleted.');
      reopenPull(c.state, c.url, c.remote, pr);
    }
    if (b.state === 'open' && pr.state === 'merged') return invalid('PullRequest', 'state cannot be changed. The pull request has been merged.');
    pr.updatedAt = c.now;
    settleAutoMerges(c.state);
    return json(200, pullJson(c, pr));
  }
  if (sub === 'merge') {
    if (req.method === 'GET') return json(pr.state === 'merged' ? 204 : 404);
    if (req.method !== 'PUT') return fail(404, 'Not Found');
    const method = String(b.merge_method ?? 'merge') as MergeMethod;
    if (!['merge', 'squash', 'rebase'].includes(method)) return invalid('PullRequest', `merge_method must be one of merge, squash, rebase`);
    if (pr.state === 'merged') return fail(405, 'Pull Request is not mergeable');
    if (pr.state === 'closed') return fail(422, 'Pull Request is not mergeable');
    if (typeof b.sha === 'string' && b.sha !== pr.headSha) return fail(409, 'Head branch was modified. Review and try the merge again.');
    if (pr.draft) return fail(405, 'Pull Request is still a draft');
    const m = mergeability(c.repo, c.remote, pr, c.now, !!b.admin);
    if (m.status === 'DIRTY') return fail(405, 'Pull Request is not mergeable');
    if (!m.allowed) return fail(405, m.reasons.map((r) => r.replace(/ is in progress\.$/, ' is expected.').replace(/ has failed\.$/, ' is failing.')).join('\n'));
    const r = mergePull(c.state, c.url, c.remote, pr, { method, by: GH_USER, subject: typeof b.commit_title === 'string' && b.commit_title ? b.commit_title : undefined, body: typeof b.commit_message === 'string' ? b.commit_message : undefined });
    if ('error' in r) return fail(405, 'Pull Request is not mergeable');
    return json(200, { sha: r.sha, merged: true, message: 'Pull Request successfully merged' });
  }
  if (sub === 'reviews') {
    if (req.method === 'GET') return json(200, pr.reviews.map((r) => ({ id: r.id, user: { login: r.user }, state: r.state, body: r.body, commit_id: r.sha, submitted_at: iso(r.at) })));
    if (req.method !== 'POST') return fail(404, 'Not Found');
    const event = String(b.event ?? '');
    const body = String(b.body ?? '');
    if (!['APPROVE', 'REQUEST_CHANGES', 'COMMENT'].includes(event)) return fail(422, 'Unprocessable Entity', { errors: ['Review event must be one of APPROVE, REQUEST_CHANGES or COMMENT'] });
    if (event !== 'APPROVE' && !body.trim()) return fail(422, 'Unprocessable Entity', { errors: [`Review Please fill out the body for a ${event === 'COMMENT' ? 'comment' : 'request for changes'}.`] });
    if (pr.author === GH_USER && event === 'APPROVE') return fail(422, 'Unprocessable Entity', { errors: ['Review Can not approve your own pull request'] });
    if (pr.author === GH_USER && event === 'REQUEST_CHANGES') return fail(422, 'Unprocessable Entity', { errors: ['Review Can not request changes on your own pull request'] });
    if (pr.state !== 'open' && event !== 'COMMENT') return fail(422, 'Unprocessable Entity', { errors: ['Review Pull request is closed'] });
    addReview(c.state, pr, GH_USER, event === 'APPROVE' ? 'APPROVED' : event === 'REQUEST_CHANGES' ? 'CHANGES_REQUESTED' : 'COMMENTED', body);
    settleAutoMerges(c.state);
    const r = pr.reviews[pr.reviews.length - 1];
    return json(200, { id: r.id, user: { login: r.user }, state: r.state, body: r.body, commit_id: r.sha, submitted_at: iso(r.at) });
  }
  if (sub === 'requested_reviewers' && req.method === 'POST') {
    const add = Array.isArray(b.reviewers) ? b.reviewers.map(String) : [];
    if (add.includes(pr.author)) return invalid('PullRequest', 'Review cannot be requested from pull request author.');
    pr.requestedReviewers = [...new Set([...pr.requestedReviewers, ...add])];
    return json(201, pullJson(c, pr));
  }
  return fail(404, 'Not Found');
}

function actions(c: RepoCtx, req: Request, rest: string[], b: J): HttpResult {
  const [what, id, action] = rest;
  if (what === 'secrets' || what === 'variables') return secretOrVariable(c, req, what, id, b);
  if (what === 'runs' && !id && req.method === 'GET') {
    const runs = [...c.repo.runs].sort((a, z) => z.createdAt - a.createdAt || z.id - a.id);
    return json(200, { total_count: runs.length, workflow_runs: runs.map((r) => runJson(c, r)) });
  }
  if (what === 'runs' && id) {
    const run = c.repo.runs.find((r) => String(r.id) === id);
    if (!run) return fail(404, 'Not Found');
    if (!action && req.method === 'GET') return json(200, runJson(c, run));
    if (req.method === 'POST' && (action === 'rerun' || action === 'rerun-failed-jobs')) {
      const s = runState(run, c.now);
      if (s.status !== 'completed') return fail(403, 'This workflow run is not completed.');
      if (run.error) return fail(403, 'This workflow run cannot be re-run: its workflow file is invalid.');
      if (action === 'rerun-failed-jobs' && s.conclusion === 'success') return fail(403, 'This workflow run has no failed jobs to re-run.');
      rerunGithub(c.state, c.url, c.remote, run, action === 'rerun-failed-jobs');
      return json(201, {});
    }
  }
  if (what === 'workflows' && id && action === 'dispatches' && req.method === 'POST') {
    const ref = String(b.ref ?? '');
    const inputs = Object.fromEntries(Object.entries((b.inputs as J) ?? {}).map(([k, v]) => [k, String(v)]));
    const file = id.startsWith('.github/') ? id : `.github/workflows/${id}`;
    const r = dispatchGithub(c.state, c.url, c.remote, file, ref, inputs);
    if (typeof r === 'string') {
      const m = /HTTP (\d+): (.*)$/.exec(r);
      return fail(Number(m?.[1] ?? 422), m?.[2] ?? r);
    }
    return json(204);
  }
  return fail(404, 'Not Found');
}

/** One request to api.github.com. */
export function githubApi(state: SimState, req: Request): HttpResult {
  const url = new URL(req.key.replace(/^http:/, 'https:'));
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (!parts.length) return json(200, { current_user_url: 'https://api.github.com/user', repository_url: 'https://api.github.com/repos/{owner}/{repo}' });
  const auth = req.headers?.authorization ?? '';
  if (!/^(token|bearer)\s+\S+/i.test(auth)) return fail(401, 'Requires authentication');
  if (parts[0] === 'user' && parts.length === 1) return json(200, { login: GH_USER, type: 'User' });
  if (parts[0] !== 'repos' || parts.length < 3) return fail(404, 'Not Found');
  const c = repoCtx(state, parts[1], parts[2]);
  if (!c) return fail(404, 'Not Found');
  const b = bodyOf(req);
  if (b === null) return fail(400, 'Problems parsing JSON');
  settleAutoMerges(state);
  const [section, ...rest] = parts.slice(3);
  if (!section && req.method === 'GET') return json(200, { full_name: c.slug, name: c.name, owner: { login: c.owner }, private: true, default_branch: defaultBranch(c.remote), html_url: `https://github.com/${c.slug}` });
  if (section === 'pulls') return pulls(c, req, rest, b, url.searchParams);
  if (section === 'issues' && rest[1] === 'comments') {
    const pr = findPull(c.repo, Number(rest[0]));
    if (!pr) return fail(404, 'Not Found');
    if (req.method === 'GET') return json(200, pr.comments.map((x) => ({ id: x.id, user: { login: x.user }, body: x.body, created_at: iso(x.at) })));
    if (req.method !== 'POST') return fail(404, 'Not Found');
    const body = String(b.body ?? '');
    if (!body.trim()) return invalid('IssueComment', 'body is missing');
    const id = nextId(state, 2_400_000_000);
    pr.comments.push({ id, user: GH_USER, body, at: state.clock });
    pr.updatedAt = state.clock;
    return json(201, { id, html_url: `https://github.com/${c.slug}/pull/${pr.number}#issuecomment-${id}`, body, user: { login: GH_USER } });
  }
  if (section === 'branches' && rest[1] === 'protection') return protection(c, req, rest[0], b);
  if (section === 'git' && rest[0] === 'refs' && rest[1] === 'heads' && req.method === 'DELETE') {
    const branch = rest.slice(2).join('/');
    if (!c.remote.heads[branch]) return fail(422, 'Reference does not exist');
    if (ruleFor(c, branch)) return fail(422, 'Cannot delete this protected branch');
    if (branch === defaultBranch(c.remote)) return fail(422, 'Cannot delete the default branch');
    delete c.remote.heads[branch];
    return json(204);
  }
  if (section === 'actions') return actions(c, req, rest, b);
  return fail(404, 'Not Found');
}
