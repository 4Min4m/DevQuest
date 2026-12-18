import { useState } from 'react';
import { Alert, CallError, Container, Field, Header, KV, money, res, type Ctx, type Page } from './common';

type Costs = { ResultsByTime: { Groups: { Keys: string[]; Metrics: { UnblendedCost: { Amount: string } } }[] }[] };
type Reservations = { Reservations: { Instances: { State: { Name: string } }[] }[] };

const home = (id: string) => (id === 's3' ? '/s3/buckets' : id === 'cloudwatch' ? '/cloudwatch/alarms' : `/${id}/home`);

export function ConsoleHome({ p, ctx }: { p: Page; ctx: Ctx }) {
  const costs = res<Costs>(p, 'costs');
  const groups = costs?.ResultsByTime[0]?.Groups ?? [];
  const total = groups.reduce((t, g) => t + Number(g.Metrics.UnblendedCost.Amount), 0);
  const instances = res<Reservations>(p, 'instances')?.Reservations.flatMap((r) => r.Instances) ?? [];
  const identity = res<{ Arn: string; Account: string; UserId: string }>(p, 'identity');
  return (
    <div className="aws-page">
      <Header title="Console Home" />
      <div className="aws-grid">
        <Container title="Recently visited">
          {p.recent.length ? (
            <ul className="aws-links">
              {p.recent.map((id) => {
                const s = p.services.find((x) => x.id === id);
                return s ? (
                  <li key={id}>
                    <button type="button" className="link" onClick={() => ctx.navigate(home(id))}>
                      <span aria-hidden>{s.icon}</span> {s.name}
                    </button>
                  </li>
                ) : null;
              })}
            </ul>
          ) : (
            <p className="muted">No recently visited services. Explore the services below.</p>
          )}
        </Container>
        <Container title="Cost and usage">
          <CallError p={p} k="costs" />
          {costs && (
            <>
              <KV items={[['Current month costs', <strong key="t">{money(total)}</strong>]]} />
              <ul className="aws-bars">
                {groups.map((g) => (
                  <li key={g.Keys[0]}>
                    <span>{g.Keys[0]}</span>
                    <span className="num">{money(g.Metrics.UnblendedCost.Amount)}</span>
                  </li>
                ))}
              </ul>
              <button type="button" className="link" onClick={() => ctx.navigate('/billing/home')}>
                Go to Billing and Cost Management
              </button>
            </>
          )}
        </Container>
        <Container title="Your account">
          <CallError p={p} k="identity" />
          {identity && <KV items={[['Account', identity.Account], ['Signed in as', <code key="a">{identity.Arn}</code>], ['Region', p.region], ['EC2 instances running', String(instances.filter((i) => i.State.Name === 'running').length)]]} />}
        </Container>
      </div>
      <Container title="All services">
        <div className="aws-service-grid">
          {p.services.map((s) => (
            <button key={s.id} type="button" onClick={() => ctx.navigate(home(s.id))}>
              <span aria-hidden>{s.icon}</span>
              <span>
                <strong>{s.name}</strong>
                <small className="muted">{s.summary}</small>
              </span>
            </button>
          ))}
        </div>
      </Container>
    </div>
  );
}

const COLORS = ['#e07941', '#dfb52c', '#2ea597', '#688ae8', '#c33d69'];

export function SwitchRole({ p, ctx }: { p: Page; ctx: Ctx }) {
  const [account, setAccount] = useState(p.account);
  const [role, setRole] = useState('');
  const [display, setDisplay] = useState('');
  const [color, setColor] = useState(COLORS[0]);
  const [error, setError] = useState('');
  if (p.role) return <Alert kind="info" title="You are using a role">Switch back to your IAM user before you switch to another role.</Alert>;
  return (
    <div className="aws-page narrow">
      <Header title="Switch Role" description="Use a role to act with its permissions in this or another account. Your IAM user must be allowed by the role's trust policy." />
      {error && <Alert>{error}</Alert>}
      <Container>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const r = ctx.api('POST', '/api/switchrole', { account, role, display, color }, { read: true });
            if (!r.ok) return setError(r.error);
            ctx.navigate((r.data as { redirect: string }).redirect);
          }}
        >
          <Field label="Account ID">
            <input value={account} onChange={(e) => setAccount(e.target.value)} />
          </Field>
          <Field label="IAM role name">
            <input value={role} onChange={(e) => setRole(e.target.value)} autoCapitalize="off" />
          </Field>
          <Field label="Display name - optional">
            <input value={display} onChange={(e) => setDisplay(e.target.value)} placeholder={role ? `${role} @ ${account}` : ''} />
          </Field>
          <fieldset className="aws-colors">
            <legend>Display color - optional</legend>
            {COLORS.map((c) => (
              <label key={c} style={{ background: c }}>
                <input type="radio" name="color" checked={color === c} onChange={() => setColor(c)} aria-label={`Color ${c}`} />
              </label>
            ))}
          </fieldset>
          <div className="aws-actions end">
            <button type="button" className="link" onClick={() => ctx.navigate('/console/home')}>
              Cancel
            </button>
            <button type="submit" className="primary">
              Switch Role
            </button>
          </div>
        </form>
      </Container>
    </div>
  );
}

export function Unsupported({ p, ctx }: { p: Page; ctx: Ctx }) {
  return (
    <div className="aws-page narrow">
      <Header title={String(p.title).split(' | ')[0]} />
      <Alert kind="info" title="opsipelago: this console is not simulated">
        The simulated console has {p.services.map((s) => s.name).join(', ')}. Use the <code>aws {p.service}</code> CLI for this service.
      </Alert>
      <button type="button" onClick={() => ctx.navigate('/console/home')}>
        Back to Console Home
      </button>
    </div>
  );
}
