import { describe, expect, it } from 'vitest';
import { EXTRA_KEYS, withCtrl } from './extraKeys';
import { EditorEvent, LineEditor } from './lineEditor';

describe('extra keys for touch screens', () => {
  it('turns letters into control characters', () => {
    expect(withCtrl('c')).toBe('\x03');
    expect(withCtrl('C')).toBe('\x03');
    expect(withCtrl('l')).toBe('\x0c');
    expect(withCtrl('a')).toBe('\x01');
    expect(withCtrl('1')).toBe('1');
    expect(withCtrl('\x1b[A')).toBe('\x1b[A');
  });

  it('offers the keys phone keyboards lack, with one Ctrl modifier', () => {
    expect(EXTRA_KEYS.map((k) => k.label)).toEqual(['Tab', 'Ctrl', 'Esc', '↑', '↓', '←', '→', '|', '~', '/', '-']);
    expect(EXTRA_KEYS.filter((k) => k.ctrl)).toHaveLength(1);
    expect(EXTRA_KEYS.every((k) => k.ctrl || k.send)).toBe(true);
  });

  it('sends sequences the line editor understands', () => {
    const ed = new LineEditor({ prompt: () => '$ ' });
    const key = (label: string) => EXTRA_KEYS.find((k) => k.label === label)!.send!;
    const submits = (events: EditorEvent[]) => events.flatMap((e) => (e.type === 'submit' ? [e.line] : []));
    ed.feed('ls\r');
    ed.feed(key('↑'));
    expect(ed.buffer).toBe('ls');
    ed.feed(key('←') + key('←') + 'x' + key('→'));
    expect(ed.buffer).toBe('xls');
    ed.feed(key('→') + ' ' + key('~') + key('/') + ' ' + key('|') + ' wc ' + key('-') + 'l');
    expect(ed.buffer).toBe('xls ~/ | wc -l');
    ed.feed(withCtrl('c'));
    expect(ed.buffer).toBe('');
    expect(submits(ed.feed('pwd\r'))).toEqual(['pwd']);
  });
});
