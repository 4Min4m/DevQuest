import { describe, expect, it } from 'vitest';
import { bossBrief, bossName } from './boss';

describe('boss names and briefs', () => {
  it('drops "Boss:" and capitalizes', () => {
    expect(bossName("Boss: it's always DNS")).toBe("It's always DNS");
    expect(bossName('CrashLoop at 3 AM')).toBe('CrashLoop at 3 AM');
  });
  it('takes the prompt\'s first paragraph', () => {
    expect(bossBrief('Paged.\n\nDo this:\n- a\n')).toBe('Paged.');
    expect(bossBrief('One line only')).toBe('One line only');
  });
});
