import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

/** components.md §2. `interactive` cards are buttons (onClick) or links (href); a locked card is fogged and inert. */
export interface CardProps extends Omit<HTMLAttributes<HTMLElement>, 'onClick'> {
  as?: 'div' | 'section' | 'article' | 'li';
  selected?: boolean;
  locked?: boolean;
  /** Why it is locked, read out and shown as a tooltip ("Opens after Linux basics"). */
  lockedReason?: string;
  onClick?: () => void;
  href?: string;
  children: ReactNode;
}

export function cardClass({ interactive, selected, locked }: { interactive?: boolean; selected?: boolean; locked?: boolean }, extra?: string): string {
  return cx('dq-card', interactive && !locked && 'dq-card--interactive', selected && 'is-selected', locked && 'is-locked', extra);
}

export function Card({ as: Tag = 'div', selected, locked, lockedReason, onClick, href, className, children, ...rest }: CardProps) {
  const interactive = !!(onClick || href);
  const cls = cardClass({ interactive, selected, locked }, className);
  const reason = locked ? lockedReason : undefined;
  if (interactive && !locked) {
    const shared = { className: cls, 'aria-current': selected ? ('true' as const) : undefined, title: rest.title };
    return href ? (
      <a href={href} {...shared} onClick={onClick}>
        {children}
      </a>
    ) : (
      <button type="button" {...shared} aria-pressed={selected ?? undefined} onClick={onClick}>
        {children}
      </button>
    );
  }
  return (
    <Tag {...rest} className={cls} aria-disabled={locked || undefined} title={reason ?? rest.title}>
      {children}
      {reason && <span className="dq-visually-hidden"> ({reason})</span>}
    </Tag>
  );
}
