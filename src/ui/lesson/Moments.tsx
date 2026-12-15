import { useEffect, useState, useSyncExternalStore } from 'react';
import { APP_NAME } from '../../config/site';
import { CARD_STREAKS, MOMENT_GAP_MS, type Moment } from '../../game/moments';
import { levelInfo } from '../../game/progress';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { postText } from '../components/ShareSheet';
import { AchievementShare } from '../share/AchievementShare';
import { achievementUrl, pathShare } from '../share/achievementCards';
import type { CardData } from '../components/achievementCard';
import { routePath } from '../router';
import { progressStore } from '../state';

/** The dots of a streak moment: one per day, at most a week; the last one is today. */
export function streakDots(days: number): number {
  return Math.max(1, Math.min(7, days));
}

/** Streaks that make a card (brief 4.9, tier 2); the other milestones are celebrated without one. */
export { CARD_STREAKS };

/** Whether a moment makes a card (a badge, a finished path, or a streak in CARD_STREAKS). */
export const momentShareable = (m: Moment) => m.kind === 'badge' || m.kind === 'path' || (m.kind === 'streak' && CARD_STREAKS.includes(m.days));

/** The card of a moment: tier 2 for a streak milestone or a badge, tier 4 for a path; null when it has none. */
export function momentCard(m: Moment, stats: { level: number; best: number; badges: number }, date = new Date()): Omit<CardData, 'name'> | null {
  if (m.kind === 'streak' && CARD_STREAKS.includes(m.days))
    return {
      tier: 2,
      kicker: 'Streak milestone',
      title: `${m.days} days in a row`,
      sub: 'Hands-on practice in a simulated terminal, every day.',
      stats: [
        { value: String(m.days), label: 'day streak' },
        { value: String(stats.best), label: 'best streak' },
        { value: String(stats.level), label: 'level' },
      ],
      date,
    };
  if (m.kind === 'badge')
    return {
      tier: 2,
      kicker: 'Badge unlocked',
      title: m.badge.title,
      sub: m.badge.description,
      stats: [
        { value: String(stats.badges), label: stats.badges === 1 ? 'badge' : 'badges' },
        { value: String(stats.level), label: 'level' },
        { value: String(stats.best), label: 'best streak' },
      ],
      date,
    };
  if (m.kind === 'path') return pathShare(m.path, date).card;
  return null;
}

/** The post for a moment's card. */
export function momentPost(m: Moment): string | undefined {
  if (m.kind === 'streak') return postText(`${m.days} days in a row of hands-on practice in a simulated terminal on ${APP_NAME}.`);
  if (m.kind === 'badge') return postText(`I unlocked the “${m.badge.title}” badge on ${APP_NAME}.`);
  if (m.kind === 'path') return pathShare(m.path).postText;
  return undefined;
}

function shareUrl(m: Moment): string {
  if (m.kind === 'path') return pathShare(m.path).url;
  return achievementUrl(m.kind === 'badge' ? m.badge.id : 'streak');
}

/** One moment's dialog. `onShare` (when the moment makes a card) closes it and opens the share sheet. */
export function MomentDialog({ moment, open, onClose, onShare }: { moment: Moment; open: boolean; onClose: () => void; onShare?: () => void }) {
  if (moment.kind === 'level')
    return (
      <Modal
        open={open}
        onClose={onClose}
        kind="moment"
        title="Level up"
        className="dq-moment dq-moment--level"
        art={
          <div className="dq-moment__art" aria-hidden="true">
            <span className="dq-moment__bar">
              <i />
            </span>
            <span className="dq-moment__medal">
              <span>
                <small>Level</small>
                <b>{moment.level}</b>
              </span>
            </span>
          </div>
        }
        actions={
          <Button autoFocus onClick={onClose}>
            Keep going
          </Button>
        }
      >
        <p>You reached level {moment.level}.</p>
      </Modal>
    );
  if (moment.kind === 'streak')
    return (
      <Modal
        open={open}
        onClose={onClose}
        kind="moment"
        title="Days in a row"
        className="dq-moment dq-moment--streak"
        art={
          <div className="dq-moment__art">
            <span className="dq-moment__suns" aria-hidden="true">
              {Array.from({ length: streakDots(moment.days) }, (_, i) => {
                const today = i === streakDots(moment.days) - 1;
                return <i key={i} className={today ? 'is-today' : undefined} style={{ animationDelay: `${today ? 420 : i * 60}ms` }} />;
              })}
            </span>
            <b className="dq-moment__days">{moment.days}</b>
          </div>
        }
        actions={
          <>
            <Button variant="context" tone="warning" autoFocus onClick={onClose}>
              Nice
            </Button>
            {onShare && (
              <Button variant="ghost" onClick={onShare}>
                Share
              </Button>
            )}
          </>
        }
      >
        <p>Missing a day just starts a new streak; your XP and progress stay.</p>
      </Modal>
    );
  if (moment.kind === 'path') {
    const { roadmapTitle, counts } = moment.path;
    return (
      <Modal
        open={open}
        onClose={onClose}
        title={`${roadmapTitle}: path complete`}
        className="dq-moment dq-moment--path"
        art={
          <dl className="dq-moment__counts">
            {(
              [
                [counts.lessons, 'lessons'],
                [counts.missions, 'missions'],
                [counts.bosses, 'bosses'],
              ] as const
            ).map(([n, label]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{n}</dd>
              </div>
            ))}
          </dl>
        }
        actions={
          <>
            <Button variant="secondary" autoFocus onClick={onClose}>
              Not now
            </Button>
            <Button variant="secondary" onClick={onShare}>
              Share
            </Button>
          </>
        }
      >
        <p>You finished every lesson of the {roadmapTitle} path. A card for it is ready if you want one; nothing is posted for you.</p>
      </Modal>
    );
  }
  const b = moment.badge;
  return (
    <Modal
      open={open}
      onClose={onClose}
      kind="moment"
      title={b.title}
      className="dq-moment dq-moment--badge"
      art={
        <div className="dq-moment__art">
          <span className="dq-moment__patch" aria-hidden="true">
            <span>{b.icon}</span>
          </span>
          <span className="dq-moment__label">Badge unlocked</span>
        </div>
      }
      actions={
        <>
          <Button variant="context" tone="cloud" autoFocus href={routePath({ view: 'profile', badge: b.id })} onClick={onClose}>
            See my badges
          </Button>
          {onShare && (
            <Button variant="ghost" onClick={onShare}>
              Share
            </Button>
          )}
        </>
      }
    >
      <p>{b.description}</p>
    </Modal>
  );
}

