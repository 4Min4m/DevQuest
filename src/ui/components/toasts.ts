/**
 * The toast queue (components.md §7), kept outside React so any code can show one. A toast without an action
 * dismisses itself after 6 s; the timer pauses while the pointer or the focus is on it and resumes with the time left.
 */
export type ToastVariant = 'info' | 'success' | 'share' | 'offline';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastInput {
  variant: ToastVariant;
  title: string;
  body?: string;
  /** A glyph for the 44 px icon tile; each variant has a default. */
  icon?: string;
  action?: ToastAction;
}

export interface Toast extends ToastInput {
  id: number;
  /** Playing its exit animation; removed after EXIT_MS. */
  leaving: boolean;
}

export const AUTO_DISMISS_MS = 6000;
export const EXIT_MS = 150;
export const DEFAULT_ICON: Record<ToastVariant, string> = { info: '✓', success: '★', share: '↗', offline: '≈' };

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const browserClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface ToastStore {
  list(): Toast[];
  show(t: ToastInput): number;
  dismiss(id: number): void;
  pause(id: number): void;
  resume(id: number): void;
  subscribe(fn: () => void): () => void;
}

interface Timer {
  handle?: unknown;
  startedAt: number;
  left: number;
}

export function createToastStore(clock: Clock = browserClock): ToastStore {
  let toasts: Toast[] = [];
  let seq = 0;
  const timers = new Map<number, Timer>();
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((l) => l());
  const start = (id: number, ms: number) => {
    timers.set(id, { startedAt: clock.now(), left: ms, handle: clock.setTimeout(() => store.dismiss(id), ms) });
  };
  const store: ToastStore = {
    list: () => toasts,
    show(t) {
      const id = ++seq;
      toasts = [...toasts, { ...t, id, leaving: false }];
      if (!t.action) start(id, AUTO_DISMISS_MS);
      emit();
      return id;
    },
    dismiss(id) {
      const t = toasts.find((x) => x.id === id);
      if (!t || t.leaving) return;
      const timer = timers.get(id);
      if (timer?.handle !== undefined) clock.clearTimeout(timer.handle);
      timers.delete(id);
      toasts = toasts.map((x) => (x.id === id ? { ...x, leaving: true } : x));
      emit();
      clock.setTimeout(() => {
        toasts = toasts.filter((x) => x.id !== id);
        emit();
      }, EXIT_MS);
    },
    pause(id) {
      const timer = timers.get(id);
      if (!timer || timer.handle === undefined) return;
      clock.clearTimeout(timer.handle);
      timers.set(id, { startedAt: timer.startedAt, left: Math.max(0, timer.left - (clock.now() - timer.startedAt)) });
    },
    resume(id) {
      const timer = timers.get(id);
      if (!timer || timer.handle !== undefined) return;
      start(id, timer.left);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return store;
}

/** The app's one queue. */
export const toasts = createToastStore();
export const showToast = (t: ToastInput) => toasts.show(t);
