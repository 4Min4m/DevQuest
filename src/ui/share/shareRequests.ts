/**
 * Asks the app's share host (`Celebrations`, mounted once by the shell) to open the share sheet, so a toast's
 * "Share" works on any page and a win screen needs no sheet of its own. One request at a time; a new one replaces it.
 */
import type { ShareItem } from './achievementCards';

let current: ShareItem | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const shareRequests = {
  get: () => current,
  open(item: ShareItem) {
    current = item;
    emit();
  },
  close() {
    current = null;
    emit();
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};
