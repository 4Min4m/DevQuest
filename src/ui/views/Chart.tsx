import { useMemo, useState } from 'react';
import type { SimState } from '../../sim/state';
import type { ChartView } from '../../sim/views';
import { formatNumber } from './layout';
import { LinePlot } from './LinePlot';

const RANGES: [label: string, seconds: number][] = [
  ['15m', 900],
  ['1h', 3600],
  ['6h', 21600],
];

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
  const [table, setTable] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const data = useMemo(() => view.range(state, query, range), [view, state, query, range, tick]);

  const end = Math.floor(state.clock / 1000);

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
        <LinePlot data={data} end={end} range={range} label={`Line chart of ${query} over the last ${RANGES.find((r) => r[1] === range)?.[0]}`} />
      )}
    </div>
  );
}
