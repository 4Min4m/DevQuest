import { CSSProperties, KeyboardEvent, ReactNode, useEffect, useId, useRef, useState } from 'react';
import { cx } from './cx';
import type { IslandTone } from './Hud';
import { nextTab } from './Tabs';

/**
 * components.md §6: waypoints (one per lesson) on islands (one per track). The map screens (steps 123–124) place
 * them; these draw the states and own the keyboard: arrow keys move between waypoints in lesson order, Enter or a
 * click opens the popover, Esc closes it and returns the focus.
 */
export type WaypointState = 'locked' | 'available' | 'in-progress' | 'done';
export type IslandState = 'fog' | 'available' | 'exploring' | 'summit';

export const WAYPOINT_STATE_TEXT: Record<WaypointState, string> = { locked: 'locked', available: 'not started', 'in-progress': 'in progress', done: 'done' };
export const ISLAND_STATE_TEXT: Record<IslandState, string> = { fog: 'not reached yet', available: 'open', exploring: 'exploring', summit: 'summit reached' };

export interface WaypointItem {
  id: string;
  title: string;
  state: WaypointState;
  /** For a locked waypoint: the lesson that opens it. */
  opensAfter?: string;
  /** Where it sits on its island, in % of the island's box. */
  at?: { x: number; y: number };
}

export const waypointLabel = (w: WaypointItem) => `${w.title}, ${WAYPOINT_STATE_TEXT[w.state]}${w.state === 'locked' && w.opensAfter ? `. Opens after ${w.opensAfter}` : ''}`;

/** The pole-and-pennant marker on the waypoint in progress (the logo's flag). */
export function FlagMarker({ className }: { className?: string }) {
  return (
    <svg className={cx('dq-flag', className)} viewBox="0 0 22 26" aria-hidden="true" focusable="false">
      <rect x="0" y="0" width="2.5" height="26" className="dq-flag__pole" />
      <path d="M2.5 0 L20 5.5 L2.5 11 Z" className="dq-flag__pennant" />
    </svg>
  );
}

interface WaypointProps {
  item: WaypointItem;
  focusable: boolean;
  expanded: boolean;
  popoverId: string;
  onOpen: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLButtonElement>) => void;
  buttonRef: (el: HTMLButtonElement | null) => void;
}

function Waypoint({ item, focusable, expanded, popoverId, onOpen, onKeyDown, buttonRef }: WaypointProps) {
  const style: CSSProperties | undefined = item.at ? { left: `${item.at.x}%`, top: `${item.at.y}%` } : undefined;
  return (
    <button
      ref={buttonRef}
      type="button"
      className={cx('dq-waypoint', `is-${item.state}`, item.at && 'is-placed')}
      style={style}
      tabIndex={focusable ? 0 : -1}
      aria-label={waypointLabel(item)}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      aria-controls={expanded ? popoverId : undefined}
      title={item.state === 'locked' && item.opensAfter ? `Opens after ${item.opensAfter}` : item.title}
      onClick={onOpen}
      onKeyDown={onKeyDown}
    >
      <span className="dq-waypoint__dot" aria-hidden="true">
        {item.state === 'done' ? '✓' : ''}
      </span>
      {item.state === 'in-progress' && <FlagMarker className="dq-waypoint__flag" />}
    </button>
  );
}

export interface WaypointTrailProps {
  items: WaypointItem[];
  label: string;
  /** What the popover of a waypoint says (title, status, a Start/Continue button). */
  popover: (item: WaypointItem, close: () => void) => ReactNode;
  className?: string;
}

/** The waypoints of one island (or the whole map), in lesson order, with one tab stop and a popover. */
export function WaypointTrail({ items, label, popover, className }: WaypointTrailProps) {
  const [active, setActive] = useState(() => Math.max(0, items.findIndex((w) => w.state === 'in-progress')));
  const [open, setOpen] = useState<string | null>(null);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const popRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();
  const titleId = useId();
  const openIndex = items.findIndex((w) => w.id === open);

  const close = (refocus = true) => {
    if (refocus && openIndex >= 0) refs.current[openIndex]?.focus();
    setOpen(null);
  };

  useEffect(() => {
    if (open === null) return;
    popRef.current?.focus();
    const outside = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!popRef.current?.contains(t) && !refs.current.some((b) => b?.contains(t))) setOpen(null);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = nextTab(e.key, i, items.length);
    if (n === undefined) return;
    e.preventDefault();
    setActive(n);
    setOpen(null);
    refs.current[n]?.focus();
  };

  const item = openIndex >= 0 ? items[openIndex] : undefined;
  return (
    <div className={cx('dq-trail', items.some((w) => w.at) && 'is-placed', className)} role="group" aria-label={label}>
      {items.map((w, i) => (
        <Waypoint
          key={w.id}
          item={w}
          focusable={i === active}
          expanded={open === w.id}
          popoverId={popoverId}
          buttonRef={(el) => {
            refs.current[i] = el;
          }}
          onOpen={() => {
            setActive(i);
            setOpen(open === w.id ? null : w.id);
          }}
          onKeyDown={(e) => onKeyDown(e, i)}
        />
      ))}
      {item && (
        <div
          ref={popRef}
          id={popoverId}
          role="dialog"
          aria-labelledby={titleId}
          tabIndex={-1}
          className={cx('dq-map-popover dq-fade-in', item.at && item.at.y > 60 && 'is-above')}
          style={item.at ? { left: `${item.at.x}%`, top: `${item.at.y}%` } : undefined}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              close();
            }
          }}
        >
          <h3 id={titleId} className="dq-map-popover__title">
            {item.title}
          </h3>
          <p className="dq-map-popover__state">{item.state === 'locked' && item.opensAfter ? `Opens after ${item.opensAfter}` : WAYPOINT_STATE_TEXT[item.state]}</p>
          {popover(item, () => close())}
        </div>
      )}
    </div>
  );
}

export interface IslandProps {
  name: string;
  tone: IslandTone;
  state: IslandState;
  /** Which organic outline (--dq-island-shape-1…5). */
  shape?: 1 | 2 | 3 | 4 | 5;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

export const FOG_LIFT_MS = 600;

/** One island: fogged until reached; the fog lifts (600 ms dissolve) when it opens. */
export function Island({ name, tone, state, shape = 1, children, className, style }: IslandProps) {
  const prev = useRef(state);
  const [lifting, setLifting] = useState(false);
  useEffect(() => {
    if (prev.current === 'fog' && state !== 'fog') {
      setLifting(true);
      const t = setTimeout(() => setLifting(false), FOG_LIFT_MS);
      prev.current = state;
      return () => clearTimeout(t);
    }
    prev.current = state;
  }, [state]);
  return (
    <section
      className={cx('dq-island', `dq-island--${tone}`, `is-${state}`, lifting && 'is-lifting', className)}
      style={{ ...style, borderRadius: `var(--dq-island-shape-${shape})` }}
      aria-label={`${name}, ${ISLAND_STATE_TEXT[state]}`}
    >
      <h3 className="dq-island__name">
        {name}
        {state === 'summit' && <FlagMarker className="dq-island__flag" />}
      </h3>
      {children}
    </section>
  );
}
