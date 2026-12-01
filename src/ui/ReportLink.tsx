import { reportIssueUrl, ReportContext } from '../game/report';

/**
 * "Report a problem": opens a pre-filled GitHub issue in a new tab. The context is read at click
 * time, so the issue holds the commands typed up to that moment. Nothing is sent by the app.
 */
export function ReportLink({ context, className }: { context: () => ReportContext; className?: string }) {
  return (
    <a
      className={className ?? 'report-link'}
      href={reportIssueUrl({ where: 'unknown' })}
      target="_blank"
      rel="noopener noreferrer"
      title="Opens a pre-filled GitHub issue (you can edit it before sending)"
      onClick={(e) => {
        e.currentTarget.href = reportIssueUrl(context());
      }}
    >
      ⚑ Report a problem
    </a>
  );
}
