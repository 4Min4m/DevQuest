import type { Panel } from '../../../../sim/grafana/types';
import { colorOf, DEFAULT_THRESHOLDS, formatValue, reduce, thresholdColor, type PanelData } from '../../../../sim/grafana/units';
import { LinePlot } from '../../../views/LinePlot';
import { panelKind } from './common';

interface Props {
  panel: Panel;
  data: PanelData | undefined;
  time: { fromMs: number; toMs: number };
  onEdit?: () => void;
  onRemove?: () => void;
}

/** One dashboard panel: header, then the visualization of its data (or the error Grafana shows). */
export function PanelView({ panel, data, time, onEdit, onRemove }: Props) {
  return (
    <section className="graf-panel" aria-label={panel.title || 'Panel'}>
      <header className="graf-panel-head">
        <h4 title={panel.description}>{panel.title || <span className="muted">No title</span>}</h4>
        {data?.error && (
          <span className="graf-panel-err" title={data.error} aria-label="Panel error">
            !
          </span>
        )}
        {onEdit && (
          <button type="button" className="graf-icon" onClick={onEdit} aria-label={`Edit panel ${panel.title}`}>
            ✎
          </button>
        )}
        {onRemove && (
          <button type="button" className="graf-icon" onClick={onRemove} aria-label={`Remove panel ${panel.title}`}>
            🗑
          </button>
        )}
      </header>
      <div className="graf-panel-body">
        <Visual panel={panel} data={data} time={time} />
      </div>
    </section>
  );
}

