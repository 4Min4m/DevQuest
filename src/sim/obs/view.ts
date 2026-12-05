import type { SimState } from '../state';
import type { ChartData, ChartView, Series } from '../views';
import { samplesAt } from './metrics';
import { promQuery } from './prometheus';
import { formatLabels } from './promql';

/** A chart stays readable up to eight series. */
const MAX_SERIES = 8;
const STEPS = 60;

/** The series of a PromQL query over the last `rangeSec` seconds, about 60 points each (the Chart view and Prometheus's Graph tab). */
export function promRange(state: SimState, q: string, rangeSec: number): ChartData {
  const end = Math.floor(state.clock / 1000);
  const step = Math.max(1, Math.round(rangeSec / STEPS));
  const series = new Map<string, Series>();
  try {
    for (let t = end - rangeSec; t <= end; t += step) {
      const value = promQuery(state, q, t);
      const samples = value.type === 'vector' ? value.v.map((s) => ({ label: formatLabels(s.labels) || q, v: s.value })) : value.type === 'scalar' ? [{ label: q, v: value.v }] : null;
      if (!samples) return { series: [], hidden: 0, error: 'the chart needs an instant vector or a scalar (wrap a range like [5m] in rate() or *_over_time())' };
      for (const s of samples) {
        if (!Number.isFinite(s.v)) continue;
        if (!series.has(s.label)) series.set(s.label, { label: s.label, points: [] });
        series.get(s.label)?.points.push([t, s.v]);
      }
    }
  } catch (e) {
    return { series: [], hidden: 0, error: (e as Error).message };
  }
  const all = [...series.values()];
  return { series: all.slice(0, MAX_SERIES), hidden: Math.max(0, all.length - MAX_SERIES) };
}

/** Line chart of a PromQL query over the recent past. */
export const promChart: ChartView = {
  kind: 'chart',
  id: 'chart',
  title: 'Chart',
  icon: '📈',
  available: (state: SimState) => !!state.obs,
  range: promRange,
  suggestions(state) {
    const names = new Set<string>();
    for (const s of samplesAt(state, state.clock)) if (s.labels.__name__) names.add(s.labels.__name__);
    const list = [...names].sort();
    const counters = list.filter((n) => n.endsWith('_total')).map((n) => `sum(rate(${n}[5m]))`);
    const buckets = list.filter((n) => n.endsWith('_bucket')).map((n) => `histogram_quantile(0.99, sum by (le) (rate(${n}[5m])))`);
    return [...counters.slice(0, 3), ...buckets.slice(0, 1), ...list.filter((n) => !/_(total|bucket|sum|count)$/.test(n)).slice(0, 3)];
  },
};
