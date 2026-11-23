/** Extension points for programs with their own behaviour (Prometheus, Alertmanager, Loki...). */
import type { HttpResult, Request } from '../net';
import type { SimState } from '../state';

/** `systemctl reload` / SIGHUP: (state, unit, main pid) → log lines (errors as priority 3). */
export const reloadHooks: ((state: SimState, unit: string, exe: string) => { msg: string; prio: number }[] | undefined)[] = [];

/** HTTP handlers for BinarySpec.app programs. */
export const appHandlers: Record<string, (state: SimState, req: Request & { body?: string }) => HttpResult> = {};

/**
 * Programs that read their own configuration when they start (nginx, named): check it, and either
 * fail the start with the program's log lines or say which ports it listens on. Keyed by BinarySpec.app.
 */
export const appStart: Record<string, (state: SimState) => { ports: number[]; tlsPorts?: Record<string, Record<string, string>>; bind?: Record<number, string[]> } | { error: string[] }> = {};

/** A unit started successfully: (state, unit). */
export const startHooks: ((state: SimState, unit: string) => void)[] = [];
