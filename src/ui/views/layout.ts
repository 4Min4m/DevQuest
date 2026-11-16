/** Geometry for the views: a layered left-to-right diagram and the scales of a line chart. Pure, so it is tested. */
import type { TopoSection } from '../../sim/views';

export const NODE_W = 168;
export const NODE_H = 46;
const COL_GAP = 56;
const ROW_GAP = 10;
const HEAD = 22;

export interface Placed {
  id: string;
  x: number;
  y: number;
}

export interface Diagram {
  width: number;
  height: number;
  /** Heading of each used column: its text and x position. */
  columns: { title: string; x: number }[];
  nodes: Map<string, Placed>;
  /** SVG path data per edge, in the order of `section.edges`. */
  paths: string[];
}

/** Columns by layer; within a column, nodes sit near the nodes they connect to in the column before. */
export function layout(section: TopoSection): Diagram {
  const layers = [...new Set(section.nodes.map((n) => n.layer))].sort((a, b) => a - b);
  const nodes = new Map<string, Placed>();
  const row = new Map<string, number>();
  let height = 0;
  layers.forEach((layer, col) => {
    const members = section.nodes.filter((n) => n.layer === layer);
    // Average row of already placed neighbours; nodes without any keep their given order at the end.
    const weight = (id: string, i: number): number => {
      const rows = section.edges
        .map((e) => (e.from === id ? e.to : e.to === id ? e.from : null))
        .filter((o): o is string => o !== null && row.has(o))
        .map((o) => row.get(o) as number);
      return rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : 1000 + i;
    };
    const ordered = members.map((n, i) => ({ n, w: weight(n.id, i), i })).sort((a, b) => a.w - b.w || a.i - b.i);
    ordered.forEach(({ n }, r) => {
      row.set(n.id, r);
      nodes.set(n.id, { id: n.id, x: col * (NODE_W + COL_GAP), y: HEAD + r * (NODE_H + ROW_GAP) });
    });
    height = Math.max(height, HEAD + ordered.length * (NODE_H + ROW_GAP) - ROW_GAP);
  });
  const paths = section.edges.map((e) => {
    let a = nodes.get(e.from) as Placed;
    let b = nodes.get(e.to) as Placed;
    if (a.x > b.x) [a, b] = [b, a];
    const [x1, y1, x2, y2] = [a.x + NODE_W, a.y + NODE_H / 2, b.x, b.y + NODE_H / 2];
    const mid = (x1 + x2) / 2;
    return `M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`;
  });
  return {
    width: Math.max(1, layers.length) * (NODE_W + COL_GAP) - COL_GAP,
    height,
    columns: layers.map((layer, col) => ({ title: section.layers[layer] ?? '', x: col * (NODE_W + COL_GAP) })),
    nodes,
    paths,
  };
}

/** Shorten text to fit a node, keeping the end of long names visible (`web-7d9f…x2k4q`). */
export function fit(text: string, max: number): string {
  if (text.length <= max) return text;
  const tail = Math.floor(max / 3);
  return `${text.slice(0, max - tail - 1)}…${text.slice(-tail)}`;
}

/** A round upper bound for an axis and its tick values (always starting at zero for non-negative data). */
export function axis(min: number, max: number, ticks = 4): { lo: number; hi: number; ticks: number[] } {
  const lo = min < 0 ? min : 0;
  const span = max - lo || Math.abs(max) || 1;
  const raw = span / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const start = Math.floor(lo / step) * step;
  const out: number[] = [];
  const top = lo + span;
  for (let v = start; v < top + step * 0.999; v += step) out.push(Number(v.toPrecision(12)));
  return { lo: out[0], hi: out[out.length - 1], ticks: out };
}

/** Compact number for axis labels and tooltips: 1234567 → 1.23M, 0.00042 → 0.00042. */
export function formatNumber(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1e9) return `${Number((v / 1e9).toPrecision(3))}G`;
  if (abs >= 1e6) return `${Number((v / 1e6).toPrecision(3))}M`;
  if (abs >= 1e4) return `${Number((v / 1e3).toPrecision(3))}k`;
  if (abs === 0) return '0';
  return String(Number(v.toPrecision(abs < 1 ? 2 : 4)));
}

/** "-45m", "-2h", "now": how far before the end of the chart a time is. */
export function ago(seconds: number): string {
  if (seconds <= 0) return 'now';
  if (seconds % 3600 === 0) return `-${seconds / 3600}h`;
  return seconds >= 60 ? `-${Math.round(seconds / 60)}m` : `-${seconds}s`;
}
