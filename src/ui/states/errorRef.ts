/**
 * Short references for crashes (step 131): the same error gives the same reference, so two reports of one bug can
 * be matched without sending anything but what the learner chooses to send.
 */
export function errorRef(prefix: string, text: string): string {
  // FNV-1a, 32 bits: stable and tiny; this is a label, not security.
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${prefix}-${(h >>> 0).toString(16).padStart(8, '0').slice(0, 6)}`;
}

/** A lazy part of the app could not be downloaded (offline before it was ever opened, or replaced by an update). */
export function isChunkError(e: unknown): boolean {
  const m = e instanceof Error ? `${e.name} ${e.message}` : String(e);
  return /dynamically imported module|Importing a module script failed|ChunkLoadError|Unable to preload CSS/i.test(m);
}

/** "TypeError: x is undefined", clipped, for a report. */
export function describeError(e: unknown): string {
  const text = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return text.length > 200 ? `${text.slice(0, 200)}…` : text;
}
