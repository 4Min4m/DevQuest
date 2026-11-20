import { describe, expect, it } from 'vitest';
import { section } from '../../sim/views';
import { ago, axis, fit, formatNumber, layout, NODE_H, NODE_W } from './layout';

describe('diagram layout', () => {
  const s = section(
    'demo',
    ['Ingress', 'Services', 'Pods'],
    [
      { id: 'p1', kind: 'Pod', label: 'api-1', layer: 2 },
      { id: 'p2', kind: 'Pod', label: 'web-1', layer: 2 },
      { id: 'web', kind: 'Service', label: 'web', layer: 1 },
      { id: 'api', kind: 'Service', label: 'api', layer: 1 },
    ],
    [
      { from: 'web', to: 'p2' },
      { from: 'api', to: 'p1' },
      { from: 'api', to: 'ghost' },
      { from: 'api', to: 'p1' },
    ],
  );

  it('drops edges to missing nodes and duplicates', () => {
    expect(s.edges).toEqual([{ from: 'web', to: 'p2' }, { from: 'api', to: 'p1' }]);
  });

  it('uses one column per layer that has nodes and names it', () => {
    const d = layout(s);
    expect(d.columns.map((c) => c.title)).toEqual(['Services', 'Pods']);
    expect(d.nodes.get('web')?.x).toBe(0);
    expect(d.nodes.get('p1')?.x).toBeGreaterThan(NODE_W);
    expect(d.width).toBe((d.nodes.get('p1')?.x ?? 0) + NODE_W);
  });

  it('orders a column next to its neighbours so edges do not cross', () => {
    const d = layout(s);
    // web is above api, so web's pod is above api's pod although it was listed second.
    expect(d.nodes.get('web')!.y).toBeLessThan(d.nodes.get('api')!.y);
    expect(d.nodes.get('p2')!.y).toBeLessThan(d.nodes.get('p1')!.y);
    expect(d.paths).toHaveLength(2);
    expect(d.paths[0].startsWith(`M${NODE_W},${d.nodes.get('web')!.y + NODE_H / 2} C`)).toBe(true);
    expect(d.height).toBe(d.nodes.get('api')!.y + NODE_H);
  });

  it('handles an empty section', () => {
    expect(layout(section('x', [], [], []))).toMatchObject({ height: 0, paths: [] });
  });
});

describe('chart helpers', () => {
  it('picks round axis ticks from zero', () => {
    expect(axis(0.2, 87)).toEqual({ lo: 0, hi: 100, ticks: [0, 25, 50, 75, 100] });
    expect(axis(3, 3.4).ticks).toEqual([0, 1, 2, 3, 4]);
    expect(axis(0, 0.012).ticks).toEqual([0, 0.005, 0.01, 0.015]);
    expect(axis(0, 0)).toEqual({ lo: 0, hi: 1, ticks: [0, 0.25, 0.5, 0.75, 1] });
    expect(axis(-5, 5).lo).toBeLessThanOrEqual(-5);
  });

  it('formats numbers compactly', () => {
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(12.3456)).toBe('12.35');
    expect(formatNumber(0.000423)).toBe('0.00042');
    expect(formatNumber(15300)).toBe('15.3k');
    expect(formatNumber(2_500_000)).toBe('2.5M');
  });

  it('labels times relative to now and shortens long names', () => {
    expect([ago(0), ago(45), ago(900), ago(7200)]).toEqual(['now', '-45s', '-15m', '-2h']);
    expect(fit('short', 20)).toBe('short');
    expect(fit('web-7d9f8c6b5d-x2k4q-extra', 18)).toBe('web-7d9f8c6…-extra');
    expect(fit('web-7d9f8c6b5d-x2k4q-extra', 18)).toHaveLength(18);
  });
});
