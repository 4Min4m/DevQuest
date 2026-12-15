import { Button } from '../components/Button';
import type { WinShare } from './celebrate';
import { shareRequests } from './shareRequests';

/** Tier 3 on a win screen: a secondary button per finished stage of the path; the sheet opens only when pressed. */
export function WinShareButtons({ shares }: { shares?: WinShare[] }) {
  if (!shares?.length) return null;
  return (
    <>
      {shares.map((s) => (
        <Button key={s.label} variant="secondary" onClick={() => shareRequests.open(s.item)}>
          {s.label}
        </Button>
      ))}
    </>
  );
}
