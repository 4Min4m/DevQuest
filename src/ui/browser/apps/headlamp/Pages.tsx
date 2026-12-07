import { useState } from 'react';
import { ErrorBox, Section, Status, Table, withNs, type Ctx, type HlRow, type PodCounts } from './common';

/** Sign-in: Headlamp asks for a ServiceAccount token and checks it against the API server. */
export function Token({ ctx }: { ctx: Ctx }) {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string>();
  const submit = () => {
    const r = ctx.api('POST', '/clusters/main/set-token', { token: token.trim() }, { read: true });
    if (r.ok) ctx.navigate('/c/main/');
    else setError(r.status === 401 ? 'Error authenticating' : r.error);
  };
  return (
    <div className="hl-auth">
      <form
        className="hl-auth-card"
        onSubmit={(e) => {
          e.preventDefault();
          if (token.trim()) submit();
        }}
      >
        <h2>Authentication</h2>
        <p>Please paste your authentication token.</p>
        {ctx.p.notice && <p className="hl-warn">{ctx.p.notice}</p>}
        <label className="hl-field">
          <span>ID token</span>
          <textarea aria-label="ID token" rows={4} value={token} onChange={(e) => setToken(e.target.value)} spellCheck={false} autoCapitalize="off" />
        </label>
        {error && (
          <p className="hl-error" role="alert">
            {error}
          </p>
        )}
        <p className="hl-muted small">
          Make a service account token in the terminal: <code>kubectl create token &lt;service-account&gt; -n &lt;namespace&gt;</code>.
        </p>
        <div className="hl-row end">
          <button type="submit" className="hl-btn primary" disabled={!token.trim()}>
            Authenticate
          </button>
        </div>
      </form>
    </div>
  );
}

function Tile({ title, value, sub, error, onOpen }: { title: string; value?: string; sub?: string; error?: string; onOpen: () => void }) {
  return (
    <button type="button" className="hl-tile" onClick={onOpen}>
      <span className="hl-tile-title">{title}</span>
      {error ? <span className="hl-error small">{error}</span> : <strong>{value}</strong>}
      {sub && !error && <span className="hl-muted small">{sub}</span>}
    </button>
  );
}

/** Cluster overview: pods, nodes and deployments at a glance, and the latest warnings. */
export function Overview({ ctx }: { ctx: Ctx }) {
  const { pods, nodes, deployments, events } = ctx.p;
  const err = (x: unknown) => (x && typeof x === 'object' && 'error' in x ? String((x as { error: string }).error) : undefined);
  const podsOk = pods && !('error' in pods) ? (pods as PodCounts) : undefined;
  const nodesOk = nodes && !('error' in nodes) ? nodes : undefined;
  const depOk = deployments && !('error' in deployments) ? deployments : undefined;
  return (
    <>
      <h1 className="hl-title">Cluster Overview</h1>
      <div className="hl-tiles">
        <Tile title="Pods" value={podsOk ? `${podsOk.ok} / ${podsOk.total}` : undefined} sub={podsOk ? `${podsOk.failing} failing, ${podsOk.warn} pending` : undefined} error={err(pods)} onOpen={() => ctx.navigate(withNs(ctx, '/c/main/pods'))} />
        <Tile title="Deployments" value={depOk ? `${depOk.ready} / ${depOk.total}` : undefined} sub="ready" error={err(deployments)} onOpen={() => ctx.navigate(withNs(ctx, '/c/main/deployments'))} />
        <Tile title="Nodes" value={nodesOk ? `${nodesOk.ready} / ${nodesOk.total}` : undefined} sub="ready" error={err(nodes)} onOpen={() => ctx.navigate('/c/main/nodes')} />
      </div>
      <Section title="Warning events">
        {events?.error ? <ErrorBox text={events.error} /> : <Table ctx={ctx} plural="events" t={{ head: ['Type', 'Reason', 'Involved object', 'Namespace', 'Message', 'Count', 'Last seen'], rows: (events?.rows ?? []) as HlRow[] }} statusCol={0} />}
      </Section>
    </>
  );
}

/** A list page for one kind. */
export function List({ ctx }: { ctx: Ctx }) {
  const p = ctx.p;
  return (
    <>
      <h1 className="hl-title">{p.label}</h1>
      <div className="hl-card">
        <Table ctx={ctx} plural={p.plural ?? ''} t={{ head: p.head ?? [], rows: p.rows ?? [], error: p.error }} namespaced={p.namespaced} statusCol={p.plural === 'events' ? 0 : undefined} />
      </div>
      {p.error && p.namespaced && !p.nsFilter?.length && (
        <p className="hl-muted small">
          Your token may only be allowed to see some namespaces: pick one in the namespace filter at the top.
        </p>
      )}
    </>
  );
}

export function NotFound({ ctx }: { ctx: Ctx }) {
  return (
    <div className="hl-card hl-center">
      <h1 className="hl-title">Whoops! This page doesn't exist</h1>
      <p className="hl-muted">{ctx.p.what}</p>
      <button type="button" className="hl-btn" onClick={() => ctx.navigate('/c/main/')}>
        Go to the cluster overview
      </button>
    </div>
  );
}

export { Status };
