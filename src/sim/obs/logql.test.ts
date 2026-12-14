import { describe, expect, it } from 'vitest';
import { makeShell } from '../testing';
import { installStack } from './install';
import { detectLevel, LogQLError, parseLogQL, runLogQL } from './logql';

/** nginx access logs (pattern/regexp), a JSON app with latencies (unwrap) and a plain-text worker (levels). */
function lab() {
  const t = makeShell();
  installStack(t.state, {
    series: [],
    logs: [
      {
        labels: { app: 'nginx', env: 'prod' },
        repeat: {
          every: 10,
          from: -600,
          lines: ['10.0.0.{n} - - [03/Nov/2026:09:00:00 +0000] "GET /api/cart HTTP/1.1" 200 512 "-" "curl"', '10.0.0.9 - - [03/Nov/2026:09:00:00 +0000] "POST /api/checkout HTTP/1.1" 502 157 "-" "Mozilla"'],
        },
      },
      {
        labels: { app: 'checkout', env: 'prod' },
        repeat: { every: 10, from: -600, lines: ['{"level":"info","msg":"order placed","ms":120,"took":"120ms"}', '{"level":"error","msg":"payment failed","ms":2400,"took":"2.4s"}'] },
      },
      { labels: { app: 'worker', env: 'prod' }, repeat: { every: 20, from: -600, lines: ['WARN queue depth 120', 'job 42 done', 'ERROR job 43 failed: timeout'] } },
    ],
  });
  return t;
}

const vec = (t: ReturnType<typeof lab>, q: string): Record<string, string | number>[] & { value: number }[] => runLogQL(t.state, q, { since: 600, limit: 1000 }).vector!.map((v) => ({ ...v.labels, value: Math.round(v.value * 1000) / 1000 }));
const lines = (t: ReturnType<typeof lab>, q: string, limit = 1000) => runLogQL(t.state, q, { since: 600, limit }).streams!;

