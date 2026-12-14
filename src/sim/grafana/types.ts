/** Grafana's database (grafana.db) and its running configuration, as plain serializable data. */

export const GRAFANA_VERSION = '11.3.0';
export const GRAFANA_COMMIT = 'd9455ff7db';

export type Role = 'Admin' | 'Editor' | 'Viewer';

export interface GrafanaUser {
  id: number;
  login: string;
  email: string;
  name: string;
  password: string;
  role: Role;
  /** Grafana server admin (the first admin is one). */
  isGrafanaAdmin: boolean;
}

export interface DataSource {
  id: number;
  uid: string;
  name: string;
  type: string;
  access: 'proxy' | 'direct';
  url: string;
  isDefault: boolean;
  /** Provisioned from a file and not `editable: true`: the UI and API refuse changes. */
  readOnly: boolean;
  jsonData: Record<string, unknown>;
  /** The provisioning file it came from. */
  provisioned?: string;
}

export interface Folder {
  id: number;
  uid: string;
  title: string;
}

/** A panel query (Prometheus: expr; Loki: expr). */
export interface Target {
  refId: string;
  expr?: string;
  legendFormat?: string;
  datasource?: DsRef;
  instant?: boolean;
  hide?: boolean;
}

/** How dashboards point at a data source: {type, uid}, a name, or nothing (the default). */
export type DsRef = { type?: string; uid?: string } | string | null;

export interface ThresholdStep {
  color: string;
  value: number | null;
}

export interface Panel {
  id: number;
  type: string;
  title: string;
  description?: string;
  gridPos: { x: number; y: number; w: number; h: number };
  datasource?: DsRef;
  targets?: Target[];
  fieldConfig?: {
    defaults?: {
      unit?: string;
      decimals?: number;
      min?: number;
      max?: number;
      thresholds?: { mode?: 'absolute' | 'percentage'; steps: ThresholdStep[] };
      color?: { mode?: string };
    };
    overrides?: unknown[];
  };
  options?: Record<string, unknown> & { content?: string; reduceOptions?: { calcs?: string[] } };
  /** Row panels hold their own panels when collapsed. */
  panels?: Panel[];
  collapsed?: boolean;
}

export interface Variable {
  name: string;
  label?: string;
  type: 'query' | 'custom' | 'constant' | 'textbox' | 'interval' | 'datasource' | string;
  query?: string | { query?: string };
  datasource?: DsRef;
  multi?: boolean;
  includeAll?: boolean;
  allValue?: string;
  current?: { text?: string | string[]; value?: string | string[] };
  hide?: number;
}

/** The dashboard JSON model, as Grafana stores and exports it. */
export interface DashboardModel {
  id?: number | null;
  uid?: string;
  title: string;
  tags?: string[];
  timezone?: string;
  schemaVersion?: number;
  version?: number;
  editable?: boolean;
  refresh?: string;
  time?: { from: string; to: string };
  templating?: { list: Variable[] };
  panels?: Panel[];
  [key: string]: unknown;
}

export interface StoredDashboard {
  id: number;
  uid: string;
  title: string;
  folderUid?: string;
  version: number;
  created: number;
  updated: number;
  updatedBy: string;
  model: DashboardModel;
  /** Provisioned: the provider name and file. */
  provisioned?: { provider: string; file: string; allowUiUpdates: boolean; disableDeletion: boolean };
  /** The provisioning file's text when last loaded (a UI save of an allowUiUpdates dashboard wins until it changes). */
  fileBody?: string;
}

/** What the server read from grafana.ini at its last start. */
export interface GrafanaRuntime {
  port: number;
  anonymous: { enabled: boolean; role: Role };
  disableLoginForm: boolean;
  startedAt: number;
  /** Lines of the last start's provisioning (warnings shown in the log). */
  dashboardProviders: { name: string; folder: string; path: string; allowUiUpdates: boolean; disableDeletion: boolean }[];
  /** [smtp]: how alert emails go out. */
  smtp?: { enabled: boolean; host: string; fromAddress: string; fromName: string };
}

export interface GrafanaState {
  users: GrafanaUser[];
  /** grafana_session cookie → user id. */
  sessions: Record<string, number>;
  datasources: DataSource[];
  folders: Folder[];
  dashboards: StoredDashboard[];
  nextId: number;
  runtime?: GrafanaRuntime;
  /** Grafana-managed alerting (created on first use). */
  alerting?: import('./alerting/types').AlertingState;
}
