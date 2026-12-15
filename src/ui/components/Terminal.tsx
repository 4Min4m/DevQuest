import { FormEvent, ReactNode, useEffect, useRef, useState } from 'react';
import { reducedMotion } from '../design/theme';
import { Button } from './Button';
import { cx } from './cx';

/**
 * components.md §4: the terminal's frame and its static parts. The live terminal stays xterm.js (TerminalPane);
 * these wrap it (frame, header, SIMULATED badge, key bar, coach note, success and crash states) and draw static
 * terminals (landing page, boot log, boss HUD). The terminal is dark in both themes (terminal tokens, C3).
 */
export type LineKind = 'command' | 'output' | 'ok' | 'error' | 'system';
export interface TerminalLine {
  kind: LineKind;
  text: string;
}

/** The SIMULATED pill. Mandatory on every terminal and console. */
export function SimBadge({ on = 'terminal' }: { on?: 'terminal' | 'page' }) {
  return <span className={cx('dq-sim-badge', on === 'terminal' && 'dq-sim-badge--terminal')}>Simulated</span>;
}

export interface TerminalFrameProps {
  /** Header text, e.g. "Terminal · practice-1". */
  title: string;
  children: ReactNode;
  /** Something on the header's right before the badge (e.g. a machine switcher). */
  extra?: ReactNode;
  /** booting = aria-busy while the boot log types in. */
  busy?: boolean;
  className?: string;
}

export function TerminalFrame({ title, children, extra, busy, className }: TerminalFrameProps) {
  return (
    <section className={cx('dq-term', className)} aria-label={title} aria-busy={busy || undefined}>
      <header className="dq-term__head">
        <span className="dq-term__title">{title}</span>
        {extra}
        <SimBadge />
      </header>
      {children}
    </section>
  );
}

export const TYPE_ON_MS = 80;

/** How many boot lines show after `elapsed` ms: one per 80 ms; all at once when it would take under 300 ms. */
export function typeOnCount(total: number, elapsed: number): number {
  if (total * TYPE_ON_MS < 300) return total;
  return Math.min(total, Math.floor(elapsed / TYPE_ON_MS) + 1);
}

function useTypeOn(total: number, enabled: boolean): number {
  const instant = !enabled || reducedMotion() || total * TYPE_ON_MS < 300;
  const [shown, setShown] = useState(instant ? total : Math.min(1, total));
  useEffect(() => {
    if (instant) {
      setShown(total);
      return;
    }
    const start = performance.now();
    const t = setInterval(() => {
      const n = typeOnCount(total, performance.now() - start);
      setShown(n);
      if (n >= total) clearInterval(t);
    }, TYPE_ON_MS);
    return () => clearInterval(t);
  }, [total, instant]);
  return shown;
}

const PREFIX: Partial<Record<LineKind, string>> = { command: '$ ', ok: '✓ ' };

/** The output region: a polite live log. `typeOn` plays the boot animation (80 ms per line). */
export function TerminalLog({ lines, typeOn, children }: { lines: TerminalLine[]; typeOn?: boolean; children?: ReactNode }) {
  const shown = useTypeOn(lines.length, !!typeOn);
  return (
    <div className="dq-term__body" role="log" aria-live="polite">
      {lines.slice(0, shown).map((l, i) => (
        <div key={i} className={`dq-term__line dq-term__line--${l.kind}`}>
          {PREFIX[l.kind] && !l.text.startsWith(PREFIX[l.kind]!) ? PREFIX[l.kind] : ''}
          {l.text}
        </div>
      ))}
      {shown >= lines.length && children}
    </div>
  );
}

/** Below an error: what was close and what to try. Sans, on a surface card inside the terminal. */
export function CoachNote({ lead = 'Close.', children }: { lead?: string; children: ReactNode }) {
  return (
    <div className="dq-coach" role="note">
      <b className="dq-coach__lead">{lead}</b> {children}
    </div>
  );
}

export interface TerminalInputProps {
  value: string;
  onChange: (v: string) => void;
  onSubmit: (v: string) => void;
  /** A command is running: the input is disabled and shows "…". */
  running?: boolean;
  /** The hint on the right on wide screens. */
  hint?: string;
}

