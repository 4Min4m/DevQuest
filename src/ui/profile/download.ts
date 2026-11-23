import { dayKey } from '../../game/progress';
import { actions } from '../state';

/** Save every roadmap's progress as a JSON file and remember that it was backed up. */
export function downloadProgress(): void {
  const blob = new Blob([actions().exportJson()], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `devops-quest-progress-${dayKey(new Date())}.json`;
  a.click();
  URL.revokeObjectURL(url);
  actions().markExported();
}
