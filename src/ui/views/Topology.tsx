import type { Status, TopoSection } from '../../sim/views';
import { fit, layout, NODE_H, NODE_W } from './layout';

/** Status is never colour alone: each state has its own mark. */
const MARK: Record<Status, { symbol: string; label: string }> = {
  ok: { symbol: '●', label: 'healthy' },
  warn: { symbol: '▲', label: 'starting or degraded' },
  bad: { symbol: '✕', label: 'failing' },
  off: { symbol: '○', label: 'stopped' },
};

function Diagram({ section }: { section: TopoSection }) {
  const d = layout(section);
  return (
    <figure className="topo-section">
      <figcaption>{section.title}</figcaption>
      <div className="topo-scroll">
        <svg width={d.width} height={d.height} viewBox={`0 0 ${d.width} ${d.height}`} role="img" aria-label={`Diagram of ${section.title}`}>
          {d.columns.map((c) => (
            <text key={c.x} x={c.x} y={12} className="topo-col">
              {c.title}
            </text>
          ))}
          {d.paths.map((path, i) => (
            <path key={i} d={path} className={section.edges[i].dashed ? 'topo-edge dashed' : 'topo-edge'} />
          ))}
          {section.nodes.map((n) => {
            const p = d.nodes.get(n.id);
            if (!p) return null;
            const mark = n.status ? MARK[n.status] : null;
            return (
              <g key={n.id} transform={`translate(${p.x},${p.y})`} className={`topo-node ${n.status ?? 'plain'}`}>
                <title>{[n.kind, n.label, n.detail, mark?.label].filter(Boolean).join(' · ')}</title>
                <rect width={NODE_W} height={NODE_H} rx={12} />
                <text x={10} y={13} className="topo-kind">
                  {n.kind}
                </text>
                <text x={10} y={27} className="topo-label">
                  {fit(n.label, 22)}
                </text>
                {n.detail && (
                  <text x={10} y={40} className="topo-detail">
                    {fit(n.detail, 25)}
                  </text>
                )}
                {mark && (
                  <text x={NODE_W - 10} y={14} textAnchor="end" className="topo-mark">
                    {mark.symbol}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </figure>
  );
}

/** Layered diagrams of what exists right now (read-only). */
export function Topology({ sections }: { sections: TopoSection[] }) {
  const used = new Set(sections.flatMap((s) => s.nodes.map((n) => n.status)).filter((s): s is Status => !!s));
  return (
    <div className="topology">
      {sections.map((s) => (
        <Diagram key={s.title} section={s} />
      ))}
      {used.size > 0 && (
        <p className="topo-legend">
          {(Object.keys(MARK) as Status[])
            .filter((s) => used.has(s))
            .map((s) => (
              <span key={s} className={`topo-key ${s}`}>
                <span aria-hidden>{MARK[s].symbol}</span> {MARK[s].label}
              </span>
            ))}
          <span className="topo-key">hover a box for details</span>
        </p>
      )}
    </div>
  );
}
