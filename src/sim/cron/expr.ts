/** Cron schedules: the five time fields (lists, ranges, steps, names) and the `@daily` style nicknames. */

export interface Schedule {
  minute: Set<number>;
  hour: Set<number>;
  dom: Set<number>;
  month: Set<number>;
  dow: Set<number>;
  /** Whether day-of-month / day-of-week were `*` (when both are restricted, either one may match). */
  domAny: boolean;
  dowAny: boolean;
  /** `@reboot`: runs when cron starts, never by time. */
  reboot?: boolean;
}

const FIELDS: { name: string; min: number; max: number; names?: string[] }[] = [
  { name: 'minute', min: 0, max: 59 },
  { name: 'hour', min: 0, max: 23 },
  { name: 'day-of-month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, names: ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] },
  { name: 'day-of-week', min: 0, max: 7, names: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] },
];

const NICKNAMES: Record<string, string> = {
  '@yearly': '0 0 1 1 *',
  '@annually': '0 0 1 1 *',
  '@monthly': '0 0 1 * *',
  '@weekly': '0 0 * * 0',
  '@daily': '0 0 * * *',
  '@midnight': '0 0 * * *',
  '@hourly': '0 * * * *',
};

/** One field → the set of values, or null when it is malformed. */
function parseField(text: string, f: (typeof FIELDS)[number]): Set<number> | null {
  const out = new Set<number>();
  const value = (s: string): number | null => {
    const named = f.names?.indexOf(s.toLowerCase()) ?? -1;
    if (named >= 0) return named + f.min;
    if (!/^\d+$/.test(s)) return null;
    const n = Number(s);
    return n >= f.min && n <= f.max ? n : null;
  };
  for (const part of text.split(',')) {
    const m = /^(\*|[^/-]+)(?:-([^/]+))?(?:\/(\d+))?$/.exec(part);
    if (!m) return null;
    const step = m[3] === undefined ? 1 : Number(m[3]);
    if (step < 1) return null;
    let from: number | null;
    let to: number | null;
    if (m[1] === '*') {
      if (m[2] !== undefined) return null;
      [from, to] = [f.min, f.max];
    } else {
      from = value(m[1]);
      to = m[2] !== undefined ? value(m[2]) : m[3] !== undefined ? f.max : from;
    }
    if (from === null || to === null || to < from) return null;
    for (let n = from; n <= to; n += step) out.add(n);
  }
  return out;
}

/**
 * Parse the schedule at the start of a crontab line. Returns the schedule and the rest of the
 * line, or the name of the field that is wrong ("bad minute"), as crontab reports it.
 */
export function parseSchedule(line: string): { schedule: Schedule; rest: string } | { error: string } {
  const nick = /^(@\w+)\s+(.*)$/.exec(line);
  if (nick) {
    if (nick[1] === '@reboot') {
      const all = (f: (typeof FIELDS)[number]) => parseField('*', f) as Set<number>;
      return { schedule: { minute: all(FIELDS[0]), hour: all(FIELDS[1]), dom: all(FIELDS[2]), month: all(FIELDS[3]), dow: all(FIELDS[4]), domAny: true, dowAny: true, reboot: true }, rest: nick[2] };
    }
    if (!NICKNAMES[nick[1]]) return { error: 'bad time specifier' };
    return parseSchedule(`${NICKNAMES[nick[1]]} ${nick[2]}`);
  }
  const parts = line.split(/\s+/);
  if (parts.length < 6) return { error: parts.length < 5 ? `bad ${FIELDS[Math.min(parts.length, 4)].name}` : 'bad command' };
  const sets: Set<number>[] = [];
  for (let i = 0; i < 5; i++) {
    const set = parseField(parts[i], FIELDS[i]);
    if (!set) return { error: `bad ${FIELDS[i].name}` };
    sets.push(set);
  }
  // 7 is Sunday too.
  if (sets[4].has(7)) sets[4].add(0);
  const rest = line.replace(/^(\S+\s+){5}/, '');
  return { schedule: { minute: sets[0], hour: sets[1], dom: sets[2], month: sets[3], dow: sets[4], domAny: parts[2] === '*', dowAny: parts[4] === '*' }, rest };
}

/** Does the schedule fire in the minute of `time` (UTC, like the rest of the simulated machine)? */
export function fires(s: Schedule, time: Date): boolean {
  if (s.reboot) return false;
  if (!s.minute.has(time.getUTCMinutes()) || !s.hour.has(time.getUTCHours()) || !s.month.has(time.getUTCMonth() + 1)) return false;
  const dom = s.dom.has(time.getUTCDate());
  const dow = s.dow.has(time.getUTCDay());
  // Standard cron: when both day fields are restricted, a match on either is enough.
  return s.domAny || s.dowAny ? dom && dow : dom || dow;
}
