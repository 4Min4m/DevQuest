/**
 * "Report a mistake" and "Suggest a lesson" (step 129b): links that open a pre-filled report. Once the repository is
 * public (decision D1) that is a GitHub issue form (`.github/ISSUE_TEMPLATE/*.yml`, fields filled from the URL),
 * with an email as the fallback; while it is private, the email. Nothing is sent by the app: the learner sees and
 * edits the text first. The last commands go in only when the learner ticks "Include my last commands" (D7).
 */
import { APP_NAME, APP_VERSION, REPO_URL, REPORT_EMAIL } from '../config/site';
import { REPORTS_ON_GITHUB, TEMPLATES } from './reportLinks';

export { REPORTS_ON_GITHUB, suggestLessonHref, TEMPLATES } from './reportLinks';

export interface ReportContext {
  /** Where the learner is, e.g. `lesson "Linux basics"` or "the skill tree". */
  where: string;
  lessonId?: string;
  /** The step: the mission's number and id, e.g. "mission 2 of 6 (lb-find-todo)". */
  step?: string;
  /** The learner's last commands in this attempt (most recent last); included only on request. */
  commands?: string[];
  /** Checks that are still failing. */
  failing?: string[];
  /** What crashed (step 131): the error's message and its reference, e.g. "ref: sim-3f2a1c · TypeError: …". */
  error?: string;
}

export interface ReportOptions {
  /** D7: off unless the learner ticks "Include my last commands". */
  includeCommands?: boolean;
  version?: string;
}

/** Keep URLs well under the ~8 kB browsers and GitHub accept; mail clients cut long mailto: links. */
const MAX_COMMANDS = 10;
const MAX_LINE = 200;
const MAX_URL = 7000;
const MAX_MAILTO = 1800;

const clip = (s: string) => (s.length > MAX_LINE ? `${s.slice(0, MAX_LINE)}…` : s);

/** A report about a lesson uses the content form; anything else is a bug. */
export const reportTemplate = (ctx: ReportContext) => (ctx.lessonId ? TEMPLATES.mistake : TEMPLATES.bug);

export function reportTitle(ctx: ReportContext): string {
  if (!ctx.lessonId) return 'Bug: ';
  const step = /\(([^)]+)\)$/.exec(ctx.step ?? '')?.[1];
  return `Mistake in ${step ?? ctx.lessonId}: `;
}

/** The last commands to include (none unless asked), oldest dropped first. */
export function includedCommands(ctx: ReportContext, opts: ReportOptions = {}): string[] {
  if (!opts.includeCommands) return [];
  return (ctx.commands ?? []).filter((c) => c.trim()).slice(-MAX_COMMANDS).map(clip);
}

/** The issue form's fields, by id, in order; empty ones are left out. */
export function reportFields(ctx: ReportContext, opts: ReportOptions = {}): [string, string][] {
  const cmds = includedCommands(ctx, opts);
  const fields: [string, string | undefined][] = [
    ['where', ctx.where],
    ['lesson', ctx.lessonId],
    ['step', ctx.step],
    ['checks', ctx.failing?.slice(0, 5).map((f) => `- ${clip(f)}`).join('\n')],
    ['error', ctx.error && clip(ctx.error)],
    ['commands', cmds.join('\n')],
    ['version', opts.version ?? APP_VERSION],
  ];
  return fields.filter((f): f is [string, string] => !!f[1]);
}

const LABELS: Record<string, string> = {
  where: 'Where',
  lesson: 'Lesson',
  step: 'Step',
  checks: 'Checks still failing',
  error: 'Error',
  commands: 'Last commands',
  version: 'App version',
};

/** The GitHub "new issue" URL: the issue form, its fields filled in. Drops the oldest commands until it fits. */
export function reportIssueUrl(ctx: ReportContext, opts: ReportOptions = {}): string {
  const url = (c: ReportContext) =>
    `${REPO_URL}/issues/new?${new URLSearchParams([['template', reportTemplate(c)], ['title', reportTitle(c)], ...reportFields(c, opts)])}`;
  let c = { ...ctx };
  let u = url(c);
  while (u.length > MAX_URL && c.commands?.length) {
    c = { ...c, commands: c.commands.slice(1) };
    u = url(c);
  }
  return u;
}

/** The plain-text email: the form's questions, then the details. */
export function reportEmailBody(ctx: ReportContext, opts: ReportOptions = {}): string {
  const lines = [ctx.lessonId ? 'What is wrong?' : 'What happened?', '(e.g. "this command should have worked", "the hint is wrong", "a typo")', '', '', 'What did you expect?', '', '', '---'];
  for (const [id, value] of reportFields(ctx, opts)) {
    if (value.includes('\n') || id === 'checks' || id === 'commands') lines.push(`${LABELS[id]}:`, value);
    else lines.push(`${LABELS[id]}: ${value}`);
  }
  return lines.join('\n');
}

/** A mailto: link with the report pre-filled. Drops the oldest commands until it fits. */
export function reportMailto(ctx: ReportContext, opts: ReportOptions = {}, email = REPORT_EMAIL): string {
  const url = (c: ReportContext) => `mailto:${email}?subject=${encodeURIComponent(`[${APP_NAME}] ${reportTitle(c)}`.trim())}&body=${encodeURIComponent(reportEmailBody(c, opts))}`;
  let c = { ...ctx };
  let u = url(c);
  while (u.length > MAX_MAILTO && c.commands?.length) {
    c = { ...c, commands: c.commands.slice(1) };
    u = url(c);
  }
  return u;
}

/** Where a report goes: a GitHub issue once the repository is public, otherwise an email. */
export function reportHref(ctx: ReportContext, opts: ReportOptions = {}): string {
  return REPORTS_ON_GITHUB ? reportIssueUrl(ctx, opts) : reportMailto(ctx, opts);
}
