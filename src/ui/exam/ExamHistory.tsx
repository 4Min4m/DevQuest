import { trend, type ExamRecord } from '../../game/exams';
import './exam.css';

/** A small line of the latest scores with the pass mark, and the change since the previous attempt. */
export function ExamHistory({ record, passPercent }: { record: ExamRecord | undefined; passPercent: number }) {
  const h = record?.history ?? [];
  if (h.length < 2) return null;
  const w = 160;
  const hgt = 44;
  // Scale to the scores and the pass mark (with some room), so small changes stay visible.
  const values = [...h.map((a) => a.percent), passPercent];
  const lo = Math.max(0, Math.min(...values) - 5);
  const hi = Math.min(100, Math.max(...values) + 5);
  const x = (i: number) => (i / (h.length - 1)) * (w - 8) + 4;
  const y = (p: number) => hgt - 4 - ((p - lo) / Math.max(1, hi - lo)) * (hgt - 8);
  const change = trend(record)!;
  const label = `Scores of the last ${h.length} attempts: ${h.map((a) => `${a.percent}%`).join(', ')}`;
  return (
    <div className="exam-history">
      <svg width={w} height={hgt} viewBox={`0 0 ${w} ${hgt}`} role="img" aria-label={label}>
        <line x1={0} x2={w} y1={y(passPercent)} y2={y(passPercent)} className="exam-history-pass" />
        <polyline points={h.map((a, i) => `${x(i)},${y(a.percent)}`).join(' ')} className="exam-history-line" />
        {h.map((a, i) => (
          <circle key={i} cx={x(i)} cy={y(a.percent)} r={2.5} className={a.passed ? 'exam-history-pass-dot' : 'exam-history-dot'}>
            <title>{`${new Date(a.at).toLocaleDateString()}: ${a.percent}%${a.passed ? ' (passed)' : ''}`}</title>
          </circle>
        ))}
      </svg>
      <span className={change > 0 ? 'exam-trend up' : change < 0 ? 'exam-trend down' : 'exam-trend'}>
        {change > 0 ? `▲ +${change}` : change < 0 ? `▼ ${change}` : '= 0'} vs previous
      </span>
    </div>
  );
}
