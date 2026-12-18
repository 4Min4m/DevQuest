/**
 * The `--version` text of the Prometheus-family tools (Go's prometheus/common/version format). Prometheus's own
 * values match its `/api/v1/status/buildinfo` in `prometheus.ts`.
 */
export interface Build {
  version: string;
  revision: string;
  date: string;
  go: string;
  tags: string;
}

export const PROMETHEUS_BUILD: Build = { version: '3.0.1', revision: 'f2b2c5b0a4b6e7e2', date: '20241119-14:27:43', go: 'go1.23.3', tags: 'netgo,builtinassets,stringlabels' };
export const ALERTMANAGER_BUILD: Build = { version: '0.27.0', revision: '0aa3c2aad14cff039931923ab16b26b7481783b5', date: '20240228-11:51:20', go: 'go1.21.7', tags: 'netgo' };
export const LOKI_BUILD: Build = { version: '3.3.0', revision: 'e2ecb8f1', date: '2024-11-19T14:19:54Z', go: 'go1.23.3', tags: 'netgo' };

export function buildInfo(tool: string, b: Build): string {
  return (
    `${tool}, version ${b.version} (branch: HEAD, revision: ${b.revision})\n` +
    `  build user:       root@opsipelago\n` +
    `  build date:       ${b.date}\n` +
    `  go version:       ${b.go}\n` +
    `  platform:         linux/amd64\n` +
    `  tags:             ${b.tags}\n`
  );
}