function Visual({ panel, data, time }: Omit<Props, 'onEdit' | 'onRemove'>) {
  const kind = panelKind(panel.type);
  if (kind === 'text') return <div className="graf-text">{String(panel.options?.content ?? '')}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  if (data.error) return <p className="graf-error">{data.error}</p>;
  const fc = panel.fieldConfig?.defaults ?? {};
  const fmt = (v: number | null) => formatValue(v, fc.unit, fc.decimals);
  const steps = fc.thresholds?.steps ?? DEFAULT_THRESHOLDS;
  if (kind === 'logs') {
    if (!data.logs?.length) return <p className="muted">No logs found.</p>;
    return (
      <ol className="graf-logs">
        {data.logs.slice(0, 200).map((l, i) => (
          <li key={i} className={/level=(error|err|fatal)|\bERROR\b/i.test(l.line) ? 'error' : /level=warn|\bWARN/i.test(l.line) ? 'warn' : ''}>
            <time>{new Date(l.t).toISOString().replace('T', ' ').slice(0, 19)}</time> <span>{l.line}</span>
          </li>
        ))}
      </ol>
    );
  }
  if (!data.series.length) return <p className="graf-nodata">No data</p>;
  const calc = panel.options?.reduceOptions?.calcs?.[0] ?? 'lastNotNull';
  const values = data.series.map((s) => ({ name: s.name, labels: s.labels, v: reduce(s.points, calc), points: s.points }));
  if (kind === 'timeseries') {
    const range = (time.toMs - time.fromMs) / 1000;
    return <LinePlot data={{ series: data.series.slice(0, 8).map((s) => ({ label: s.name, points: s.points })), hidden: Math.max(0, data.series.length - 8) }} end={time.toMs / 1000} range={range} label={`Graph of ${panel.title}`} format={(v) => fmt(v)} compact />;
  }
  if (kind === 'stat') {
    return (
      <div className="graf-stats">
        {values.map((s) => (
          <div key={s.name} className="graf-stat">
            {values.length > 1 && <span className="graf-stat-name">{s.name}</span>}
            <span className="graf-stat-value" style={{ color: thresholdColor(s.v, steps, fc.thresholds?.mode, fc.min, fc.max) }}>
              {fmt(s.v)}
            </span>
            <Sparkline points={s.points} color={thresholdColor(s.v, steps, fc.thresholds?.mode, fc.min, fc.max)} />
          </div>
        ))}
      </div>
    );
  }
  const auto = Math.max(...values.map((s) => s.v ?? 0));
  const min = fc.min ?? 0;
  const max = fc.max ?? (fc.unit === 'percent' ? 100 : fc.unit === 'percentunit' ? 1 : niceCeil(auto));
  if (kind === 'gauge') {
    return (
      <div className="graf-stats">
        {values.map((s) => (
          <Gauge key={s.name} name={values.length > 1 ? s.name : ''} v={s.v} min={min} max={max} text={fmt(s.v)} color={thresholdColor(s.v, steps, fc.thresholds?.mode, min, max)} steps={steps} mode={fc.thresholds?.mode} />
        ))}
      </div>
    );
  }
  if (kind === 'bargauge') {
    return (
      <ul className="graf-bars">
        {values.map((s) => {
          const f = s.v === null ? 0 : Math.max(0, Math.min(1, (s.v - min) / (max - min || 1)));
          const c = thresholdColor(s.v, steps, fc.thresholds?.mode, min, max);
          return (
            <li key={s.name}>
              <span className="graf-bar-name">{s.name}</span>
              <span className="graf-bar">
                <span style={{ width: `${f * 100}%`, background: c }} />
              </span>
              <span className="graf-bar-value" style={{ color: c }}>
                {fmt(s.v)}
              </span>
            </li>
          );
        })}
      </ul>
    );
  }
  // table: one row per series, a column per label, the reduced value last.
  const cols = [...new Set(values.flatMap((s) => Object.keys(s.labels).filter((k) => k !== '__name__')))].sort();
  return (
    <table className="webapp-table graf-table">
      <thead>
        <tr>
          {cols.map((c) => (
            <th key={c}>{c}</th>
          ))}
          <th className="num">Value</th>
        </tr>
      </thead>
      <tbody>
        {values.map((s) => (
          <tr key={s.name}>
            {cols.map((c) => (
              <td key={c}>{s.labels[c] ?? ''}</td>
            ))}
            <td className="num">{fmt(s.v)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function niceCeil(x: number): number {
  if (x <= 0) return 100;
  const p = 10 ** Math.floor(Math.log10(x));
  return [1, 2, 5, 10].map((m) => m * p).find((n) => n >= x) ?? 10 * p;
}

function Sparkline({ points, color }: { points: [number, number][]; color: string }) {
  if (points.length < 2) return null;
  const vs = points.map((p) => p[1]);
  const lo = Math.min(...vs);
  const hi = Math.max(...vs);
  const t0 = points[0][0];
  const t1 = points[points.length - 1][0];
  const d = points.map(([t, v]) => `${(((t - t0) / (t1 - t0 || 1)) * 100).toFixed(1)},${(28 - ((v - lo) / (hi - lo || 1)) * 26).toFixed(1)}`).join(' ');
  return (
    <svg className="graf-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden>
      <polyline points={d} fill="none" stroke={color} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function arc(f0: number, f1: number, r: number): string {
  const pt = (f: number) => {
    const a = Math.PI * (1 - f);
    return `${(60 + r * Math.cos(a)).toFixed(2)} ${(60 - r * Math.sin(a)).toFixed(2)}`;
  };
  return `M ${pt(f0)} A ${r} ${r} 0 ${f1 - f0 > 0.5 ? 1 : 0} 1 ${pt(f1)}`;
}

function Gauge({ name, v, min, max, text, color, steps, mode }: { name: string; v: number | null; min: number; max: number; text: string; color: string; steps: { color: string; value: number | null }[]; mode?: 'absolute' | 'percentage' }) {
  const frac = (x: number) => Math.max(0, Math.min(1, (x - min) / (max - min || 1)));
  const f = v === null ? 0 : frac(v);
  const bands = steps.map((s, i) => {
    const from = s.value === null ? 0 : mode === 'percentage' ? s.value / 100 : frac(s.value);
    const nx = steps[i + 1];
    const to = nx ? (nx.value === null ? 0 : mode === 'percentage' ? nx.value / 100 : frac(nx.value)) : 1;
    return { from, to, color: colorOf(s.color) };
  });
  return (
    <figure className="graf-gauge">
      <svg viewBox="0 0 120 70" role="img" aria-label={`${name || 'value'} ${text}`}>
        {bands.map((b, i) => (b.to > b.from ? <path key={i} d={arc(b.from, b.to, 52)} stroke={b.color} strokeWidth={3} fill="none" /> : null))}
        <path d={arc(0, 1, 42)} stroke="rgba(204,204,220,0.12)" strokeWidth={12} fill="none" />
        {f > 0 && <path d={arc(0, Math.max(0.001, f), 42)} stroke={color} strokeWidth={12} fill="none" />}
        <text x={60} y={60} textAnchor="middle" fill={color} fontSize={14} fontWeight={600}>
          {text}
        </text>
      </svg>
      {name && <figcaption>{name}</figcaption>}
    </figure>
  );
}
