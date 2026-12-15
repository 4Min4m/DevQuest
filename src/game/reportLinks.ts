/**
 * The small part of "Report a mistake" / "Suggest a lesson" (step 129b) that the app shell needs: where reports go
 * and the plain links. The report builder itself (`report.ts`) loads with the report dialog.
 */
import { APP_NAME, APP_VERSION, REPO_PUBLIC, REPO_URL, REPORT_EMAIL } from '../config/site';

/** The issue forms, by file name; `report.test.ts` checks their field ids against `reportFields`. */
export const TEMPLATES = { mistake: 'content-mistake.yml', bug: 'bug.yml', lesson: 'lesson-request.yml' } as const;

/** Whether reports open GitHub issues (the repository is public, decision D1) rather than an email. */
export const REPORTS_ON_GITHUB = REPO_PUBLIC || !REPORT_EMAIL;

const mail = (subject: string, body: string) => `mailto:${REPORT_EMAIL}?subject=${encodeURIComponent(`[${APP_NAME}] ${subject}`)}&body=${encodeURIComponent(body)}`;

/** A report with only the version: the link's own href, used when the dialog cannot load (offline). */
export function plainReportHref(where: string, version = APP_VERSION): string {
  if (REPORTS_ON_GITHUB) return `${REPO_URL}/issues/new?${new URLSearchParams({ template: TEMPLATES.bug, title: 'Bug: ', where, version })}`;
  return mail('Report', ['What happened?', '', '', '---', `Where: ${where}`, `App version: ${version}`].join('\n'));
}

/** "Suggest a lesson": the lesson request form, or an email with its questions. */
export function suggestLessonHref(version = APP_VERSION): string {
  if (REPORTS_ON_GITHUB) return `${REPO_URL}/issues/new?${new URLSearchParams({ template: TEMPLATES.lesson, title: 'Lesson request: ', version })}`;
  return mail('Lesson request', ['Topic:', '', 'Career path:', '', 'What would you practise?', '', '', 'Links (optional):', '', '---', `App version: ${version}`].join('\n'));
}
