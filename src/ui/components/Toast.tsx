import { useSyncExternalStore } from 'react';
import { cx } from './cx';
import { DEFAULT_ICON, Toast, toasts as appToasts, ToastStore } from './toasts';

/** One toast (components.md §7). Also used on its own, static, in the component gallery. */
export function ToastView({ toast, store }: { toast: Toast; store?: ToastStore }) {
  return (
    <div
      role="status"
      className={cx('dq-toast', `dq-toast--${toast.variant}`, toast.leaving ? 'is-leaving' : 'dq-toast-enter')}
      onPointerEnter={() => store?.pause(toast.id)}
      onPointerLeave={() => store?.resume(toast.id)}
      onFocus={() => store?.pause(toast.id)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) store?.resume(toast.id);
      }}
    >
      <span className="dq-toast__icon" aria-hidden="true">
        {toast.icon ?? DEFAULT_ICON[toast.variant]}
      </span>
      <div className="dq-toast__text">
        <strong className="dq-toast__title">{toast.title}</strong>
        {toast.body && <span className="dq-toast__body">{toast.body}</span>}
      </div>
      {toast.action && (
        <button
          type="button"
          className="dq-btn dq-btn--secondary dq-btn--sm"
          onClick={() => {
            toast.action!.onClick();
            store?.dismiss(toast.id);
          }}
        >
          {toast.action.label}
        </button>
      )}
      {store && (
        <button type="button" className="dq-toast__close" aria-label="Dismiss" onClick={() => store.dismiss(toast.id)}>
          ×
        </button>
      )}
    </div>
  );
}

/** Where toasts appear: bottom-left on a desktop, a bottom sheet on a phone. Rendered once. */
export function ToastRegion({ store = appToasts }: { store?: ToastStore }) {
  const list = useSyncExternalStore(store.subscribe, store.list, store.list);
  return (
    <section className="dq-toasts" aria-label="Notifications">
      {list.map((t) => (
        <ToastView key={t.id} toast={t} store={store} />
      ))}
    </section>
  );
}
