import { ACHIEVEMENT_DISCLAIMER, APP_NAME, APP_TAGLINE } from '../../config/site';
import { findAchievementPage } from '../../game/achievementPages';
import { Button } from '../components/Button';
import { NotFound } from '../NotFound';
import { routePath } from '../router';
import { useProgress, useRoadmap } from '../state';
import { archipelago, currentWaypoint } from '../../game/archipelago';
import { catalog, catalogOf } from '../../content/catalog';
import './achievement.css';

/**
 * The public page of an achievement type (step 133a, brief §4.9): a shared link opens it. It says what the achievement
 * is and how it is earned, with the honest line from the cards, and invites the visitor in. Someone who earned the
 * badge also gets the date and a link to it on their profile.
 */
export function AchievementView({ id }: { id: string }) {
  const page = findAchievementPage(id);
  const progress = useProgress();
  const { roadmap } = useRoadmap();
  const earned = page?.kind === 'badge' ? progress.badges[page.id] : undefined;
  // The next open mission on the visitor's map (for a newcomer, the first mission of Base Camp).
  const here = currentWaypoint(archipelago(progress, catalog, catalogOf), roadmap.id);
  const start = here ? routePath({ view: 'lesson', lessonId: here.lessonId, mission: 0 }) : routePath({ view: 'tree' });
  if (!page) return <NotFound path={routePath({ view: 'achievement', id })} />;
  return (
    <div className="ac-page">
      <article className="ac-card">
        <span className="ac-icon" aria-hidden>
          {page.icon}
        </span>
        <p className="ac-eyebrow">{page.kind === 'badge' ? 'Badge' : 'Achievement'}</p>
        <h1 className="ac-title">{page.title}</h1>
        <p className="ac-text">{page.text}</p>
        <p className="ac-honest">{ACHIEVEMENT_DISCLAIMER}</p>
        {earned && (
          <p className="ac-earned">
            You earned this on {earned.slice(0, 10)}.{' '}
            <a href={routePath({ view: 'profile', badge: page.id })}>See it on your profile</a>
          </p>
        )}
      </article>
      <section className="ac-invite" aria-labelledby="ac-invite-title">
        <h2 id="ac-invite-title" className="ac-invite__title">
          What is {APP_NAME}?
        </h2>
        <p>{APP_TAGLINE} Free, no account, and it runs in your browser: every tool is simulated.</p>
        <div className="ac-invite__actions">
          <Button href={start}>{Object.keys(progress.missions).length ? 'Continue where you left off' : 'Try the first mission'}</Button>
          <Button variant="secondary" href={routePath({ view: 'lessons' })}>
            See every lesson
          </Button>
        </div>
      </section>
    </div>
  );
}