/** `~ $` prompt, a transparent input and a 9×18 block caret in the primary colour. */
export function TerminalInput({ value, onChange, onSubmit, running, hint = '↑ history · Tab complete' }: TerminalInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState<{ col: number; native: boolean }>({ col: value.length, native: false });
  const sync = () => {
    const el = ref.current;
    if (!el) return;
    // Past the visible width the input scrolls: the block can't follow, so the native caret takes over.
    setCaret({ col: el.selectionStart ?? el.value.length, native: el.scrollWidth > el.clientWidth || el.selectionStart !== el.selectionEnd });
  };
  useEffect(sync, [value]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!running) onSubmit(value);
  };
  return (
    <form className={cx('dq-term__input', running && 'is-running')} onSubmit={submit}>
      <span className="dq-term__prompt" aria-hidden="true">
        ~ $
      </span>
      <span className="dq-term__field">
        <input
          ref={ref}
          aria-label="Simulated terminal input"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          disabled={running}
          value={running ? '…' : value}
          onChange={(e) => onChange(e.target.value)}
          onSelect={sync}
          onKeyUp={sync}
          onClick={sync}
          className={caret.native ? 'is-native-caret' : undefined}
        />
        {!running && !caret.native && <span className="dq-term__caret" aria-hidden="true" style={{ left: `${caret.col}ch` }} />}
      </span>
      {hint && <span className="dq-term__hint">{hint}</span>}
    </form>
  );
}

/** Replaces the input row when the mission is done. */
export function TerminalSuccess({ title = 'Mission complete', xp, children, actions }: { title?: string; xp?: number; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="dq-term__success" role="status">
      <div className="dq-term__success-head">
        <b>{title}</b>
        {xp !== undefined && <b className="dq-term__xp">+{xp} XP</b>}
      </div>
      {children && <div className="dq-term__success-body">{children}</div>}
      {actions && <div className="dq-term__success-actions">{actions}</div>}
    </div>
  );
}

/**
 * The lab crashed (screen 10, "Error · lab crashed"): our fault, progress safe, restart or report. Without a way to
 * restart (a project's machine, an exam sitting) the learner keeps going on the same machine: `restartLabel`.
 */
export function TerminalCrashed({
  reference,
  onRestart,
  report,
  restartLabel = 'Restart the lab',
  text = "That's on us, not you. Your progress is safe. Restart the lab to get this mission's machine fresh.",
}: {
  reference?: string;
  onRestart: () => void;
  report?: ReactNode;
  restartLabel?: string;
  text?: string;
}) {
  return (
    <div className="dq-term__crashed" role="alert">
      <h3>The simulation hit a snag</h3>
      <p>{text}</p>
      <div className="dq-term__crashed-actions">
        <Button onClick={onRestart}>{restartLabel}</Button>
        {report}
      </div>
      {reference && <p className="dq-term__ref">ref: {reference}</p>}
    </div>
  );
}

/** The phone key bar (Tab ↑ Ctrl-C - | /): keys a phone keyboard lacks. `send` is what the terminal receives. */
export const KEY_BAR: { label: string; title: string; send: string }[] = [
  { label: 'Tab', title: 'Complete a command or path', send: '\t' },
  { label: '↑', title: 'Previous command', send: '\x1b[A' },
  { label: 'Ctrl-C', title: 'Stop the running command', send: '\x03' },
  { label: '-', title: 'Dash', send: '-' },
  { label: '|', title: 'Pipe', send: '|' },
  { label: '/', title: 'Slash', send: '/' },
];

export function KeyBar({ onKey, keys = KEY_BAR }: { onKey: (send: string) => void; keys?: typeof KEY_BAR }) {
  return (
    <div className="dq-term__keys" role="toolbar" aria-label="Terminal keys">
      {keys.map((k) => (
        <button
          key={k.label}
          type="button"
          title={k.title}
          aria-label={k.title}
          // Keep the focus (and the phone keyboard) in the terminal.
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => onKey(k.send)}
        >
          {k.label}
        </button>
      ))}
    </div>
  );
}
