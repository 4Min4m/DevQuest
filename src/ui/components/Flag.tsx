import { cx } from './cx';

/** The pole-and-pennant marker on the waypoint in progress (the logo's flag). */
export function FlagMarker({ className }: { className?: string }) {
  return (
    <svg className={cx('dq-flag', className)} viewBox="0 0 22 26" aria-hidden="true" focusable="false">
      <rect x="0" y="0" width="2.5" height="26" className="dq-flag__pole" />
      <path d="M2.5 0 L20 5.5 L2.5 11 Z" className="dq-flag__pennant" />
    </svg>
  );
}
