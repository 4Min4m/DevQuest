/** A boss's name as the map, the HUD and the share card show it: the mission title without "Boss:", capitalized. */
export function bossName(title: string): string {
  const s = title.replace(/^Boss:\s*/i, '');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The intro's one-paragraph brief: the prompt's first paragraph (the full prompt stays in the lesson panel). */
export function bossBrief(prompt: string): string {
  return prompt.trim().split(/\n\s*\n/)[0] ?? '';
}
