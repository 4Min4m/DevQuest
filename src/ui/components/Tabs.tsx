import { KeyboardEvent, useRef } from 'react';
import { cx } from './cx';

/** components.md §3: segmented tabs. The console's tabs select in the info colour. */
export interface TabItem<T extends string> {
  id: T;
  label: string;
  /** Something changed behind this tab since it was last seen: an info dot. */
  updated?: boolean;
}

export interface TabsProps<T extends string> {
  items: TabItem<T>[];
  value: T;
  onChange: (id: T) => void;
  /** Read out for the tab list. */
  label: string;
  tone?: 'primary' | 'console';
  size?: 'md' | 'sm';
  /** Tab i controls the element `${idPrefix}-panel-${id}` and is `${idPrefix}-tab-${id}`. */
  idPrefix?: string;
  className?: string;
}

/** The tab a key moves to, or undefined for keys the tab list does not handle. Arrows wrap; Home/End jump. */
export function nextTab(key: string, index: number, count: number): number | undefined {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (index + 1) % count;
    case 'ArrowLeft':
    case 'ArrowUp':
      return (index - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return undefined;
  }
}

export function Tabs<T extends string>({ items, value, onChange, label, tone = 'primary', size = 'md', idPrefix, className }: TabsProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const n = nextTab(e.key, i, items.length);
    if (n === undefined) return;
    e.preventDefault();
    onChange(items[n].id);
    refs.current[n]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label={label}
      className={cx('dq-tabs', `dq-tabs--${tone}`, `dq-tabs--${size}`, className)}
      style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
    >
      {items.map((t, i) => {
        const selected = t.id === value;
        return (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={idPrefix ? `${idPrefix}-tab-${t.id}` : undefined}
            aria-controls={idPrefix ? `${idPrefix}-panel-${t.id}` : undefined}
            aria-selected={selected}
            // With nothing selected (a closed panel), the first tab takes the focus stop.
            tabIndex={selected || (i === 0 && !items.some((x) => x.id === value)) ? 0 : -1}
            className={cx('dq-tab', selected && 'is-selected')}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {t.label}
            {t.updated && !selected && (
              <>
                <span className="dq-tab__dot" aria-hidden="true" />
                <span className="dq-visually-hidden"> (updated)</span>
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
