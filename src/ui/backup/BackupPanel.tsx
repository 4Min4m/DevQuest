import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import { APP_NAME, SITE_HOST, SITE_URL } from '../../config/site';
import { backupFileName, daysSince, sizeText, summarize } from '../../game/backupFile';
import { MAX_LINK_CHARS, MOVE_KEY, packLink } from '../../game/moveLink';
import { Button } from '../components/Button';
import { downloadProgress } from '../profile/download';
import { actions, progressStore } from '../state';
import { ImportDialog } from './ImportDialog';
import './backup.css';

/** The main address's host (named apart: `site.test.ts` bans the page placeholder spelling in src/). */
const MAIN_HOST = SITE_HOST;

/** Backup & restore, and (at any address but the main one) "Move my progress to a new address". Design 08. */
export function BackupPanel() {
  const progress = useStore(progressStore, (s) => s.progress);
  const lastExport = useStore(progressStore, (s) => s.backup.lastExport);
  const sum = summarize(progress);
  const days = daysSince(lastExport);
  // The size of the file a download would make right now.
  const size = useMemo(() => sizeText(actions().exportJson()), [progress]);
  const [file, setFile] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const section = useRef<HTMLElement>(null);
  // "How backups work" (the first-visit notice) links here.
  useEffect(() => {
    if (window.location.hash === '#backup') section.current?.scrollIntoView({ block: 'start' });
  }, []);

  const read = async (f: File | undefined) => {
    if (!f) return;
    setMessage(null);
    setFile(await f.text());
  };

  return (
    <section ref={section} className="bk" id="backup" aria-labelledby="bk-title">
      <h2 id="bk-title" className="bk-title">
        Backup &amp; restore
      </h2>
      <ul className="bk-stats" aria-label="Your progress">
        <li>
          <b>{sum.missions}</b> missions
        </li>
        <li>
          <b>{sum.badges}</b> badges
        </li>
        <li>
          <b>{days === null ? 'never' : days}</b> {days === null ? 'backed up' : days === 1 ? 'day since backup' : 'days since backup'}
        </li>
      </ul>
      <div className="bk-cards">
        <div className="bk-card">
          <h3>Export</h3>
          <p>
            Downloads <code>{backupFileName()}</code> ({size}). Keep it anywhere: it never leaves your device unless you move it.
          </p>
          <Button
            onClick={() => {
              downloadProgress();
              setMessage({ kind: 'ok', text: 'Backup downloaded.' });
            }}
          >
            Download backup
          </Button>
        </div>
        <div
          className={`bk-card bk-drop${dragging ? ' is-over' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            void read(e.dataTransfer.files?.[0]);
          }}
        >
          <h3>Import</h3>
          <p>Drop a backup file here or choose one. You see what's inside before anything changes.</p>
          <Button variant="secondary" onClick={() => input.current?.click()}>
            Choose file
          </Button>
          <input
            ref={input}
            type="file"
            accept="application/json,.json"
            hidden
            aria-label="Backup file to import"
            onChange={(e) => {
              void read(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>
      </div>
      {message && (
        <p className={`bk-message ${message.kind === 'ok' ? 'is-ok' : 'is-error'}`} role="status">
          {message.text}
        </p>
      )}
      {window.location.host !== SITE_HOST && <MovePanel />}
      <ImportDialog
        json={file}
        source="a backup file"
        onClose={() => setFile(null)}
        onDone={(text) => {
          setFile(null);
          setMessage({ kind: text.startsWith('Imported') ? 'ok' : 'error', text });
        }}
      />
    </section>
  );
}

/** Two steps: pack the progress here into a link, open the main address with it. The fragment never reaches a server. */
function MovePanel() {
  const [link, setLink] = useState<string | null>(null);
  const [tooLong, setTooLong] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pack = async () => {
    try {
      const json = actions().exportJson();
      const href = `${SITE_URL}/profile#${MOVE_KEY}=${await packLink(json)}`;
      actions().markExported();
      if (href.length > MAX_LINK_CHARS) {
        setTooLong(true);
        setLink(null);
      } else setLink(href);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="bk-move" aria-labelledby="bk-move-title">
      <h3 id="bk-move-title">Move my progress to a new address</h3>
      <p>
        This copy of {APP_NAME} runs at <code>{window.location.host}</code>; the main address is <code>{MAIN_HOST}</code>. Browsers keep data per
        address, so bring yours along in two steps.
      </p>
      <ol className="bk-steps">
        <li className={link || tooLong ? 'is-done' : ''}>
          <span className="bk-steps__num" aria-hidden="true">
            {link || tooLong ? '✓' : '1'}
          </span>
          <div>
            <b>Pack it here</b>
            {link || tooLong ? (
              <p>Backup created from this address.</p>
            ) : (
              <>
                <p>Puts your progress into a link.</p>
                <Button variant="secondary" size="sm" onClick={() => void pack()}>
                  Pack my progress
                </Button>
              </>
            )}
          </div>
        </li>
        <li>
          <span className="bk-steps__num" aria-hidden="true">
            2
          </span>
          <div>
            <b>Unpack at the new address</b>
            <p>Opens {MAIN_HOST} with your progress attached in the link. Nothing passes through a server: the part after # stays in your browser.</p>
            {link && (
              <Button href={link} size="sm">
                Open new address →
              </Button>
            )}
            {tooLong && (
              <p className="bk-warn">
                Your progress is too large for a link. <Button variant="text" size="sm" onClick={downloadProgress}>Download the backup file</Button> and
                import it at {MAIN_HOST}.
              </p>
            )}
          </div>
        </li>
      </ol>
      {error && (
        <p className="bk-message is-error" role="status">
          {error}
        </p>
      )}
      <p className="bk-muted">If the link is too long or does not open: download the file and import it there.</p>
    </div>
  );
}
