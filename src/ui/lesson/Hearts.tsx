import { MAX_HEARTS } from '../../game/progress';

export function Hearts({ count }: { count: number }) {
  return (
    <span className="hearts" role="img" aria-label={`${count} of ${MAX_HEARTS} hearts left`} title="Hearts: wrong checks and destructive mistakes cost one">
      {Array.from({ length: MAX_HEARTS }, (_, i) => (
        <span key={i} className={i < count ? 'heart full' : 'heart empty'} aria-hidden>
          {i < count ? '♥' : '♡'}
        </span>
      ))}
    </span>
  );
}
