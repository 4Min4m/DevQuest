import { useEffect, useRef, useState } from 'react';
import type { AppPageProps } from '../../Browser';
import './forge.css';
import { ActionsList, Job, Run } from './Actions';
import { Blob, Branches, CommitPage, Commits, Dashboard, Empty, Tree } from './Code';
import { Link, type Ctx, type FPage, type J } from './common';
import { Compare, Pull, PullsList } from './Pulls';
import { Settings } from './Settings';

const LIVE_LIMIT = 45; // polls (2 s of simulated time each) before live updates pause

/** The pages need the clock to move while a run is going: checks still running on a run, job or pull request. */
function isLive(p: FPage): boolean {
  if (p.live) return true;
  return p.page === 'pull' && !!p.merge && (p.merge.checks as J[]).some((c) => c.bucket === 'pending');
}

/**
 * The simulated github.com, drawn in a neutral style ("Forge"): page models from the server, buttons call
 * api.github.com with the session's token (the same REST API curl and the gh CLI use).
 */
export default function Forge({ page: raw, url, navigate, api }: AppPageProps) {
  const p = raw as unknown as FPage;
  const [toasts, setToasts] = useState<{ id: number; text: string; kind: 'error' | 'success' }[]>([]);
  const [live, setLive] = useState(true);
  const polls = useRef(0);
  const notify: Ctx['notify'] = (text, kind = 'error') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  };
  const headers = { Authorization: `token ${p.token}` };
  const call: Ctx['call'] = (method, path, body) => api(method, p.api + path, body, { headers });
  const ctx: Ctx = { p, url, navigate, call, notify, reload: () => navigate(url) };
  const path = new URL(url).pathname;
  const watching = isLive(p);

  useEffect(() => {
    polls.current = 0;
  }, [path]);
  useEffect(() => {
    if (!watching || !live || polls.current >= LIVE_LIMIT) return;
    const t = setTimeout(() => {
      polls.current += 1;
      api('GET', `${p.api}/`, undefined, { wait: 2, headers });
      navigate(url);
    }, 1200);
    return () => clearTimeout(t);
  });

  const repo = p.repo;
  const tabs: [string, string, string, number | null][] = repo
    ? [
        ['code', 'Code', `/${repo.slug}`, null],
        ['pulls', 'Pull requests', `/${repo.slug}/pulls`, repo.openPulls ?? null],
        ['actions', 'Actions', `/${repo.slug}/actions`, null],
        ['settings', 'Settings', `/${repo.slug}/settings`, null],
      ]
    : [];
  const paused = watching && (!live || polls.current >= LIVE_LIMIT);
  return (
    <div className="fg">
      <header className="fg-top">
        <Link ctx={ctx} to="/" className="fg-brand">
          <span aria-hidden>◆</span> Forge
        </Link>
        {repo && (
          <span className="fg-top-repo">
            <Link ctx={ctx} to="/">
              {repo.owner}
            </Link>{' '}
            /{' '}
            <Link ctx={ctx} to={`/${repo.slug}`} className="fg-strong">
              {repo.name}
            </Link>
          </span>
        )}
        <span className="fg-grow" />
        <span className="fg-top-user" title={`Signed in as ${p.user}`}>
          <span className="fg-avatar small" aria-hidden>
            {p.user.slice(0, 1).toUpperCase()}
          </span>
          <span className="fg-hide-narrow">{p.user}</span>
        </span>
      </header>
      {repo && (
        <div className="fg-repo-head">
          <div className="fg-row fg-wrap">
            <h1 className="fg-repo-title">
              <Link ctx={ctx} to="/">
                {repo.owner}
              </Link>{' '}
              /{' '}
              <Link ctx={ctx} to={`/${repo.slug}`} className="fg-strong">
                {repo.name}
              </Link>
            </h1>
            {repo.private !== false && <span className="fg-label">Private</span>}
          </div>
          <nav className="fg-repo-tabs" aria-label="Repository">
            {tabs.map(([id, label, to, n]) => (
              <Link key={id} ctx={ctx} to={to} className={repo.tab === id ? 'active' : ''}>
                {label}
                {n ? <span className="fg-counter">{n}</span> : null}
              </Link>
            ))}
          </nav>
        </div>
      )}
      {watching && (
        <div className="fg-live" role="status">
          {paused ? (
            <>
              Live updates paused.{' '}
              <button
                type="button"
                className="fg-btn small"
                onClick={() => {
                  polls.current = 0;
                  setLive(true);
                  navigate(url);
                }}
              >
                Resume
              </button>
            </>
          ) : (
            <>
              <span className="fg-status warn spin" aria-hidden>
                ●
              </span>{' '}
              Checks are running: this page updates as they progress.{' '}
              <button type="button" className="fg-btn small" onClick={() => setLive(false)}>
                Pause
              </button>
            </>
          )}
        </div>
      )}
      <main className="fg-main">
        {p.page === 'dashboard' && <Dashboard ctx={ctx} />}
        {p.page === 'empty' && <Empty ctx={ctx} />}
        {p.page === 'tree' && <Tree ctx={ctx} />}
        {p.page === 'blob' && <Blob ctx={ctx} />}
        {p.page === 'commits' && <Commits ctx={ctx} />}
        {p.page === 'commit' && <CommitPage ctx={ctx} />}
        {p.page === 'branches' && <Branches ctx={ctx} />}
        {p.page === 'pulls' && <PullsList ctx={ctx} />}
        {p.page === 'compare' && <Compare key={url} ctx={ctx} />}
        {p.page === 'pull' && <Pull key={`${path}`} ctx={ctx} />}
        {p.page === 'actions' && <ActionsList ctx={ctx} />}
        {p.page === 'run' && <Run ctx={ctx} />}
        {p.page === 'job' && <Job key={path} ctx={ctx} />}
        {p.page === 'settings' && <Settings key={path} ctx={ctx} />}
        {p.page === 'not-found' && (
          <div className="fg-notfound">
            <h1>404</h1>
            <p>This is not the web page you are looking for.</p>
            {p.what && <p className="fg-muted small">Nothing at {String(p.what)} on this simulated site: only the starting state’s repositories exist.</p>}
            <Link ctx={ctx} to="/">
              Go to your dashboard
            </Link>
          </div>
        )}
      </main>
      <div className="fg-toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`fg-toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}
