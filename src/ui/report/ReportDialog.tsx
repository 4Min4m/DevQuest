import { useState } from 'react';
import { APP_VERSION } from '../../config/site';
import { includedCommands, reportHref, reportMailto, ReportContext, REPORTS_ON_GITHUB } from '../../game/report';
import { countEvent } from '../../counter';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import './report.css';

/**
 * "Report a mistake" (step 129b): what the report holds, before it opens. The last commands go in only when the
 * learner ticks the box (decision D7). Loaded on demand by `ReportLink`.
 */
export function ReportDialog({ context, onClose }: { context: ReportContext; onClose: () => void }) {
  const [withCommands, setWithCommands] = useState(false);
  const opts = { includeCommands: withCommands };
  const typed = includedCommands(context, { includeCommands: true });
  const failing = context.failing?.length ?? 0;
  const tab = REPORTS_ON_GITHUB ? { target: '_blank', rel: 'noopener noreferrer' } : {};
  // Counted when a report is opened in the mail app or on GitHub (step 134): only that it happened.
  const sent = () => {
    countEvent('mistake-reported');
    onClose();
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Report a mistake"
      closeButton
      className="rp"
      actions={
        <>
          {REPORTS_ON_GITHUB && (
            <Button variant="ghost" href={reportMailto(context, opts)} onClick={sent}>
              Email instead
            </Button>
          )}
          <Button href={reportHref(context, opts)} {...tab} onClick={sent}>
            {REPORTS_ON_GITHUB ? 'Open a GitHub issue ↗' : 'Write the email'}
          </Button>
        </>
      }
    >
      <p>
        {REPORTS_ON_GITHUB ? 'Opens a GitHub issue' : 'Opens an email in your mail app'} with these details filled in. You see and edit everything
        before you send it; Opsipelago sends nothing itself.
      </p>
      <dl className="rp-facts">
        <dt>Where</dt>
        <dd>{context.where}</dd>
        {context.lessonId && (
          <>
            <dt>Lesson</dt>
            <dd>
              <code>{context.lessonId}</code>
            </dd>
          </>
        )}
        {context.step && (
          <>
            <dt>Step</dt>
            <dd>{context.step}</dd>
          </>
        )}
        {failing > 0 && (
          <>
            <dt>Checks still failing</dt>
            <dd>{failing}</dd>
          </>
        )}
        {context.error && (
          <>
            <dt>Error</dt>
            <dd className="rp-error">{context.error}</dd>
          </>
        )}
        <dt>App version</dt>
        <dd>
          <code>{APP_VERSION}</code>
        </dd>
      </dl>
      {typed.length > 0 && (
        <div className="rp-commands">
          <label className="rp-check">
            <input type="checkbox" checked={withCommands} onChange={(e) => setWithCommands(e.target.checked)} />
            <span>
              Include my last commands <span className="rp-muted">({typed.length} typed in this attempt)</span>
            </span>
          </label>
          {withCommands && (
            <pre className="rp-pre" aria-label="Commands that will be included">
              {typed.join('\n')}
            </pre>
          )}
        </div>
      )}
      <p className="rp-muted">{REPORTS_ON_GITHUB ? 'GitHub issues are public: leave out anything private.' : 'Leave out anything private.'}</p>
    </Modal>
  );
}
