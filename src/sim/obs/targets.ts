/**
 * Scrape targets as Prometheus sees them: the running configuration's static targets, each UP or DOWN by
 * its `up` series. Shared by `/api/v1/targets` and the UI's Target health page.
 */
import { parse as parseYaml } from 'yaml';
import type { SimState } from '../state';
import { Vfs } from '../vfs/vfs';
import { promQuery } from './prometheus';
import { parseDuration } from './promql';

export const PROM_CONFIG = '/etc/prometheus/prometheus.yml';

export interface ScrapeTarget {
  job: string;
  instance: string;
  /** Target labels (static labels + instance + job). */
  labels: Record<string, string>;
  scrapeUrl: string;
  health: 'up' | 'down' | 'unknown';
  lastError: string;
  /** Seconds since the last scrape, undefined if never scraped. */
  lastScrapeAgo?: number;
  intervalSec: number;
}

interface ScrapeConfig {
  job_name?: string;
  scrape_interval?: string;
  metrics_path?: string;
  scheme?: string;
  static_configs?: { targets?: string[]; labels?: Record<string, string> }[];
}

export function readPromConfig(state: SimState): string | null {
  try {
    return new Vfs(state.fs, { name: 'root', groups: ['root'] }).readFile(PROM_CONFIG);
  } catch {
    return null;
  }
}

/** The targets, or the parse error of the configuration file. */
export function scrapeTargets(state: SimState): { targets: ScrapeTarget[]; error?: string } {
  let cfg: { global?: { scrape_interval?: string }; scrape_configs?: ScrapeConfig[] } = {};
  try {
    cfg = (parseYaml(readPromConfig(state) ?? '') as typeof cfg) ?? {};
  } catch (e) {
    return { targets: [], error: `the configuration file could not be parsed: ${(e as Error).message}` };
  }
  const now = Math.floor(state.clock / 1000);
  const targets = (cfg.scrape_configs ?? []).flatMap((sc) => {
    const job = sc.job_name ?? '';
    const every = parseDuration(sc.scrape_interval ?? cfg.global?.scrape_interval ?? '1m');
    return (sc.static_configs ?? []).flatMap((s) =>
      (s.targets ?? []).map((instance): ScrapeTarget => {
        const scrapeUrl = `${sc.scheme ?? 'http'}://${instance}${sc.metrics_path ?? '/metrics'}`;
        const labels = { ...(s.labels ?? {}), instance, job };
        let up: number | undefined;
        try {
          const v = promQuery(state, `up{job="${job}",instance="${instance}"}`);
          if (v.type === 'vector' && v.v.length) up = v.v[0].value;
        } catch {
          /* unknown */
        }
        // Prometheus scrapes itself; it is up whenever it can answer at all.
        if (up === undefined && job === 'prometheus' && /^(localhost|127\.0\.0\.1):9090$/.test(instance)) up = 1;
        const base = { job, instance, labels, scrapeUrl, intervalSec: every };
        if (up === undefined) return { ...base, health: 'unknown', lastError: '' };
        const lastScrapeAgo = now % every || every;
        return up > 0 ? { ...base, health: 'up', lastError: '', lastScrapeAgo } : { ...base, health: 'down', lastError: `Get "${scrapeUrl}": dial tcp ${instance}: connect: connection refused`, lastScrapeAgo };
      }),
    );
  });
  return { targets };
}
