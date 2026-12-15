import { useEffect, useState } from 'react';
import { packedFromHash, unpackLink } from '../../game/moveLink';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { ImportDialog } from './ImportDialog';

/**
 * The other end of "Move my progress": a link `…#move=<packed>` opens the import preview. The fragment is removed
 * from the address at once, so a reload or a shared screenshot does not carry the progress along.
 */
export function MoveReceiver() {
  const [json, setJson] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const packed = packedFromHash(window.location.hash);
    if (!packed) return;
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    unpackLink(packed).then(setJson, (e: Error) => setNote(e.message));
  }, []);
  return (
    <>
      <ImportDialog
        json={json}
        source="the link from your other address"
        event="progress-transferred"
        onClose={() => setJson(null)}
        onDone={(text) => {
          setJson(null);
          setNote(text);
        }}
      />
      <Modal open={note !== null} onClose={() => setNote(null)} title="Move my progress" actions={<Button onClick={() => setNote(null)}>OK</Button>}>
        <p>{note}</p>
      </Modal>
    </>
  );
}
