/**
 * "Report a problem": a link that opens a pre-filled report — an email to the author while the
 * repository is private, a GitHub issue once it is public. Nothing is sent by the app; the learner
 * sees and edits the text before sending it.
 */
import { REPO_PUBLIC, REPO_URL, REPORT_EMAIL } from '../config/site';

export interface ReportContext {
  /** Where the learner is, e.g. "lesson linux-basics, mission 2" or "the skill tree". */
  where: string;
  lessonId?: string;
  missionId?: string;
  /** The learner's last commands in this mission (most recent last). */
  commands?: string[];
  /** Checks that are still failing. */
  failing?: string[];
  /** The app version / build (optional). */
  build?: string;
}

/** Keep the URL well under the ~8 kB browsers and GitHub accept. */
const MAX_COMMANDS = 10;
const MAX_LINE = 200;
const MAX_URL = 7000;

const clip = (s: string) => (s.length > MAX_LINE ? `${s.slice(0, MAX_LINE)}…` : s);

export function reportTitle(ctx: ReportContext): string {
  return ctx.missionId ? `Mission ${ctx.missionId}: ` : 'Problem: ';
}

export function reportBody(ctx: ReportContext): string {
  const lines = [
    '**What happened?**',
    '<!-- e.g. "this command should have worked", "the hint is wrong", "a typo in the theory" -->',
    '',
    '',
    '**What did you expect?**',
    '',
    '',
    '---',
    `- Where: ${ctx.where}`,
  ];
  if (ctx.lessonId) lines.push(`- Lesson: \`${ctx.lessonId}\``);
  if (ctx.missionId) lines.push(`- Mission: \`${ctx.missionId}\``);
  if (ctx.build) lines.push(`- Build: ${ctx.build}`);
  if (ctx.failing?.length) lines.push('- Still failing:', ...ctx.failing.slice(0, 5).map((f) => `  - ${clip(f)}`));
  const cmds = (ctx.commands ?? []).filter((c) => c.trim()).slice(-MAX_COMMANDS).map(clip);
  if (cmds.length) lines.push('', `Last ${cmds.length} command${cmds.length === 1 ? '' : 's'}:`, '```bash', ...cmds, '```');
  return lines.join('\n');
}

/** The GitHub "new issue" URL for this context. */
export function reportIssueUrl(ctx: ReportContext): string {
  const url = (body: string) => `${REPO_URL}/issues/new?${new URLSearchParams({ title: reportTitle(ctx), body, labels: 'learner-report' })}`;
  let c = { ...ctx };
  let u = url(reportBody(c));
  // Drop the oldest commands until the URL fits.
  while (u.length > MAX_URL && c.commands?.length) {
    c = { ...c, commands: c.commands.slice(1) };
    u = url(reportBody(c));
  }
  return u;
}

/** Plain-text body for an email (no Markdown comment or code fences). */
export function reportEmailBody(ctx: ReportContext): string {
  return reportBody(ctx)
    .replace(/\*\*/g, '')
    .replace(/^<!--\s*(.*?)\s*-->$/m, '($1)')
    .replace(/^```\w*\n?/gm, '');
}

/** Mail clients cut long mailto: links; keep it short. */
const MAX_MAILTO = 1800;

/** A mailto: link with the report pre-filled. */
export function reportMailto(ctx: ReportContext, email = REPORT_EMAIL): string {
  const url = (c: ReportContext) => `mailto:${email}?subject=${encodeURIComponent(`[DevQuest] ${reportTitle(c)}`.trim())}&body=${encodeURIComponent(reportEmailBody(c))}`;
  let c = { ...ctx };
  let u = url(c);
  while (u.length > MAX_MAILTO && c.commands?.length) {
    c = { ...c, commands: c.commands.slice(1) };
    u = url(c);
  }
  return u;
}

/** Where "Report a problem" points: GitHub issues when the repository is public, otherwise email. */
export function reportHref(ctx: ReportContext): string {
  return REPO_PUBLIC || !REPORT_EMAIL ? reportIssueUrl(ctx) : reportMailto(ctx);
}
