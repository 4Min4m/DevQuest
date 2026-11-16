import { useMemo, useState } from 'react';
import type { SimState } from '../../sim/state';
import type { ChartView } from '../../sim/views';
import { ago, axis, formatNumber } from './layout';

/** Categorical colours in a fixed order, validated for the dark panel surface (see the dataviz notes in README). */
const COLORS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c', '#9085e9', '#e66767'];
const RANGES: [label: string, seconds: number][] = [
  ['15m', 900],
  ['1h', 3600],
  ['6h', 21600],
];
const W = 640;
const H = 220;
const PAD = { left: 48, right: 12, top: 10, bottom: 22 };

interface Props {
  view: ChartView;
  state: SimState;
  /** Changes after every command, so the chart follows the simulated clock. */
  tick: number;
}

/** A PromQL line chart with a crosshair, a legend and a table of the latest values. */
export function Chart({ view, state, tick }: Props) {
  const suggestions = useMemo(() => view.suggestions(state), [view, state]);
  const [draft, setDraft] = useState(suggestions[0] ?? 'up');
  const [query, setQuery] = useState(draft);
  const [range, setRange] = useState(3600);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const data = useMemo(() => view.range(state, query, range), [view, state, query, range, tick]);

  const end = Math.floor(state.clock / 1000);
  const values = data.series.flatMap((s) => s.points.map((p) => p[1]));
  const y = axis(Math.min(0, ...values), Math.max(0, ...values));
  const px = (t: number) => PAD.left + ((t - (end - range)) / range) * (W - PAD.left - PAD.right);
  const py = (v: number) => H - PAD.bottom - ((v - y.lo) / (y.hi - y.lo || 1)) * (H - PAD.top - PAD.bottom);
  const times = data.series[0]?.points.map((p) => p[0]) ?? [];
  const nearest = hover === null || !times.length ? null : times.reduce((a, b) => (Math.abs(b - hover) < Math.abs(a - hover) ? b : a));
  const at = (points: [number, number][], t: number) => points.find((p) => p[0] === t)?.[1];

  return (
    <div className="chart">
      <form
        className="chart-controls"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(draft.trim());
        }}
      >
        <input aria-label="PromQL query" list="promql-suggestions" value={draft} onChange={(e) => setDraft(e.target.value)} spellCheck={false} />
        <datalist id="promql-suggestions">
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
        <button className="primary" type="submit">
          Run
        </button>
        <span className="chart-ranges" role="group" aria-label="Time range">
          {RANGES.map(([label, seconds]) => (
            <button key={label} type="button" className={range === seconds ? 'active' : ''} aria-pressed={range === seconds} onClick={() => setRange(seconds)}>
              {label}
            </button>
          ))}
        </span>
        <button type="button" aria-pressed={table} className={table ? 'active' : ''} onClick={() => setTable((t) => !t)}>
          Table
        </button>
      </form>
      {data.error ? (
        <p className="notice error">Query error: {data.error}</p>
      ) : !data.series.length ? (
        <p className="muted">No data for this query in the last {RANGES.find((r) => r[1] === range)?.[0]}.</p>
      ) : table ? (
        <table className="chart-table">
          <thead>
            <tr>
              <th>Series</th>
              <th>Latest</th>
              <th>Min</th>
              <th>Max</th>
            </tr>
          </thead>
          <tbody>
            {data.series.map((s) => {
              const vs = s.points.map((p) => p[1]);
              return (
                <tr key={s.label}>
                  <td>{s.label}</td>
                  <td>{formatNumber(vs[vs.length - 1])}</td>
                  <td>{formatNumber(Math.min(...vs))}</td>
                  <td>{formatNumber(Math.max(...vs))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="chart-plot"
            role="img"
            aria-label={`Line chart of ${query} over the last ${RANGES.find((r) => r[1] === range)?.[0]}`}
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              const x = ((e.clientX - box.left) / box.width) * W;
              setHover(end - range + ((x - PAD.left) / (W - PAD.left - PAD.right)) * range);
            }}
            onPointerLeave={() => setHover(null)}
          >
            {y.ticks.map((v) => (
              <g key={v}>
                <line x1={PAD.left} x2={W - PAD.right} y1={py(v)} y2={py(v)} className="chart-grid" />
                <text x={PAD.left - 6} y={py(v) + 3} textAnchor="end" className="chart-tick">
                  {formatNumber(v)}
                </text>
              </g>
            ))}
            {[0, 0.25, 0.5, 0.75, 1].map((f) => (
              <text key={f} x={PAD.left + f * (W - PAD.left - PAD.right)} y={H - 6} textAnchor={f === 0 ? 'start' : f === 1 ? 'end' : 'middle'} className="chart-tick">
                {ago(Math.round(range * (1 - f)))}
              </text>
            ))}
            {data.series.map((s, i) => (
              <polyline key={s.label} points={s.points.map((p) => `${px(p[0]).toFixed(1)},${py(p[1]).toFixed(1)}`).join(' ')} fill="none" stroke={COLORS[i]} strokeWidth={2} strokeLinejoin="round" />
            ))}
            {nearest !== null && (
              <g>
                <line x1={px(nearest)} x2={px(nearest)} y1={PAD.top} y2={H - PAD.bottom} className="chart-cross" />
                {data.series.map((s, i) => {
                  const v = at(s.points, nearest);
                  return v === undefined ? null : <circle key={s.label} cx={px(nearest)} cy={py(v)} r={4} fill={COLORS[i]} stroke="#0d1117" strokeWidth={2} />;
                })}
              </g>
            )}
          </svg>
          <ul className="chart-legend">
            {data.series.map((s, i) => {
              const v = nearest === null ? s.points[s.points.length - 1]?.[1] : at(s.points, nearest);
              return (
                <li key={s.label}>
                  <span className="swatch" style={{ background: COLORS[i] }} aria-hidden />
                  <span className="name">{s.label}</span>
                  <span className="value">{v === undefined ? '–' : formatNumber(v)}</span>
                </li>
              );
            })}
          </ul>
          <p className="muted chart-note">
            {nearest === null ? 'Latest values' : `Values ${ago(end - nearest)}`}
            {data.hidden > 0 && ` · ${data.hidden} more series not drawn (aggregate with sum by (...) to see fewer lines)`}
          </p>
        </>
      )}
    </div>
  );
}
