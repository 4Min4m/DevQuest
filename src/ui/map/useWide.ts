import { useEffect, useState } from 'react';

/** The archipelago is drawn from the md breakpoint (768 px); below it the islands are a list. */
export const WIDE = '(min-width: 768px)';

export function useWide(): boolean {
  const query = () => typeof window !== 'undefined' && !!window.matchMedia?.(WIDE).matches;
  const [wide, setWide] = useState(query);
  useEffect(() => {
    const mq = window.matchMedia?.(WIDE);
    if (!mq) return;
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}