/**
 * The queue lives outside the mission screen, so moments earned just before "Next mission" still play on the next
 * screen (each mission screen renders a `MomentHost`).
 */
let queue: Moment[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
export function queueMoments(ms: Moment[]): void {
  if (!ms.length) return;
  queue = [...queue, ...ms];
  emit();
}
function shiftMoment(): void {
  queue = queue.slice(1);
  emit();
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function MomentHost() {
  const moments = useSyncExternalStore(subscribe, () => queue, () => queue);
  return <MomentQueue moments={moments} onShift={shiftMoment} />;
}

/** Whether a dialog is open (a share sheet, the report dialog, the menu...). No moment is open when this is asked. */
function anotherDialogOpen(): boolean {
  return typeof document !== 'undefined' && document.querySelector('dialog[open]') !== null;
}

/**
 * Calls `show` after `gap` ms, or, while `busy()` says another dialog is open, once it has been closed for a gap: a
 * moment never covers a sheet the player opened (on a slow machine the share sheet used to open first and a level-up
 * then landed on top of it). Returns the cancel function.
 */
export function whenNoDialog(show: () => void, busy: () => boolean = anotherDialogOpen, gap = MOMENT_GAP_MS): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const tick = () => {
    if (busy()) timer = setTimeout(tick, gap);
    else show();
  };
  timer = setTimeout(tick, gap);
  return () => clearTimeout(timer);
}

/**
 * Plays queued moments one at a time with a short gap (they never stack). `moments` is the queue; `onShift` drops
 * its first entry once that moment is over. Sharing a moment ends it and opens the share sheet; the queue waits, and
 * it also waits while any other dialog is open.
 */
export function MomentQueue({ moments, onShift }: { moments: Moment[]; onShift: () => void }) {
  const [showing, setShowing] = useState(false);
  const [sharing, setSharing] = useState<Moment | null>(null);
  const pending = moments.length > 0 && !showing && !sharing;

  useEffect(() => {
    if (!pending) return;
    return whenNoDialog(() => setShowing(true));
  }, [pending, moments]);

  const current = moments[0];
  const end = () => {
    setShowing(false);
    onShift();
  };
  const p = progressStore.getState().progress;
  const card = sharing && momentCard(sharing, { level: levelInfo(p.xp).level, best: p.streak.best, badges: Object.keys(p.badges).length });

  return (
    <>
      {current && showing && (
        <MomentDialog
          key={momentKey(current)}
          moment={current}
          open
          onClose={end}
          onShare={
            momentShareable(current)
              ? () => {
                  setSharing(current);
                  end();
                }
              : undefined
          }
        />
      )}
      {card && sharing && (
        <AchievementShare
          open
          onClose={() => setSharing(null)}
          card={card}
          postText={momentPost(sharing)}
          url={shareUrl(sharing)}
        />
      )}
    </>
  );
}

function momentKey(m: Moment): string {
  if (m.kind === 'badge') return `badge:${m.badge.id}`;
  if (m.kind === 'path') return `path:${m.path.roadmap}`;
  return `${m.kind}:${m.kind === 'level' ? m.level : m.days}`;
}
