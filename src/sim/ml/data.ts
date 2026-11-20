/**
 * Tabular data for the ML simulators: a seeded generator for mission datasets and a small CSV reader.
 * The data is real (a training run fits a model to it), just small enough to live in SimState.
 */

/** A dataset a mission starts with. */
export interface DatasetSpec {
  path: string;
  rows: number;
  seed?: number;
  /** Rows (spread through the file) with an empty field — pandas reads them as NaN. */
  missing?: number;
  /** Added to monthly_charges: production data that drifted away from the training data. */
  drift?: number;
  /** Also write the features (no id, no label) as a model-server request body (dataframe_split JSON). */
  json?: string;
}

export const CHURN_COLUMNS = ['customer_id', 'tenure_months', 'monthly_charges', 'support_calls', 'contract_months', 'churned'];

/** mulberry32: deterministic pseudo-random numbers in [0, 1). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A customer-churn table: the label depends on tenure, price, support calls and contract length. */
export function generateChurn(spec: DatasetSpec): string {
  const r = rng(spec.seed ?? 42);
  const lines = [CHURN_COLUMNS.join(',')];
  const gap = spec.missing ? Math.max(1, Math.floor(spec.rows / spec.missing)) : 0;
  for (let i = 0; i < spec.rows; i++) {
    const tenure = 1 + Math.floor(r() * 72);
    const charges = Math.round((20 + r() * 100 + (spec.drift ?? 0)) * 100) / 100;
    const calls = Math.floor(r() * r() * 10);
    const contract = [1, 1, 12, 24][Math.floor(r() * 4)];
    const z = 1.2 - 0.06 * tenure + 0.035 * (charges - 70) + 0.55 * (calls - 2) - 0.09 * contract + (r() - 0.5) * 1.5;
    const churned = z > 0 ? 1 : 0;
    const row: (string | number)[] = [`C${String(1001 + i)}`, tenure, charges.toFixed(2), calls, contract, churned];
    if (gap && i % gap === gap - 1 && i / gap < (spec.missing ?? 0)) row[3] = '';
    lines.push(row.join(','));
  }
  return lines.join('\n') + '\n';
}

/** A dataframe_split request body for the feature columns of a CSV. */
export function requestJson(csv: string, drop = ['customer_id', 'churned']): string {
  const t = parseCsv(csv);
  const keep = t.columns.map((c, i) => [c, i] as const).filter(([c]) => !drop.includes(c));
  return JSON.stringify({ dataframe_split: { columns: keep.map(([c]) => c), data: t.rows.map((r) => keep.map(([, i]) => r[i])) } }) + '\n';
}

export interface Table {
  columns: string[];
  /** Numbers, or null for an empty (NaN) cell; text cells stay strings. */
  rows: (number | string | null)[][];
}

export function parseCsv(text: string): Table {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  const columns = (lines.shift() ?? '').split(',').map((c) => c.trim());
  const rows = lines.map((l) =>
    l.split(',').map((cell) => {
      const v = cell.trim();
      if (v === '') return null;
      const n = Number(v);
      return Number.isFinite(n) ? n : v;
    }),
  );
  return { columns, rows };
}

export function column(t: Table, name: string): (number | string | null)[] {
  const i = t.columns.indexOf(name);
  return i < 0 ? [] : t.rows.map((r) => r[i] ?? null);
}

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
export function std(xs: number[]): number {
  const m = mean(xs);
  return Math.sqrt(mean(xs.map((x) => (x - m) ** 2))) || 1;
}
