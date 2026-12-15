import { useSyncExternalStore } from 'react';
import { ToastRegion } from '../components/Toast';
import { AchievementShare } from './AchievementShare';
import { shareRequests } from './shareRequests';

/**
 * The app's toasts (lesson complete, mission milestones) and the share sheet any page can ask for. Loaded by the
 * shell after the first paint (a lazy chunk), so the first load stays small.
 */
export function Celebrations() {
  const item = useSyncExternalStore(shareRequests.subscribe, shareRequests.get, shareRequests.get);
  return (
    <>
      <ToastRegion />
      {item && <AchievementShare key={item.url + item.card.title} open onClose={shareRequests.close} card={item.card} postText={item.postText} url={item.url} />}
    </>
  );
}
