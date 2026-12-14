import { useEffect, useRef, useState } from 'react';
import type { AlertPage } from '../../../../../sim/grafana/alerting/pages';
import type { Ctx } from '../common';
import { ContactPointForm, ContactPoints } from './Contacts';
import { MuteTimingForm, Policies } from './Policies';
import { AlertList, RuleView } from './Rules';
import { RuleForm } from './RuleForm';
import { AlertGroups, SilenceForm, Silences } from './Silences';
import './alerting.css';

const TABS: [string, string, (path: string) => boolean][] = [
  ['/alerting/list', 'Alert rules', (p) => p === '/alerting' || p.startsWith('/alerting/list') || p.startsWith('/alerting/grafana') || p.startsWith('/alerting/new')],
  ['/alerting/notifications', 'Contact points', (p) => p.startsWith('/alerting/notifications')],
  ['/alerting/routes', 'Notification policies', (p) => p.startsWith('/alerting/routes')],
  ['/alerting/silences', 'Silences', (p) => p.startsWith('/alerting/silence')],
  ['/alerting/groups', 'Active notifications', (p) => p.startsWith('/alerting/groups')],
];

const LIVE_LIMIT = 40; // polls (15 s of simulated time each) before live updates pause
const LIVE_PAGES = ['alert-list', 'alert-rule'];

/** Grafana's Alerting section. Rule pages update live while something is about to change (a pending alert, a notification waiting). */
export function Alerting({ p, ctx }: { p: AlertPage; ctx: Ctx }) {
  const path = new URL(ctx.url).pathname;
  const polls = useRef(0);
  const [live, setLive] = useState(true);
  const watching = LIVE_PAGES.includes(p.page) && 'live' in p && p.live;
  useEffect(() => {
    polls.current = 0;
  }, [path]);
  useEffect(() => {
    if (!watching || !live || polls.current >= LIVE_LIMIT) return;
    const t = setTimeout(() => {
      polls.current += 1;
      ctx.api('GET', '/api/health', undefined, { wait: 15 });
      ctx.navigate(ctx.url);
    }, 1500);
    return () => clearTimeout(t);
  });
  const paused = watching && (!live || polls.current >= LIVE_LIMIT);
  return (
    <div className="gal">
      <nav className="webapp-tabs gal-nav" aria-label="Alerting">
        {TABS.map(([to, label, on]) => (
          <button key={to} type="button" className={on(path) ? 'active' : ''} aria-current={on(path) ? 'page' : undefined} onClick={() => ctx.navigate(to)}>
            {label}
          </button>
        ))}
        <span className="graf-spacer" />
        {watching && (
          <span className="gal-live" role="status">
            {paused ? 'Live updates paused' : 'Live: 15 s of simulated time every 1.5 s'}{' '}
            <button
              type="button"
              onClick={() => {
                polls.current = 0;
                setLive(paused);
              }}
            >
              {paused ? 'Resume' : 'Pause'}
            </button>
          </span>
        )}
      </nav>
      {p.page === 'alert-list' && <AlertList p={p} ctx={ctx} />}
      {p.page === 'alert-rule' && <RuleView key={p.rule.uid} p={p} ctx={ctx} />}
      {p.page === 'alert-edit' && <RuleForm key={p.rule?.uid ?? 'new'} p={p} ctx={ctx} />}
      {p.page === 'contact-points' && <ContactPoints p={p} ctx={ctx} />}
      {p.page === 'contact-point-edit' && <ContactPointForm key={p.name ?? 'new'} p={p} ctx={ctx} />}
      {p.page === 'policies' && <Policies p={p} ctx={ctx} />}
      {p.page === 'mute-timing-edit' && <MuteTimingForm key={p.timing?.name ?? 'new'} p={p} ctx={ctx} />}
      {p.page === 'silences' && <Silences p={p} ctx={ctx} />}
      {p.page === 'silence-edit' && <SilenceForm key={p.silence?.id ?? 'new'} p={p} ctx={ctx} />}
      {p.page === 'alert-groups' && <AlertGroups p={p} ctx={ctx} />}
    </div>
  );
}
