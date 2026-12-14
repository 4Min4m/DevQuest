/**
 * The simulated GitHub on the web: https://github.com serves page models for the browser (an HTML shell
 * for curl), https://api.github.com a small REST API (`rest.ts`) that the pages' buttons call. Only the
 * hosted GitHub repositories of the starting state exist; the learner is signed in as `student`.
 * The UI is drawn in a neutral style ("Forge"); the addresses and behaviour are GitHub's.
 */
import { PAGE_TYPE, registerWebApp, wantsPage } from '../../browser';
import { registerHttpProvider, type HttpResult, type Request } from '../../net';
import type { SimState } from '../../state';
import { findPull, settleAutoMerges } from '../pulls';
import { actionsPage, jobPage, runPage } from './actions';
import { blobPage, branchesPage, commitPage, commitsPage, dashboardPage, splitRef, treePage } from './code';
import { API_HOST, defaultBranch, GH_USER, githubRepos, repoCtx, WEB_HOST, WEB_TOKEN, type RepoCtx } from './common';
import { comparePage, pullPage, pullsPage, type PullTab } from './prs';
import { githubApi } from './rest';
import { settingsPage } from './settings';

type J = Record<string, unknown>;

const SHELL = '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>GitHub</title><meta name="viewport" content="width=device-width"></head>\n<body><div id="app"></div><noscript>You need JavaScript to use this site.</noscript></body></html>\n';
const html = (status = 200): HttpResult => ({ kind: 'response', res: { status, body: SHELL, headers: { 'Content-Type': 'text/html; charset=utf-8' } } });
const redirect = (to: string, status = 302): HttpResult => ({ kind: 'response', res: { status, body: `<html><body>You are being <a href="${to}">redirected</a>.</body></html>`, headers: { Location: to, 'Content-Type': 'text/html; charset=utf-8' } } });

function page(data: J, status = 200): HttpResult {
  const body = { app: 'forge', user: GH_USER, api: `https://${API_HOST}`, token: WEB_TOKEN, ...data };
  return { kind: 'response', res: { status, body: JSON.stringify(body), headers: { 'Content-Type': PAGE_TYPE } } };
}

const notFound = (what = '') => page({ page: 'not-found', title: 'Page not found · GitHub', what }, 404);

function repoRoute(c: RepoCtx, parts: string[], q: URLSearchParams): HttpResult {
  const [section, ...rest] = parts;
  const enc = (s: string) => s.split('/').map(encodeURIComponent).join('/');
  if (!section) {
    const def = defaultBranch(c.remote);
    const sha = c.remote.heads[def];
    if (!sha) return page({ page: 'empty', title: c.slug, repo: { owner: c.owner, name: c.name, slug: c.slug, tab: 'code' }, cloneUrl: c.url });
    return page(treePage(c, def, sha, '')!);
  }
  switch (section) {
    case 'tree':
    case 'blob': {
      const hit = splitRef(c, rest);
      if (!hit) return notFound();
      if (section === 'tree') {
        const p = treePage(c, hit.ref, hit.sha, hit.path);
        if (p) return page(p);
        return blobPage(c, hit.ref, hit.sha, hit.path) ? redirect(`/${c.slug}/blob/${enc(hit.ref)}/${enc(hit.path)}`) : notFound();
      }
      const p = blobPage(c, hit.ref, hit.sha, hit.path);
      return p ? page(p) : notFound();
    }
    case 'commits': {
      const hit = rest.length ? splitRef(c, rest) : { ref: defaultBranch(c.remote), sha: c.remote.heads[defaultBranch(c.remote)], path: '' };
      return hit?.sha ? page(commitsPage(c, hit.ref, hit.sha, hit.path)) : notFound();
    }
    case 'commit': {
      const sha = rest[0] && Object.keys(c.remote.objects.commits).find((s) => s.startsWith(rest[0]) && rest[0].length >= 7);
      return sha ? page(commitPage(c, sha)) : notFound();
    }
    case 'branches':
      return page(branchesPage(c));
    case 'pulls':
      return page(pullsPage(c, q));
    case 'pull': {
      if (rest[0] === 'new') {
        const branch = rest.slice(1).join('/');
        return redirect(`/${c.slug}/compare/${enc(defaultBranch(c.remote))}...${enc(branch)}?expand=1`);
      }
      const pr = findPull(c.repo, Number(rest[0]));
      if (!pr) return notFound();
      const tab = (rest[1] ?? 'conversation') as PullTab;
      if (!['conversation', 'commits', 'checks', 'files'].includes(tab)) return notFound();
      return page(pullPage(c, pr, tab));
    }
    case 'compare': {
      const spec = rest.join('/');
      if (!spec) return page(comparePage(c, null, null));
      const m = /^(.+?)\.\.\.(.+)$/.exec(spec);
      return page(m ? comparePage(c, m[1], m[2]) : comparePage(c, null, spec));
    }
    case 'actions': {
      if (!rest.length) return page(actionsPage(c, q));
      if (rest[0] === 'workflows' && rest[1]) return redirect(`/${c.slug}/actions?workflow=${encodeURIComponent(`.github/workflows/${rest[1]}`)}`);
      if (rest[0] === 'runs' && rest[1]) {
        const run = c.repo.runs.find((r) => String(r.id) === rest[1]);
        if (!run) return notFound();
        if (rest[2] === 'job' && rest[3]) {
          const job = run.jobs.find((j) => String(j.id) === rest[3]);
          return job ? page(jobPage(c, run, job)) : notFound();
        }
        return page(runPage(c, run));
      }
      return notFound();
    }
    case 'settings': {
      const [a, b, ...more] = rest;
      const p = !a
        ? settingsPage(c, 'general', [])
        : a === 'branches'
          ? settingsPage(c, 'branches', [])
          : a === 'branch_protection_rules' && b
            ? settingsPage(c, 'rule', [[b, ...more].join('/')])
            : a === 'secrets' && b === 'actions'
              ? settingsPage(c, 'secrets', [])
              : a === 'variables' && b === 'actions'
                ? settingsPage(c, 'variables', [])
                : null;
      return p ? page(p) : notFound();
    }
  }
  return notFound();
}

