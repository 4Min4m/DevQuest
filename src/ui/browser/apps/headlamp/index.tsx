import { useEffect, useRef, useState } from 'react';
import type { AppPageProps } from '../../Browser';
import './headlamp.css';
import type { Ctx, HlPage } from './common';
import { Detail } from './Detail';
import { List, NotFound, Overview, Token } from './Pages';

const LIVE_LIMIT = 30; // polls (2 s of simulated time each) before live updates pause

/** Headlamp's web UI, drawn from the page models its server sends; actions call the Kubernetes API it proxies. */
export default function Headlamp({ page: raw, url, navigate, api }: AppPageProps) {
  const p = raw as unknown as HlPage;
  const [toasts, setToasts] = useState<{ id: number; text: string; kind: 'error' | 'success' }[]>([]);
  const [menu, setMenu] = useState(false);
  const [live, setLive] = useState(true);
  const polls = useRef(0);
  const notify: Ctx['notify'] = (text, kind = 'error') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  };
  const ctx: Ctx = { p, url, navigate, api, notify };
  const path = new URL(url).pathname;

  // Headlamp watches what it shows; here simulated time moves on (2 s per poll) while pods are on their way.
  useEffect(() => {
    polls.current = 0;
  }, [path]);
  useEffect(() => {
    if (!p.progressing || !live || polls.current >= LIVE_LIMIT) return;
    const t = setTimeout(() => {
      polls.current += 1;
      api('GET', '/config', undefined, { wait: 2 });
      navigate(url);
    }, 1200);
    return () => clearTimeout(t);
  });

  if (p.page === 'token')
    return (
      <div className="hl">
        <Token ctx={ctx} />
      </div>
    );
  const paused = p.progressing && (!live || polls.current >= LIVE_LIMIT);
  const go = (to: string) => {
    setMenu(false);
    navigate(to);
  };
  return (
    <div className="hl">
      <header className="hl-top">
        <button type="button" className="hl-icon hl-menu-btn" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>
          ☰
        </button>
        <button type="button" className="hl-brand" onClick={() => go('/c/main/')}>
          <span aria-hidden>🔦</span> Headlamp
        </button>
        <span className="hl-cluster">main</span>
        <NamespaceFilter ctx={ctx} />
        <span className="hl-user" title={`Signed in with a token for ${p.user}`}>
          👤 {p.user}
        </span>
        <button
          type="button"
          className="hl-btn ghost"
          onClick={() => {
            api('POST', '/clusters/main/set-token', { token: '' }, { read: true });
            navigate('/c/main/token');
          }}
        >
          Log out
        </button>
      </header>
      <div className="hl-shell">
        <nav className={`hl-side${menu ? ' open' : ''}`} aria-label="Headlamp">
          <button type="button" className={path === '/c/main' || path === '/c/main/' ? 'active' : ''} onClick={() => go('/c/main/')}>
            Cluster overview
          </button>
          {p.nav.map((s) => (
            <div key={s.section} className="hl-side-section">
              <span>{s.section}</span>
              {s.items.map((i) => (
                <button key={i.plural} type="button" className={path.startsWith(`/c/main/${i.plural}`) ? 'active' : ''} onClick={() => go(withNsTo(p, `/c/main/${i.plural}`))}>
                  {i.label}
                </button>
              ))}
            </div>
          ))}
          <p className="hl-version">v{p.version}</p>
        </nav>
        <main className="hl-main">
          {p.progressing && (
            <div className="hl-live" role="status">
              {paused ? (
                <>
                  Live updates paused.{' '}
                  <button
                    type="button"
                    className="hl-link"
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
                  <i className="hl-spin" aria-hidden>
                    ◌
                  </i>{' '}
                  Watching: simulated time passes while pods are on their way.{' '}
                  <button type="button" className="hl-link" onClick={() => setLive(false)}>
                    Pause
                  </button>
                </>
              )}
            </div>
          )}
          {p.page === 'overview' && <Overview ctx={ctx} />}
          {p.page === 'list' && <List ctx={ctx} />}
          {p.page === 'detail' && <Detail ctx={ctx} />}
          {p.page === 'not-found' && <NotFound ctx={ctx} />}
        </main>
      </div>
      <div className="hl-toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`hl-toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}

const withNsTo = (p: HlPage, to: string) => (p.nsFilter?.length ? `${to}?namespace=${p.nsFilter.map(encodeURIComponent).join('+')}` : to);

/** The namespace filter: pick from the namespaces the token may list, or type one when it may not list them. */
function NamespaceFilter({ ctx }: { ctx: Ctx }) {
  const p = ctx.p;
  const [draft, setDraft] = useState('');
  const current = p.nsFilter ?? [];
  const path = new URL(ctx.url).pathname;
  // Detail pages belong to one namespace; the filter applies to lists and the overview.
  const target = p.page === 'detail' ? `/c/main/${p.plural}` : path;
  const apply = (list: string[]) => ctx.navigate(list.length ? `${target}?namespace=${list.map(encodeURIComponent).join('+')}` : target);
  const options = (p.namespaces ?? []).filter((n) => !current.includes(n));
  return (
    <div className="hl-ns" role="group" aria-label="Namespaces filter">
      {current.map((n) => (
        <span key={n} className="hl-chip">
          {n}
          <button type="button" aria-label={`Remove ${n}`} onClick={() => apply(current.filter((x) => x !== n))}>
            ✕
          </button>
        </span>
      ))}
      {p.namespaces?.length ? (
        <select aria-label="Namespace" value="" onChange={(e) => e.target.value && apply([...current, e.target.value])}>
          <option value="">{current.length ? '+ namespace' : 'All namespaces'}</option>
          {options.map((n) => (
            <option key={n}>{n}</option>
          ))}
        </select>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.trim()) apply([...current, draft.trim()]);
            setDraft('');
          }}
        >
          <input aria-label="Namespace" placeholder="Namespace…" value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} autoCapitalize="off" />
        </form>
      )}
    </div>
  );
}
