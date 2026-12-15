import { Fragment, useMemo, useState } from 'react';
import type { LogsVolume } from '../../../../sim/grafana/loki';
import { dedupRows, filterQuery, parseFields, rowLevel, type Dedup, type LogLevel } from '../../../../sim/grafana/logrows';
import type { LogRow } from '../../../../sim/grafana/units';

/** Grafana's level colours (logs volume bars and the bar at the start of each row). */
/** Level colours from the design tokens (the theme decides the shade). */
export const LEVEL_COLORS: Record<LogLevel, string> = {
  critical: 'var(--dq-island-ml)',
  error: 'var(--dq-danger)',
  warning: 'var(--dq-warning)',
  info: 'var(--dq-success)',
  debug: 'var(--dq-info)',
  trace: 'var(--dq-text-2)',
  unknown: 'var(--dq-text-muted)',
};

const stamp = (t: number) => {
  const d = new Date(t);
  return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 23)}`;
};

/** "Logs volume": the counts per level in each bucket over the whole range, stacked. */
export function VolumeChart({ v, from, to }: { v: LogsVolume; from: number; to: number }) {
  if (v.error) return <p className="graf-error">Failed to load log volume for this query: {v.error}</p>;
  if (!v.total) return <p className="muted">No logs volume available</p>;
  const buckets = new Map<number, { level: string; n: number }[]>();
  for (const s of v.levels) for (const [t, n] of s.points) if (n > 0) (buckets.get(t) ?? buckets.set(t, []).get(t)!).push({ level: s.level, n });
  const max = Math.max(...[...buckets.values()].map((b) => b.reduce((a, x) => a + x.n, 0)));
  const span = to - from || 1;
  const w = Math.max(0.4, ((v.step * 1000) / span) * 100 * 0.8);
  return (
    <figure className="graf-volume">
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={`Logs volume: ${v.total} lines, ${v.levels.map((l) => `${l.level} ${l.points.reduce((a, p) => a + p[1], 0)}`).join(', ')}`}>
        {[...buckets.entries()].map(([t, parts]) => {
          const x = ((t * 1000 - v.step * 1000 - from) / span) * 100;
          let y = 40;
          return parts.map((p) => {
            const h = (p.n / max) * 38;
            y -= h;
            return <rect key={`${t}-${p.level}`} x={x} y={y} width={w} height={h} fill={LEVEL_COLORS[p.level as LogLevel] ?? LEVEL_COLORS.unknown}><title>{`${stamp(t * 1000)} ${p.level}: ${p.n}`}</title></rect>;
          });
        })}
      </svg>
      <figcaption>
        {v.levels.map((l) => (
          <span key={l.level} className="graf-legend">
            <i style={{ background: LEVEL_COLORS[l.level as LogLevel] }} /> {l.level}
          </span>
        ))}
        <span className="muted"> · {v.total} lines in range, {v.step}s buckets</span>
      </figcaption>
    </figure>
  );
}

type Opts = { time: boolean; unique: boolean; wrap: boolean; pretty: boolean; dedup: Dedup; oldest: boolean };

/** The lines of a log query, with Grafana's display options and each row's details. */
export function LogsView({ logs, lineLimit, expr, run }: { logs: LogRow[]; lineLimit?: number; expr: string; run: (expr: string) => void }) {
  const [o, setO] = useState<Opts>({ time: true, unique: false, wrap: true, pretty: false, dedup: 'none', oldest: false });
  const [open, setOpen] = useState<number | null>(null);
  const common = useMemo(() => {
    if (!logs.length) return {} as Record<string, string>;
    return Object.fromEntries(Object.entries(logs[0].labels).filter(([k, v]) => logs.every((l) => l.labels[k] === v)));
  }, [logs]);
  const rows = useMemo(() => dedupRows(o.oldest ? [...logs].reverse() : logs, o.dedup), [logs, o.oldest, o.dedup]);
  const set = (patch: Partial<Opts>) => setO({ ...o, ...patch });
  const toggle = (k: 'time' | 'unique' | 'wrap' | 'pretty', label: string) => (
    <label className="graf-switch">
      <input type="checkbox" checked={o[k]} onChange={(e) => set({ [k]: e.target.checked })} /> {label}
    </label>
  );
  const hidden = logs.length - rows.length;
  return (
    <section className="graf-panel graf-explore-logs">
      <header className="graf-panel-head">
        <h4>Logs</h4>
        <span className="muted">
          {logs.length} lines{hidden > 0 ? ` · ${hidden} duplicates hidden` : ''}
        </span>
      </header>
      <div className="graf-logopts">
        {toggle('time', 'Time')}
        {toggle('unique', 'Unique labels')}
        {toggle('wrap', 'Wrap lines')}
        {toggle('pretty', 'Prettify JSON')}
        <label>
          Dedup{' '}
          <select aria-label="Dedup" value={o.dedup} onChange={(e) => set({ dedup: e.target.value as Dedup })}>
            <option value="none">None</option>
            <option value="exact">Exact</option>
            <option value="numbers">Numbers</option>
            <option value="signature">Signature</option>
          </select>
        </label>
        <label>
          Display results{' '}
          <select aria-label="Display results" value={o.oldest ? 'oldest' : 'newest'} onChange={(e) => set({ oldest: e.target.value === 'oldest' })}>
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </label>
      </div>
      {lineLimit !== undefined && logs.length >= lineLimit && (
        <p className="graf-alert warning" role="status">
          Line limit of {lineLimit} reached: only the {o.oldest ? 'first' : 'latest'} {lineLimit} lines in the range are shown. Narrow the query or the time range to see the rest; the logs volume above counts them all.
        </p>
      )}
      {Object.keys(common).length > 0 && (
        <p className="graf-common">
          Common labels: <span className="mono">{Object.entries(common).map(([k, v]) => `${k}=${v}`).join(' ')}</span>
        </p>
      )}
      {!rows.length ? (
        <p className="muted">No logs found.</p>
      ) : (
        <ol className={`graf-logs graf-logrows${o.wrap ? '' : ' nowrap'}`}>
          {rows.map((r, i) => {
            const level = rowLevel(r.labels, r.line);
            const unique = Object.entries(r.labels).filter(([k]) => !(k in common));
            let line = r.line;
            if (o.pretty && r.line.trim().startsWith('{')) {
              try {
                line = JSON.stringify(JSON.parse(r.line), null, 2);
              } catch {
                /* not JSON */
              }
            }
            return (
              <Fragment key={i}>
                <li style={{ borderColor: LEVEL_COLORS[level] }} className={open === i ? 'open' : ''}>
                  <button type="button" className="graf-logrow" aria-expanded={open === i} aria-label={`Log line ${i + 1}, level ${level}`} onClick={() => setOpen(open === i ? null : i)}>
                    {r.dupes > 0 && <span className="graf-dupes">{r.dupes + 1}x</span>}
                    {o.time && <time>{stamp(r.t)}</time>}
                    {o.unique && unique.length > 0 && <span className="graf-ulabels">{unique.map(([k, v]) => `${k}=${v}`).join(' ')}</span>}
                    <span className={o.pretty && line !== r.line ? 'pre' : ''}>{line}</span>
                  </button>
                </li>
                {open === i && <LogDetails row={r} level={level} expr={expr} run={run} />}
              </Fragment>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function LogDetails({ row, level, expr, run }: { row: LogRow; level: LogLevel; expr: string; run: (expr: string) => void }) {
  const types = row.labelTypes;
  const typeOf = (k: string) => types?.[k] ?? 'I';
  const parsed = parseFields(row.line);
  const fields = parsed ? Object.entries(parsed.fields).filter(([k]) => !(k in row.labels)) : [];
  const groups: [title: string, entries: [string, string][], kind?: 'json' | 'logfmt' | 'label'][] = [
    ['Indexed labels', Object.entries(row.labels).filter(([k]) => typeOf(k) === 'I')],
    ['Parsed fields', Object.entries(row.labels).filter(([k]) => typeOf(k) === 'P'), 'label'],
    ['Structured metadata', Object.entries(row.labels).filter(([k]) => typeOf(k) === 'S'), 'label'],
    [`Detected fields${parsed ? ` (${parsed.parser})` : ''}`, fields, parsed?.parser],
  ];
  const line = (k: string, v: string, kind?: 'json' | 'logfmt' | 'label') => (
    <tr key={k}>
      <td className="graf-filterbtns">
        <button type="button" title="Filter for value" aria-label={`Filter for value ${k}=${v}`} onClick={() => run(filterQuery(expr, k, v, '=', kind))}>
          🔍+
        </button>
        <button type="button" title="Filter out value" aria-label={`Filter out value ${k}=${v}`} onClick={() => run(filterQuery(expr, k, v, '!=', kind))}>
          🔍−
        </button>
      </td>
      <th className="mono">{k}</th>
      <td className="mono">{v}</td>
    </tr>
  );
  return (
    <li className="graf-logdetails">
      <table>
        <tbody>
          {groups
            .filter(([, entries]) => entries.length)
            .map(([title, entries, kind]) => (
              <Fragment key={title}>
                <tr>
                  <th colSpan={3}>{title}</th>
                </tr>
                {entries.map(([k, v]) => line(k, v, kind))}
              </Fragment>
            ))}
          <tr>
            <th colSpan={3}>
              Level <span className="mono" style={{ color: LEVEL_COLORS[level] }}>{level}</span>
            </th>
          </tr>
        </tbody>
      </table>
    </li>
  );
}