/** One request to github.com (already on https). Page models carry the clock (`now`) for relative times. */
export function githubWeb(state: SimState, req: Request): HttpResult {
  const r = webRoute(state, req);
  if (r.kind === 'response' && r.res.headers?.['Content-Type'] === PAGE_TYPE) r.res.body = JSON.stringify({ ...JSON.parse(r.res.body as string), now: state.clock });
  return r;
}

function webRoute(state: SimState, req: Request): HttpResult {
  const url = new URL(req.key.replace(/^http:/, 'https:'));
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'login' || parts[0] === 'session') return redirect('/');
  if (!wantsPage(req.headers)) {
    // curl gets the HTML shell (404 for repositories that don't exist, as GitHub answers for private ones).
    if (parts.length >= 2 && !repoCtx(state, parts[0], parts[1].replace(/\.git$/, ''))) return html(404);
    return html();
  }
  settleAutoMerges(state);
  if (!parts.length) return page(dashboardPage(state));
  if (parts.length === 1) return notFound(parts[0]);
  const name = parts[1].replace(/\.git$/, '');
  const c = repoCtx(state, parts[0], name);
  if (!c) return notFound(`${parts[0]}/${name}`);
  if (parts[1] !== name || `${c.owner}/${c.name}` !== `${parts[0]}/${name}`) return redirect(`/${c.slug}${parts.length > 2 ? '/' + parts.slice(2).join('/') : ''}${url.search}`, 301);
  return repoRoute(c, parts.slice(2), url.searchParams);
}

/** Requests to github.com and api.github.com from the workstation (while it has hosted GitHub repositories). */
export function wireForgeWeb(): void {
  registerHttpProvider((state, req): HttpResult | undefined => {
    const host = req.host.toLowerCase();
    if (host !== WEB_HOST && host !== `www.${WEB_HOST}` && host !== API_HOST) return undefined;
    if (state.context || !githubRepos(state).length) return undefined;
    if (req.port === 80) return redirect(req.key.replace(/^http:\/\/(www\.)?/, 'https://'), 301);
    if (host === `www.${WEB_HOST}`) return redirect(req.key.replace('://www.', '://'), 301);
    return host === API_HOST ? githubApi(state, req) : githubWeb(state, req);
  }, 2);
  registerWebApp({ id: 'forge', title: 'GitHub', icon: '🔀', homes: (state) => (!state.context && githubRepos(state).length ? [`https://${WEB_HOST}/`] : []) });
}
