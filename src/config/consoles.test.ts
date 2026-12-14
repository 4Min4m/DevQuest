import { describe, expect, it } from 'vitest';
import { allWebApps } from '../sim/browser';
import { allViews } from '../sim/views';
import { CONSOLES, consoleFooter, consoleTitle } from './consoles';

describe('console labels', () => {
  it('every web app and every view has a label (title, badge, footer)', () => {
    const ids = [...allWebApps().map((a) => a.id), ...allViews().map((v) => v.view.id)];
    expect(ids.length).toBeGreaterThan(8);
    expect(ids.filter((id) => !CONSOLES[id])).toEqual([]);
  });

  it('formats the title and the footer', () => {
    expect(consoleTitle(CONSOLES.prometheus)).toBe('Metrics Console (simulated Prometheus)');
    expect(consoleFooter(CONSOLES.grafana)).toBe('Simulation for learning. Not affiliated with Grafana Labs.');
  });
});
