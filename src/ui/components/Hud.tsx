import { useEffect, useRef, useState } from 'react';
import { cx } from './cx';
import type { Tone } from './Button';

/**
 * components.md §11: the boss-fight HUD, a bar in the island's fill colour: boss name, hearts, the objective bar
 * and an optional timer. A lost heart pops and fades (300 ms; reduced motion: colour only). Hearts only drop on
 * harmful actions; that rule is the game's, this only draws them.
 */
export type IslandTone = Exclude<Tone, 'warning'>;

export const heartsLabel = (left: number, total: number) => `${left} of ${total} heart${total === 1 ? '' : 's'} left`;

/** m:ss, or h:mm:ss past an hour; negative counts as zero. */
export function formatTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function HudHearts({ left, total }: { left: number; total: number }) {
  // The heart just lost plays the loss animation once.
  const prev = useRef(left);
  const [lost, setLost] = useState<number | null>(null);
  useEffect(() => {
    if (left < prev.current) setLost(left);
    prev.current = left;
  }, [left]);
  return (
    <span className="dq-hud__hearts" role="img" aria-label={heartsLabel(left, total)}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={cx('dq-heart', i >= left && 'is-lost', i === lost && 'is-losing')} onAnimationEnd={() => setLost(null)}>
          ♥
        </span>
      ))}
    </span>
  );
}

export interface HudProps {
  boss: string;
  tone: IslandTone;
  hearts: { left: number; total: number };
  /** The objective or severity bar: "Error rate 6.2% → <1%" at 38 % done. */
  objective?: { label: string; progress: number; text: string };
  /** Seconds on the optional timer: left, or spent when `elapsed`. */
  timer?: number;
  elapsed?: boolean;
}

export function Hud({ boss, tone, hearts, objective, timer, elapsed }: HudProps) {
  const pct = objective ? Math.round(Math.min(1, Math.max(0, objective.progress)) * 100) : 0;
  return (
    <div className={cx('dq-hud', `dq-island--${tone}`)} role="group" aria-label={`Boss fight: ${boss}`}>
      <b className="dq-hud__boss">{boss}</b>
      <HudHearts {...hearts} />
      {objective && (
        <div className="dq-hud__objective">
          <span className="dq-hud__objective-label">{objective.label}</span>
          <span className="dq-hud__bar" role="progressbar" aria-label={objective.label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-valuetext={objective.text}>
            <i className="dq-hud__fill dq-progress" style={{ width: `${pct}%` }} />
          </span>
          <span className="dq-hud__objective-text">{objective.text}</span>
        </div>
      )}
      {timer !== undefined && (
        <span className="dq-hud__timer" role="timer" aria-label={`${formatTimer(timer)} ${elapsed ? 'elapsed' : 'left'}`}>
          {formatTimer(timer)}
        </span>
      )}
    </div>
  );
}
