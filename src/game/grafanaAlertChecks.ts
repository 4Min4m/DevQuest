/** Validator checks for Grafana alerting: rules and their state, contact points, delivered notifications, silences, routing. */
import { routesFor, silencedBy } from '../sim/grafana/alerting/dispatch';
import { advance, isFiring } from '../sim/grafana/alerting/engine';
import { parseDur } from '../sim/grafana/alerting/util';
import type { SimState } from '../sim/state';
import type { Check } from './types';

export type GrafanaAlertCheck = Extract<Check, { type: 'grafanaAlertRule' | 'grafanaContactPoint' | 'grafanaNotification' | 'grafanaSilence' | 'grafanaRoute' }>;
export const GRAFANA_ALERT_CHECKS = ['grafanaAlertRule', 'grafanaContactPoint', 'grafanaNotification', 'grafanaSilence', 'grafanaRoute'];

const has = (labels: Record<string, string>, want: Record<string, string> = {}) => Object.entries(want).every(([k, v]) => labels[k] === v);

export function evaluateGrafanaAlert(check: GrafanaAlertCheck, state: SimState): boolean {
  const db = state.grafana;
  const al = db?.alerting;
  if (!db || !al) return false;
  advance(state);
  switch (check.type) {
    case 'grafanaAlertRule': {
      const r = al.rules.find((x) => x.title === check.title);
      if (!r) return false;
      const folder = db.folders.find((f) => f.uid === r.folderUid)?.title ?? '';
      if (check.folder !== undefined && folder !== check.folder) return false;
      if (check.group !== undefined && r.ruleGroup !== check.group) return false;
      if (check.interval !== undefined && al.groups.find((g) => g.folderUid === r.folderUid && g.name === r.ruleGroup)?.interval !== parseDur(check.interval)) return false;
      if (check.for !== undefined && r.for !== parseDur(check.for)) return false;
      if (check.paused !== undefined && r.isPaused !== check.paused) return false;
      if (!has(r.labels, check.labels)) return false;
      if (check.queryContains && !r.data.some((q) => String(q.model.expr ?? '').replace(/\s+/g, '').includes(check.queryContains!.replace(/\s+/g, '')))) return false;
      if (check.noDataState && r.noDataState !== check.noDataState) return false;
      if (check.execErrState && r.execErrState !== check.execErrState) return false;
      if (check.annotation && !Object.entries(check.annotation).every(([k, v]) => (r.annotations[k] ?? '').includes(v))) return false;
      const insts = (al.instances[r.uid] ?? []).filter((i) => has(i.labels, check.instance));
      if (check.state === 'firing' && !insts.some((i) => isFiring(i.state))) return false;
      if (check.state === 'quiet' && insts.some((i) => isFiring(i.state) || i.state === 'Pending')) return false;
      if (check.state && !['firing', 'quiet'].includes(check.state) && !insts.some((i) => i.state === check.state)) return false;
      if (check.healthy && (!insts.length || insts.some((i) => i.error || i.labels.alertname === 'DatasourceNoData'))) return false;
      return true;
    }
    case 'grafanaContactPoint': {
      const cp = al.contactPoints.find((c) => c.name === check.name);
      if (!cp) return false;
      const ints = cp.integrations.filter((i) => !check.integration || i.type === check.integration);
      if (!ints.length) return false;
      if (check.settingContains && !ints.some((i) => Object.entries(check.settingContains!).every(([k, v]) => String(i.settings[k] ?? '').includes(v)))) return false;
      if (check.delivered !== undefined && !ints.some((i) => (al.status[i.uid] && !al.status[i.uid].error) === check.delivered)) return false;
      return true;
    }
    case 'grafanaNotification':
      return al.notifications.some((n) => n.ok && (!check.contactPoint || n.receiver === check.contactPoint) && (!check.status || n.status === check.status) && (!check.alertname || n.alertnames.includes(check.alertname)) && (!check.integration || n.type === check.integration) && (!check.since || n.time >= state.clock - check.since * 1000));
    case 'grafanaSilence': {
      const active = silencedBy(al, check.labels, state.clock).length > 0;
      if (active !== (check.silenced ?? true)) return false;
      if (check.notAlso && silencedBy(al, check.notAlso, state.clock).length) return false;
      return true;
    }
    case 'grafanaRoute': {
      const routes = routesFor(al, check.labels);
      if (!routes.some((r) => r.receiver === check.contactPoint)) return false;
      if (check.only && routes.some((r) => r.receiver !== check.contactPoint)) return false;
      if (check.muteTiming && !routes.some((r) => r.receiver === check.contactPoint && r.mute.includes(check.muteTiming!))) return false;
      if (check.groupWait && !routes.some((r) => r.receiver === check.contactPoint && r.groupWait === parseDur(check.groupWait))) return false;
      if (check.repeatInterval && !routes.some((r) => r.receiver === check.contactPoint && r.repeatInterval === parseDur(check.repeatInterval))) return false;
      return true;
    }
  }
}

const labelText = (l: Record<string, string>) => Object.entries(l).map(([k, v]) => `${k}=${v}`).join(', ');

export function describeGrafanaAlert(check: GrafanaAlertCheck): string {
  switch (check.type) {
    case 'grafanaAlertRule': {
      const parts = [
        check.folder && `in folder ${check.folder}`,
        check.group && `group ${check.group}${check.interval ? ` (every ${check.interval})` : ''}`,
        check.queryContains && `querying \`${check.queryContains}\``,
        check.for && `pending period ${check.for}`,
        check.labels && `labels ${labelText(check.labels)}`,
        check.annotation && `annotations ${Object.keys(check.annotation).join(', ')}`,
        check.noDataState && `no data → ${check.noDataState}`,
        check.execErrState && `error → ${check.execErrState}`,
        check.paused !== undefined && (check.paused ? 'paused' : 'not paused'),
        check.state && (check.state === 'quiet' ? 'not firing' : check.state === 'firing' ? `firing${check.instance ? ` for ${labelText(check.instance)}` : ''}` : `in state ${check.state}`),
        check.healthy && 'evaluating without errors',
      ].filter(Boolean);
      return `Grafana alert rule “${check.title}” should exist${parts.length ? ': ' + parts.join(', ') : ''}`;
    }
    case 'grafanaContactPoint':
      return `Grafana contact point \`${check.name}\` should exist${check.integration ? ` with a ${check.integration} integration` : ''}${check.delivered ? ' that delivered its last notification' : ''}`;
    case 'grafanaNotification':
      return `Grafana should have delivered a ${check.status ?? ''} notification${check.alertname ? ` for “${check.alertname}”` : ''}${check.contactPoint ? ` to \`${check.contactPoint}\`` : ''}`.replace('a  notification', 'a notification');
    case 'grafanaSilence':
      return (check.silenced ?? true) ? `Alerts with ${labelText(check.labels)} should be silenced${check.notAlso ? ` (but not ${labelText(check.notAlso)})` : ''}` : `Alerts with ${labelText(check.labels)} should not be silenced`;
    case 'grafanaRoute':
      return `Alerts with ${labelText(check.labels)} should go to \`${check.contactPoint}\`${check.only ? ' only' : ''}${check.muteTiming ? `, muted during ${check.muteTiming}` : ''}`;
  }
}