describe('LogQL', () => {
  it('case-insensitive regexes and `or` line filters', () => {
    const t = lab();
    expect(lines(t, '{app="worker"} |~ "(?i)error"').every((l) => l.line.startsWith('ERROR'))).toBe(true);
    expect(lines(t, '{app="worker"} |~ "error"')).toHaveLength(0);
    const either = lines(t, '{app="worker"} |= "WARN" or "ERROR"');
    expect(new Set(either.map((l) => l.line.split(' ')[0]))).toEqual(new Set(['WARN', 'ERROR']));
    expect(lines(t, '{app=~"(?i)WORKER"}').length).toBeGreaterThan(0);
  });

  it('pattern and regexp parsers extract labels; label filters chain with and/or', () => {
    const t = lab();
    const p = lines(t, '{app="nginx"} | pattern `<ip> - - [<_>] "<method> <path> <_>" <status> <size> <_>` | status >= 500');
    expect(p.length).toBeGreaterThan(0);
    expect(p[0].labels).toMatchObject({ ip: '10.0.0.9', method: 'POST', path: '/api/checkout', status: '502', size: '157' });
    const r = lines(t, '{app="nginx"} | regexp `"(?P<method>\\w+) (?P<path>\\S+)` | method="GET" or path="/api/checkout"');
    expect(new Set(r.map((l) => l.labels.method))).toEqual(new Set(['GET', 'POST']));
    expect(lines(t, '{app="nginx"} | pattern `<_> "<method> <_>` | method="GET" and status="200"')).toHaveLength(0); // no status label
    expect(() => parseLogQL('{app="nginx"} | pattern `<_> <_>`')).toThrow('at least one capture');
    expect(() => parseLogQL('{app="nginx"} | regexp `(\\d+)`')).toThrow('named capture');
  });

  it('label_format, line_format, drop and keep; __error__ for lines a parser could not read', () => {
    const t = lab();
    const l = lines(t, '{app="checkout"} | json | label_format severity=level, who="{{.app}}/{{.env}}" | keep severity, who | line_format "{{.who}} {{ .severity | ToUpper }}: {{.msg}}"', 2);
    expect(l[0].labels).toEqual({ severity: expect.any(String), who: 'checkout/prod' });
    expect(l[0].line).toMatch(/^checkout\/prod (INFO|ERROR): /);
    expect(lines(t, '{app="checkout"} | json | drop ms, took', 1)[0].labels).not.toHaveProperty('ms');
    const errs = lines(t, '{app="worker"} | json', 3);
    expect(errs[0].labels.__error__).toBe('JSONParserErr');
    expect(lines(t, '{app="worker"} | json | __error__=""')).toHaveLength(0);
    expect(lines(t, '{app="checkout"} | json | __error__=""').length).toBeGreaterThan(0);
  });

  it('detected_level: level labels, JSON and logfmt fields, keywords', () => {
    expect(detectLevel({ level: 'WARNING' }, 'x')).toBe('warn');
    expect(detectLevel({}, '{"level":"err","msg":"x"}')).toBe('error');
    expect(detectLevel({}, 'ts=1 level=debug msg="x"')).toBe('debug');
    expect(detectLevel({}, 'ERROR job 43 failed')).toBe('error');
    expect(detectLevel({}, 'FATAL out of memory')).toBe('critical');
    expect(detectLevel({}, 'job 42 done')).toBe('unknown');
    const t = lab();
    expect(lines(t, '{app="worker"} | detected_level="warn"').every((l) => l.line.startsWith('WARN'))).toBe(true);
    expect(lines(t, '{app="worker"}', 1)[0].labels).not.toHaveProperty('detected_level');
    const byLevel = vec(t, 'sum by (detected_level) (count_over_time({app="worker"}[10m]))');
    expect(byLevel.map((v) => v.detected_level).sort()).toEqual(['error', 'unknown', 'warn']);
  });

  it('unwrap with *_over_time and quantile_over_time, duration() conversion; errors like Loki', () => {
    const t = lab();
    expect(vec(t, 'max_over_time({app="checkout"} | json | unwrap ms [10m]) by (app)')).toEqual([{ app: 'checkout', value: 2400 }]);
    const sum = vec(t, 'sum_over_time({app="checkout"} | json | unwrap ms [10m]) by (app)')[0].value;
    const n = vec(t, 'count_over_time({app="checkout"}[10m])')[0].value;
    expect(vec(t, 'avg_over_time({app="checkout"} | json | unwrap ms [10m]) by (app)')[0].value).toBeCloseTo(sum / n, 2);
    expect(vec(t, 'quantile_over_time(0.99, {app="checkout"} | json | unwrap duration(took) [10m]) by (app)')).toEqual([{ app: 'checkout', value: 2.4 }]);
    expect(vec(t, 'quantile_over_time(0.1, {app="checkout"} | json | unwrap duration(took) [10m]) by (app)')).toEqual([{ app: 'checkout', value: 0.12 }]);
    expect(lines(t, '{app="checkout"} | json | took > 1.5s').every((l) => l.labels.took === '2.4s')).toBe(true);
    expect(lines(t, '{app="checkout"} | json | took > 1.5s').length).toBeGreaterThan(0);
    expect(() => parseLogQL('sum_over_time({app="checkout"}[5m])')).toThrow('invalid aggregation sum_over_time without unwrap');
    expect(() => parseLogQL('{app="checkout"} | json | unwrap ms')).toThrow('only allowed in metric queries');
    expect(() => vec(t, 'sum_over_time({app="checkout"} | json | unwrap msg [10m])')).toThrow(LogQLError);
    expect(() => vec(t, 'sum_over_time({app="checkout"} | json | unwrap msg | __error__="" [10m])')).not.toThrow();
    expect(() => vec(t, 'count_over_time({app="worker"} | json [10m])')).toThrow("pipeline error: 'JSONParserErr'");
  });

  it('numeric label filters parse the label the way the literal is written; LabelFilterErr like Loki', () => {
    const t = lab();
    // `took > 0.5` is a number filter: "2.4s" is not a number, so the line stays, marked with the error.
    const marked = lines(t, '{app="checkout"} | json | took > 0.5');
    expect(marked.length).toBeGreaterThan(0);
    expect(marked.every((l) => l.labels.__error__ === 'LabelFilterErr')).toBe(true);
    expect(marked[0].labels.__error_details__).toMatch(/^strconv\.ParseFloat: parsing "(120ms|2\.4s)": invalid syntax$/);
    expect(lines(t, '{app="checkout"} | json | took > 0.5 | __error__=""')).toHaveLength(0);
    // A duration literal reads durations; a number literal reads numbers.
    expect(lines(t, '{app="checkout"} | json | took > 1s').every((l) => l.labels.took === '2.4s' && !l.labels.__error__)).toBe(true);
    expect(lines(t, '{app="checkout"} | json | ms > 1000').every((l) => l.labels.ms === '2400')).toBe(true);
    const bad = lines(t, '{app="checkout"} | json | msg > 1s');
    expect(bad.length).toBeGreaterThan(0);
    expect(bad[0].labels).toMatchObject({ __error__: 'LabelFilterErr', __error_details__: expect.stringMatching(/^time: invalid duration "/) });
    // A missing label drops the line; a line already in error passes numeric filters.
    expect(lines(t, '{app="checkout"} | json | nope > 1')).toHaveLength(0);
    const worker = lines(t, '{app="worker"} | json | ms > 1');
    expect(worker.length).toBeGreaterThan(0);
    expect(worker.every((l) => l.labels.__error__ === 'JSONParserErr')).toBe(true);
    // In a metric query the marked lines stop it, as in Loki.
    expect(() => vec(t, 'count_over_time({app="checkout"} | json | took > 0.5 [10m])')).toThrow("pipeline error: 'LabelFilterErr'");
  });

  it('topk, without, arithmetic and comparisons between vectors (an error ratio)', () => {
    const t = lab();
    const top = vec(t, 'topk(1, sum by (path) (count_over_time({app="nginx"} | pattern `<_> "<_> <path> <_>` [10m])))');
    expect(top).toHaveLength(1);
    expect(vec(t, 'sum without (env) (count_over_time({app="worker"}[10m]))')).toEqual([{ app: 'worker', value: 30 }]);
    const ratio = vec(t, 'sum(count_over_time({app="nginx"} |= "\\" 502 " [10m])) / sum(count_over_time({app="nginx"}[10m]))');
    expect(ratio).toEqual([{ value: 0.5 }]);
    expect(vec(t, 'sum by (app) (count_over_time({env="prod"}[10m])) > 40').map((v) => v.app).sort()).toEqual(['checkout', 'nginx']);
    expect(vec(t, 'sum by (app) (count_over_time({env="prod"}[10m])) > bool 40').map((v) => v.value).sort()).toEqual([0, 1, 1]);
    expect(vec(t, '(sum(count_over_time({app="worker"}[10m])) * 2)')).toEqual([{ value: 60 }]);
  });
});
