import { useState } from 'react';
import type { ChartData } from '../../sim/views';
import { ago, axis, formatNumber } from './layout';

/** Categorical colours in a fixed order, validated for the dark panel surface (see the dataviz notes in README). */
export const COLORS = ['#3987e5', '#d95926', '#199e70', '#c98500', '#d55181', '#0ca30c', '#9085e9', '#e66767'];
/** Canvas size: the full chart, and a smaller one for dashboard panels so its labels stay readable. */
const FULL = { W: 640, H: 220, PAD: { left: 48, right: 12, top: 10, bottom: 22 } };
const COMPACT = { W: 400, H: 170, PAD: { left: 64, right: 8, top: 8, bottom: 20 } };

interface Props {
  data: ChartData;
  /** Last point in time (seconds) and how far back the chart goes. */
  end: number;
  range: number;
  /** What the chart shows, for screen readers. */
  label: string;
  /** How values print on the axis and in the legend (a unit, like Grafana's). */
  format?: (v: number) => string;
  /** Inside a dashboard panel: no footnote. */
  compact?: boolean;
}

/** Line chart with a crosshair and a legend of the values under it (the Chart view, Prometheus's Graph tab). */
export function LinePlot({ data, end, range, label, format = formatNumber, compact = false }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const { W, H, PAD } = compact ? COMPACT : FULL;
  const values = data.series.flatMap((s) => s.points.map((p) => p[1]));
  const y = axis(Math.min(0, ...values), Math.max(0, ...values));
  const px = (t: number) => PAD.left + ((t - (end - range)) / range) * (W - PAD.left - PAD.right);
  const py = (v: number) => H - PAD.bottom - ((v - y.lo) / (y.hi - y.lo || 1)) * (H - PAD.top - PAD.bottom);
  const times = data.series[0]?.points.map((p) => p[0]) ?? [];
  const nearest = hover === null || !times.length ? null : times.reduce((a, b) => (Math.abs(b - hover) < Math.abs(a - hover) ? b : a));
  const at = (points: [number, number][], t: number) => points.find((p) => p[0] === t)?.[1];
  return (
    <>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="chart-plot"
        role="img"
        aria-label={label}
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
              {format(v)}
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
              <span className="value">{v === undefined ? '–' : format(v)}</span>
            </li>
          );
        })}
      </ul>
      {!compact && (
      <p className="muted chart-note">
        {nearest === null ? 'Latest values' : `Values ${ago(end - nearest)}`}
        {data.hidden > 0 && ` · ${data.hidden} more series not drawn (aggregate with sum by (...) to see fewer lines)`}
      </p>
      )}
    </>
  );
}
