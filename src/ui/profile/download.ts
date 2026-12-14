import { dayKey } from '../../game/progress';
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
  downloadText(`devquest-progress-${dayKey(new Date())}.json`, actions().exportJson());
  actions().markExported();
}
