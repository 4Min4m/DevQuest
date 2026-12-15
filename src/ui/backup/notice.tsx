import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import { progressStore } from '../state';
import { FirstVisitNotice } from './FirstVisitNotice';

/** Fired by the terminal after each command: the first-visit notice waits for the first one (design 08: not on arrival). */
export const COMMAND_EVENT = 'dq:command';

export function announceCommand(): void {
  window.dispatchEvent(new Event(COMMAND_EVENT));
}

/** Shows the notice once, after the first command. In the app shell (not loaded on demand): it must work offline. */
export function FirstVisitGate() {
  const seen = useStore(progressStore, (s) => !!s.backup.noticeSeen);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (seen) return;
    const on = () => setShow(true);
    window.addEventListener(COMMAND_EVENT, on);
    return () => window.removeEventListener(COMMAND_EVENT, on);
  }, [seen]);
  if (seen || !show) return null;
  return <FirstVisitNotice />;
}
