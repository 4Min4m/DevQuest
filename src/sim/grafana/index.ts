/**
 * Grafana (ops pack): grafana-server as a systemd service with grafana.ini and provisioning, its HTTP API,
 * a web UI for the in-app browser, data source queries to Prometheus and Loki over the simulated network.
 */
import { registerWebApp } from '../browser';
import type { SimState } from '../state';
import './api';
import './config';
import './alerting/receiver';
import { advance } from './alerting/engine';
import { registerTick } from '../registry';
import { grafana, grafanaCli, grafanaServer } from './cli';

export const grafanaCommands = [grafana, grafanaCli, grafanaServer];

/** The running grafana-server's address on this machine, if it serves. */
export function grafanaHome(state: SimState): string | undefined {
  const port = state.grafana?.runtime?.port ?? 3000;
  const running = state.processes.some((p) => p.unit === 'grafana-server.service' && p.ports?.includes(port));
  return running ? `http://localhost:${port}/` : undefined;
}

export function wireGrafana(): void {
  registerWebApp({ id: 'grafana', title: 'Grafana', icon: '📊', homes: (state) => (grafanaHome(state) ? [grafanaHome(state)!] : []) });
}

// Alert rules keep being evaluated as simulated time passes.
registerTick((state) => {
  if (state.grafana?.alerting) advance(state);
});
