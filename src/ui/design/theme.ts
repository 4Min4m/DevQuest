/**
 * Design values the canvas-drawn terminal needs from the tokens (`tokens.css`): xterm.js draws on a canvas and
 * cannot read CSS variables itself. The terminal stays dark in both themes (the tokens say so).
 */

function token(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

/** The terminal's colours (background, text, cursor, selection). */
export function terminalTheme() {
  const text = token('--dq-terminal-text', '#f3ead9');
  return {
    background: token('--dq-terminal-bg', '#0f0d09'),
    foreground: text,
    cursor: token('--dq-terminal-prompt', '#ff8a4c'),
    cursorAccent: token('--dq-terminal-bg', '#0f0d09'),
    selectionBackground: token('--dq-terminal-divider', '#2a241b'),
  };
}

/** The monospace stack without the web font (used until it has loaded, so xterm measures the right glyphs). */
export const MONO_FALLBACK = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace';
/** The design's monospace stack (`--dq-font-mono`). */
export function monoFont(): string {
  return token('--dq-font-mono', MONO_FALLBACK);
}

/** Terminal text size: 15px, 14px on small screens (never below 14px). */
export function terminalFontSize(): number {
  return typeof window !== 'undefined' && window.matchMedia?.('(max-width: 767px)').matches ? 14 : 15;
}

/** The visitor asked for less motion (the terminal cursor then stays still: nothing loops). */
export function reducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** Resolves once the mono web font can be used (or straight away when fonts cannot be loaded). */
export function monoFontReady(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return Promise.resolve();
  return document.fonts.load(`400 15px "Red Hat Mono"`).then(
    () => undefined,
    () => undefined,
  );
}
