/**
 * Grafana-managed alerting as plain serializable data: alert rules in evaluation groups, contact points,
 * the notification policy tree, mute timings, silences, alert instances and the built-in Alertmanager's
 * aggregation groups. Lives in grafana.db (`state.grafana.alerting`).
 */

/** Where a resource came from: '' = the UI or the ruler API, 'api' = the provisioning API, 'file' = a provisioning file. */
export type Provenance = '' | 'api' | 'file';

/** One query or expression of a rule (the provisioning API's AlertQuery). */
export interface AlertQuery {
  refId: string;
  queryType?: string;
  relativeTimeRange?: { from: number; to: number };
  /** A data source uid, or "__expr__" for a server-side expression. */
  datasourceUid: string;
  model: Record<string, unknown> & {
    expr?: string;
    instant?: boolean;
    range?: boolean;
    type?: string;
    expression?: string;
    reducer?: string;
    settings?: { mode?: string; replaceWithValue?: number };
    conditions?: { evaluator: { type: string; params: number[] }; unloadEvaluator?: { type: string; params: number[] } }[];
  };
}

export type NoDataState = 'NoData' | 'Alerting' | 'OK' | 'KeepLast';
export type ErrState = 'Error' | 'Alerting' | 'OK' | 'KeepLast';

export interface AlertRule {
  id: number;
  uid: string;
  title: string;
  folderUid: string;
  ruleGroup: string;
  condition: string;
  data: AlertQuery[];
  /** Pending period, seconds. */
  for: number;
  noDataState: NoDataState;
  execErrState: ErrState;
  labels: Record<string, string>;
  annotations: Record<string, string>;
  isPaused: boolean;
  /** Simplified routing: send straight to this contact point (Grafana 11's "Select contact point"). */
  notificationSettings?: { receiver: string; group_by?: string[]; group_wait?: string; group_interval?: string; repeat_interval?: string; mute_time_intervals?: string[] };
  provenance: Provenance;
  updated: number;
  version: number;
}

export interface RuleGroup {
  folderUid: string;
  name: string;
  /** Evaluation interval, seconds (a multiple of 10). */
  interval: number;
  /** Last evaluation time (ms). */
  lastEval?: number;
  provenance: Provenance;
}

export type InstanceState = 'Normal' | 'Pending' | 'Alerting' | 'NoData' | 'Error';

/** One alert instance: a rule × a label set. */
export interface AlertInstance {
  /** Labels as notifications carry them (rule labels, series labels, alertname, grafana_folder). */
  labels: Record<string, string>;
  annotations: Record<string, string>;
  state: InstanceState;
  /** Why: '' | 'NoData' | 'Error' | 'MissingSeries' | 'Paused' | 'RuleDeleted'. */
  reason: string;
  /** When the current state began (ms). */
  since: number;
  /** When it went Pending or Alerting (activeAt). */
  activeAt?: number;
  /** When it started firing (startsAt sent to the Alertmanager). */
  firedAt?: number;
  lastEval: number;
  /** Values of the rule's queries and expressions at the last evaluation (refId → number). */
  values: Record<string, number | null>;
  /** Grafana's $value text. */
  valueString?: string;
  error?: string;
  /** Evaluations in a row this series was missing. */
  missing: number;
}

/** One integration of a contact point (email, webhook, ...). */
export interface Integration {
  uid: string;
  type: string;
  settings: Record<string, unknown>;
  disableResolveMessage: boolean;
}

export interface ContactPoint {
  name: string;
  integrations: Integration[];
  provenance: Provenance;
}

export type Matcher = [string, '=' | '!=' | '=~' | '!~', string];

/** A notification policy (the root is the default policy). */
export interface Route {
  receiver?: string;
  group_by?: string[];
  object_matchers?: Matcher[];
  continue?: boolean;
  group_wait?: string;
  group_interval?: string;
  repeat_interval?: string;
  mute_time_intervals?: string[];
  active_time_intervals?: string[];
  routes?: Route[];
}

export interface TimeInterval {
  times?: { start_time: string; end_time: string }[];
  weekdays?: string[];
  days_of_month?: string[];
  months?: string[];
  years?: string[];
  location?: string;
}

export interface MuteTiming {
  name: string;
  time_intervals: TimeInterval[];
  provenance: Provenance;
}

export interface Silence {
  id: string;
  matchers: { name: string; value: string; isRegex: boolean; isEqual: boolean }[];
  startsAt: number;
  endsAt: number;
  createdBy: string;
  comment: string;
  updatedAt: number;
}

/** An alert as the built-in Alertmanager holds it. */
export interface AmAlert {
  fingerprint: string;
  ruleUid: string;
  labels: Record<string, string>;
  annotations: Record<string, string>;
  startsAt: number;
  /** Set when resolved. */
  endsAt?: number;
  valueString: string;
  values: Record<string, number>;
  updatedAt: number;
}

/** An aggregation group: alerts sharing a route and its group_by labels. */
export interface AggGroup {
  key: string;
  /** Path of the matching route in the tree ("" = root, "0.1" = second child of the first child), or "auto:<receiver>". */
  route: string;
  receiver: string;
  labels: Record<string, string>;
  /** Fingerprints of the alerts in it. */
  alerts: string[];
  /** When the next flush is due. */
  nextFlush: number;
  /** What was last sent: fingerprint → 'firing' | 'resolved', and when. */
  sent: Record<string, 'firing' | 'resolved'>;
  lastNotified?: number;
}

/** One attempt to deliver a notification. */
export interface Notification {
  time: number;
  receiver: string;
  integration: string;
  type: string;
  status: 'firing' | 'resolved';
  title: string;
  alerts: number;
  ok: boolean;
  error?: string;
  /** Alert names in it. */
  alertnames: string[];
}

export interface HistoryEntry {
  time: number;
  ruleUid: string;
  ruleTitle: string;
  labels: Record<string, string>;
  previous: string;
  current: string;
  values: Record<string, number | null>;
  error?: string;
}

export interface AlertingState {
  rules: AlertRule[];
  groups: RuleGroup[];
  contactPoints: ContactPoint[];
  policy: Route;
  policyProvenance: Provenance;
  muteTimings: MuteTiming[];
  silences: Silence[];
  /** rule uid → its instances. */
  instances: Record<string, AlertInstance[]>;
  am: { alerts: AmAlert[]; groups: AggGroup[] };
  notifications: Notification[];
  history: HistoryEntry[];
  /** Integration uid → last delivery attempt. */
  status: Record<string, { at: number; error?: string }>;
  /** Up to when the scheduler has run (ms). */
  clock: number;
}

export const EXPR_UID = '__expr__';
export const DEFAULT_RECEIVER = 'grafana-default-email';
