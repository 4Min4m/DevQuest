import { describe, expect, it } from 'vitest';
import { dedupRows, filterQuery, parseFields, rowLevel, selectorOf } from './logrows';

describe('Grafana logs view helpers', () => {
  it('a row’s level comes from a label, a parsed field or a word in the line', () => {
    expect(rowLevel({ level: 'WARN' }, 'x')).toBe('warning');
    expect(rowLevel({}, 'level=err msg="boom"')).toBe('error');
    expect(rowLevel({}, '{"level":"fatal","msg":"x"}')).toBe('critical');
    expect(rowLevel({}, '2026-01-01 DEBUG cache miss')).toBe('debug');
    expect(rowLevel({}, 'GET /health 200')).toBe('unknown');
  });

  it('detects logfmt and JSON fields, nested JSON flattened like | json', () => {
    expect(parseFields('level=info msg="order placed" took=12ms')).toEqual({ parser: 'logfmt', fields: { level: 'info', msg: 'order placed', took: '12ms' } });
    expect(parseFields('{"level":"error","req":{"path":"/pay","status":502}}')).toEqual({ parser: 'json', fields: { level: 'error', req_path: '/pay', req_status: '502' } });
    expect(parseFields('plain text line')).toBeNull();
  });

  it('dedups consecutive rows: exact, ignoring numbers, by signature', () => {
    const rows = ['took 12ms', 'took 12ms', 'took 30ms', 'other line!', 'other text!'].map((line) => ({ line }));
    expect(dedupRows(rows, 'none').length).toBe(5);
    expect(dedupRows(rows, 'exact').map((r) => r.dupes)).toEqual([1, 0, 0, 0]);
    expect(dedupRows(rows, 'numbers').map((r) => r.dupes)).toEqual([2, 0, 0]);
    expect(dedupRows(rows, 'signature').map((r) => r.dupes)).toEqual([2, 1]);
  });

  it('builds selectors and the filter-for / filter-out edits', () => {
    expect(selectorOf({ app: ['checkout'], env: [] })).toBe('{app="checkout"}');
    expect(selectorOf({ app: ['checkout', 'catalog'], ns: ['shop'] })).toBe('{app=~"checkout|catalog", ns="shop"}');
    expect(filterQuery('{app="checkout"} |= "x"', 'pod', 'p-1', '=')).toBe('{app="checkout", pod="p-1"} |= "x"');
    expect(filterQuery('{app=~"a|b", pod="x"}', 'app', 'a', '!=')).toBe('{pod="x", app!="a"}');
    expect(filterQuery('{app="checkout"}', 'level', 'error', '=', 'logfmt')).toBe('{app="checkout"} | logfmt | level="error"');
    expect(filterQuery('{app="checkout"} | json | level="error"', 'path', '/pay', '!=', 'json')).toBe('{app="checkout"} | json | level="error" | path!="/pay"');
    expect(filterQuery('', 'app', 'x', '=')).toBe('{app="x"}');
    expect(filterQuery('{app="checkout"} | json | upstream="payments"', 'status', '503', '=', 'label')).toBe('{app="checkout"} | json | upstream="payments" | status="503"');
    expect(filterQuery('{env="prod"}', 'detected_level', 'error', '!=', 'label')).toBe('{env="prod"} | detected_level!="error"');
  });
});
