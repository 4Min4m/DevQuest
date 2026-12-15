import { useState } from 'react';
import { ImportMode, importJson, ImportPreview, previewImport } from '../../storage/importFile';
import { countEvent } from '../../counter';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { progressStore } from '../state';

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

interface Props {
  /** The backup text; null = closed. */
  json: string | null;
  /** Where it came from, for the title ("a backup file", "the link"). */
  source: string;
  /** What a finished import is counted as (step 134): a file, or a move link. */
  event?: 'progress-imported' | 'progress-transferred';
  onClose: () => void;
  /** Called after an import, with a line to show. */
  onDone: (message: string) => void;
}

/**
 * Design 08's import rule: show what is inside before anything changes. Keep the higher of each is the default;
 * replacing everything asks a second time.
 */
export function ImportDialog({ json, source, event = 'progress-imported', onClose, onDone }: Props) {
  const [confirmReplace, setConfirmReplace] = useState(false);
  let preview: ImportPreview | null = null;
  let error: string | null = null;
  if (json !== null) {
    try {
      preview = previewImport(progressStore, json);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  const close = () => {
    setConfirmReplace(false);
    onClose();
  };
  const run = (mode: ImportMode) => {
    if (json === null) return;
    try {
      importJson(progressStore, json, mode);
      countEvent(event);
      setConfirmReplace(false);
      onDone(mode === 'merge' ? 'Imported: you kept the higher of each.' : 'Imported: the progress here was replaced.');
    } catch (e) {
      setConfirmReplace(false);
      onDone((e as Error).message);
    }
  };
  if (json === null) return null;
  if (error || !preview) {
    return (
      <Modal open onClose={close} title="This backup can't be imported" closeButton actions={<Button onClick={close}>OK</Button>}>
        <p>{error}</p>
      </Modal>
    );
  }
  const made = preview.exportedAt ? new Date(preview.exportedAt) : null;
  if (confirmReplace) {
    return (
      <Modal
        open
        onClose={() => setConfirmReplace(false)}
        title="Replace everything?"
        actions={
          <>
            <Button variant="ghost" onClick={() => setConfirmReplace(false)}>
              Back
            </Button>
            <Button onClick={() => run('replace')}>Yes, replace everything</Button>
          </>
        }
      >
        <p>
          This browser's {n(preview.here.missions, 'mission')}, {n(preview.here.badges, 'badge')} and {preview.here.xp} XP are replaced by the
          backup's {n(preview.file.missions, 'mission')}, {n(preview.file.badges, 'badge')} and {preview.file.xp} XP. This cannot be undone.
        </p>
      </Modal>
    );
  }
  return (
    <Modal
      open
      onClose={close}
      title="Before import"
      closeButton
      className="bk-import"
      actions={
        <>
          <Button variant="ghost" onClick={() => setConfirmReplace(true)}>
            Replace everything…
          </Button>
          <Button onClick={() => run('merge')}>Keep the higher of each</Button>
        </>
      }
    >
      <p>
        From {source}
        {made && !Number.isNaN(made.getTime()) ? `, made ${made.toLocaleDateString()}` : ''}: this backup has {n(preview.file.missions, 'mission')};
        this browser has {preview.here.missions}.
      </p>
      <table className="bk-compare">
        <thead>
          <tr>
            <th scope="col">
              <span className="bk-sr">Item</span>
            </th>
            <th scope="col">Backup</th>
            <th scope="col">This browser</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Missions</th>
            <td>{preview.file.missions}</td>
            <td>{preview.here.missions}</td>
          </tr>
          <tr>
            <th scope="row">Badges</th>
            <td>{preview.file.badges}</td>
            <td>{preview.here.badges}</td>
          </tr>
          <tr>
            <th scope="row">XP</th>
            <td>{preview.file.xp}</td>
            <td>{preview.here.xp}</td>
          </tr>
        </tbody>
      </table>
      <p className="bk-muted">Keep the higher of each (the default) adds what the backup has and keeps what is better here. Replace everything asks again.</p>
    </Modal>
  );
}
