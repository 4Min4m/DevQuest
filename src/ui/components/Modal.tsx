import { KeyboardEvent, ReactNode, useEffect, useId, useRef } from 'react';
import { cx } from './cx';

/**
 * components.md §8, on the native <dialog> (showModal): the page behind is inert, so focus stays inside; Esc and a
 * click on the scrim close it; Tab wraps inside it (the native dialog would let it leave for the browser's own
 * controls); focus returns to whatever opened it. Under 768 px a dialog is a bottom sheet.
 * A `moment` (level-up, streak, badge) is an alertdialog that any key or tap skips and that closes itself after 4 s;
 * its own buttons and links still work (a tap or Enter on one does what it says, Tab moves between them).
 */
export const MOMENT_MS = 4000;

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keeps Tab inside the dialog: past the last control it wraps to the first, and back. */
function trapTab(e: KeyboardEvent<HTMLDialogElement>) {
  if (e.key !== 'Tab') return;
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
  if (!items.length) {
    e.preventDefault();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (e.shiftKey && (active === first || !e.currentTarget.contains(active))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || !e.currentTarget.contains(active))) {
    e.preventDefault();
    first.focus();
  }
}

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  kind?: 'dialog' | 'moment';
  /** Buttons along the bottom. */
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** A × button in the corner (dialogs whose actions don't include a way out, e.g. the share sheet). */
  closeButton?: boolean;
  /** Artwork above the title (moments). */
  art?: ReactNode;
}

const CONTROL = 'a[href], button, input, select, textarea, label';
const NOT_A_SKIP = new Set(['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);

/** Whether a key press skips a moment: not Tab or a modifier, and not Enter/Space on one of its own controls. */
export function skipsMoment(key: string, onControl: boolean): boolean {
  if (NOT_A_SKIP.has(key)) return false;
  return !(onControl && (key === 'Enter' || key === ' '));
}

export function Modal({ open, onClose, title, kind = 'dialog', actions, children, className, closeButton, art }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const titleId = useId();
  const bodyId = useId();
  const moment = kind === 'moment';

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      d.showModal();
    } else if (!open && d.open) {
      d.close();
      opener.current?.focus();
      opener.current = null;
    }
  }, [open]);

  // Closing on unmount too, so focus is never left on a removed element.
  useEffect(
    () => () => {
      if (ref.current?.open) opener.current?.focus();
    },
    [],
  );

  useEffect(() => {
    if (!open || !moment) return;
    const t = setTimeout(() => close.current(), MOMENT_MS);
    const skip = (e: globalThis.KeyboardEvent) => {
      const a = document.activeElement;
      if (!skipsMoment(e.key, !!a && !!ref.current?.contains(a) && a.matches(CONTROL))) return;
      // The key is spent on the moment: without this, Esc would also cancel the dialog under it (a share sheet).
      e.preventDefault();
      close.current();
    };
    window.addEventListener('keydown', skip);
    return () => {
      clearTimeout(t);
      window.removeEventListener('keydown', skip);
    };
  }, [open, moment]);

  return (
    <dialog
      ref={ref}
      role={moment ? 'alertdialog' : undefined}
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={children ? bodyId : undefined}
      className={cx('dq-modal', moment ? 'dq-modal--moment' : 'dq-modal--dialog', className)}
      onCancel={(e) => {
        // Esc: let React decide (the dialog closes when `open` becomes false).
        e.preventDefault();
        close.current();
      }}
      onKeyDown={trapTab}
      onClick={(e) => {
        const onControl = e.target instanceof Element && e.target !== e.currentTarget && !!e.target.closest(CONTROL);
        if ((moment && !onControl) || e.target === e.currentTarget) close.current();
      }}
    >
      <div className="dq-modal__inner">
        {!moment && <span className="dq-modal__handle" aria-hidden="true" />}
        {art}
        <div className="dq-modal__head">
          <h2 id={titleId} className="dq-modal__title">
            {title}
          </h2>
          {closeButton && !moment && (
            <button type="button" className="dq-modal__close" aria-label="Close" onClick={() => close.current()}>
              ×
            </button>
          )}
        </div>
        {children && (
          <div id={bodyId} className="dq-modal__body">
            {children}
          </div>
        )}
        {actions && <div className="dq-modal__actions">{actions}</div>}
        {moment && <p className="dq-modal__skip">Press any key or tap to continue</p>}
      </div>
    </dialog>
  );
}
