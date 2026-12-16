import { useState } from 'react';
import { useStore } from 'zustand';
import { backupPrompt, completedMissions } from '../game/backup';
import { downloadProgress, downloadText } from './profile/download';
import { actions, progressStore } from './state';

/**
 * A gentle nudge under the header: export every 10 missions; warn when nothing is saved or the save could not be read.
 * `alertsOnly` (the landing page) keeps the warnings and leaves out the export/import nudges.
 */
export function BackupBanner({ alertsOnly = false }: { alertsOnly?: boolean }) {
  const backup = useStore(progressStore, (s) => s.backup);
  const completed = useStore(progressStore, (s) => completedMissions(s.progress));
  const persistent = useStore(progressStore, (s) => s.persistent);
  const [warnClosed, setWarnClosed] = useState(false);
  const prompt = backupPrompt(backup, completed);
  const issue = useStore(progressStore, (s) => s.issues.find((i) => i.kind === 'corrupt' || i.kind === 'newer'));

  if (issue && (issue.kind === 'corrupt' || issue.kind === 'newer')) {
    const copy = issue.backupKey;
    return (
      <div className="backup-banner warn" role="alert">
        <span>
          {issue.kind === 'corrupt'
            ? '⚠ The progress saved in this browser could not be read, so you are starting fresh. '
            : `⚠ This progress was saved by a newer version of the app (format ${issue.version}); some of it may not show here. `}
          {copy ? 'An untouched copy is kept in this browser: download it before clearing site data, and report the problem.' : 'The saved data was left untouched.'}
        </span>
        <span className="backup-actions">
          {copy && (
            <button className="primary" onClick={() => downloadText(`opsipelago-unreadable-progress.json`, actions().storedCopy(copy) ?? '')}>
              Download the copy
            </button>
          )}
          <button onClick={() => actions().dismissIssue(issue.kind)}>Dismiss</button>
        </span>
      </div>
    );
  }

  if (!persistent && !warnClosed) {
    return (
      <div className="backup-banner warn" role="status">
        <span>⚠ This browser isn't keeping data (private window or blocked storage): progress is lost when you close the tab. Export before you leave.</span>
        <span className="backup-actions">
          {completed > 0 && (
            <button className="primary" onClick={downloadProgress}>
              Export now
            </button>
          )}
          <button onClick={() => setWarnClosed(true)}>Dismiss</button>
        </span>
      </div>
    );
  }
  if (!prompt || alertsOnly) return null;
  return (
    <div className="backup-banner" role="status">
      <span>
        💾 {prompt.sinceExport} missions done since your last backup. Progress lives only in this browser — export it now and then (clearing site data erases it).
      </span>
      <span className="backup-actions">
        <button className="primary" onClick={downloadProgress}>
          Export progress
        </button>
        <button onClick={() => actions().snoozeBackup()}>Later</button>
      </span>
    </div>
  );
}
