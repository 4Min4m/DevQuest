import { backupFileName } from '../../game/backupFile';
import { countEvent } from '../../counter';
import { actions } from '../state';

/** Download text as a file (made in the browser; nothing is sent anywhere). */
export function downloadText(name: string, text: string, type = 'application/json'): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Save every roadmap's progress as a JSON file and remember that it was backed up. */
export function downloadProgress(): void {
  downloadText(backupFileName(), actions().exportJson());
  actions().markExported();
  countEvent('progress-exported');
}
