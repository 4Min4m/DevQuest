/**
 * Keys that phone keyboards lack, shown as a row of buttons above the on-screen keyboard.
 * `send` is what the terminal receives; Ctrl is a one-shot modifier for the next key.
 */
export interface ExtraKey {
  label: string;
  title: string;
  send?: string;
  ctrl?: true;
}

export const EXTRA_KEYS: ExtraKey[] = [
  { label: 'Tab', title: 'Complete a command or path', send: '\t' },
  { label: 'Ctrl', title: 'Hold for the next key (Ctrl+C, Ctrl+L…)', ctrl: true },
  { label: 'Esc', title: 'Escape', send: '\x1b' },
  { label: '↑', title: 'Previous command', send: '\x1b[A' },
  { label: '↓', title: 'Next command', send: '\x1b[B' },
  { label: '←', title: 'Move left', send: '\x1b[D' },
  { label: '→', title: 'Move right', send: '\x1b[C' },
  { label: '|', title: 'Pipe', send: '|' },
  { label: '~', title: 'Home directory', send: '~' },
  { label: '/', title: 'Slash', send: '/' },
  { label: '-', title: 'Dash', send: '-' },
];

/** What Ctrl turns a key into: letters become control characters (Ctrl+C → \x03); anything else is unchanged. */
export function withCtrl(data: string): string {
  if (data.length !== 1) return data;
  const c = data.toUpperCase();
  return c >= '@' && c <= '_' ? String.fromCharCode(c.charCodeAt(0) & 31) : data;
}
