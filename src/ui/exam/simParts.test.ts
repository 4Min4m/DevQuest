import { describe, expect, it } from 'vitest';
import type { ExamSim, ExamSimResult } from '../../game/examSim';
import { clockText, durationFact, examSimCard, practiseNext, tasksCorrect, usedText } from './simParts';

const task = (id: string, domain: string, fraction: number) => ({ id, title: id, domain, weight: 25, passed: 1, total: 1, guardsBroken: 0, fraction, points: 25 * fraction });
const result: ExamSimResult = {
  examId: 'x',
  percent: 70,
  passed: true,
  elapsedMs: 6_680_000,
  tasks: [task('a', 'Workloads', 1), task('b', 'Workloads', 1), task('c', 'Storage', 0.5), task('d', 'Troubleshooting', 0.3)],
  domains: [
    { domain: 'Workloads', percent: 100 },
    { domain: 'Storage', percent: 50 },
    { domain: 'Troubleshooting', percent: 30 },
  ],
};

describe('exam simulator screen parts', () => {
  it('says the duration as the design does', () => {
    expect(durationFact(120)).toEqual({ value: '2:00', label: 'hours' });
    expect(durationFact(90)).toEqual({ value: '1:30', label: 'hours' });
    expect(durationFact(45)).toEqual({ value: '45', label: 'minutes' });
  });

  it('counts down in hh:mm:ss and never below zero; time used in h:mm:ss', () => {
    expect(clockText(6_130_000)).toBe('01:42:10');
    expect(clockText(-5)).toBe('00:00:00');
    expect(clockText(999)).toBe('00:00:01');
    expect(usedText(6_680_000)).toBe('1:51:20');
    expect(usedText(7_200_000)).toBe('2:00:00');
  });

  it('names the weakest area under the pass mark, or none', () => {
    expect(practiseNext(result, 66)).toBe('Troubleshooting');
    expect(practiseNext(result, 20)).toBeNull();
    expect(tasksCorrect(result)).toBe(2);
  });

  it('builds a tier 4 card from the result alone', () => {
    const exam = { title: 'Kubernetes administrator — exam simulator', minutes: 120, tasks: [{}, {}, {}, {}] } as unknown as ExamSim;
    const card = examSimCard(exam, result, new Date(0));
    expect(card).toMatchObject({ tier: 4, kicker: 'Exam simulator passed', title: exam.title });
    expect(card.sub).toBe('Exam-style practice, 4 hands-on tasks in 2:00 hours.');
    expect(card.stats).toEqual([
      { value: '70%', label: 'score' },
      { value: '1:51:20', label: 'time' },
      { value: '2/4', label: 'tasks' },
    ]);
  });
});
