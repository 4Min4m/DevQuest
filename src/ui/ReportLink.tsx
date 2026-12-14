import { REPO_PUBLIC } from '../config/site';
import { reportHref, ReportContext } from '../game/report';

/**
 * "Report a problem": opens a pre-filled report (an email while the repository is private, a GitHub
 * issue once it's public). The context is read at click time, so the report holds the commands typed
 * up to that moment. Nothing is sent by the app.
 */
export function ReportLink({ context, className }: { context: () => ReportContext; className?: string }) {
  return (
    <a
      className={className ?? 'report-link'}
      href={reportHref({ where: 'unknown' })}
      {...(REPO_PUBLIC ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      title={REPO_PUBLIC ? 'Opens a pre-filled GitHub issue (you can edit it before sending)' : 'Opens a pre-filled email in your mail app (you can edit it before sending)'}
      onClick={(e) => {
        e.currentTarget.href = reportHref(context());
      }}
    >
      ⚑ Report a problem
    </a>
  );
}
