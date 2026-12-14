import { useEffect } from 'react';
import { APP_NAME, APP_TAGLINE, REPO_PUBLIC, REPO_URL } from '../../config/site';
import { useStore } from 'zustand';
import { actions, progressStore } from '../state';
import { Markdown } from '../Markdown';
import { ReportLink } from '../ReportLink';
import type { PageId } from '../router';
import { OPT_OUT_MARK, PAGE_TITLES, pageMarkdown } from './pages';

/** One content page from src/content/pages/, with the visitor-counter switch on the Privacy page. */
export function ContentPage({ page }: { page: PageId }) {
  const title = PAGE_TITLES[page];
  useEffect(() => {
    const before = document.title;
    document.title = `${title} · ${APP_NAME}`;
    return () => {
      document.title = before;
    };
  }, [title]);
  const [before, after] = pageMarkdown(page).split(OPT_OUT_MARK);
  return (
    <div className={`about-page content-page page-${page}`}>
      <h1>{title}</h1>
      {page === 'about' && <p className="muted">{APP_TAGLINE}</p>}
      <Markdown text={before} newTab />
      {after !== undefined && (
        <>
          <CounterOptOut />
          <Markdown text={after} newTab />
        </>
      )}
      <p className="about-links">
        <ReportLink context={() => ({ where: `the ${title} page` })} />
        {REPO_PUBLIC && (
          <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
            Source code ↗
          </a>
        )}
      </p>
    </div>
  );
}

/** The visitor counter's switch (takes effect on the next page load). */
function CounterOptOut() {
  const out = useStore(progressStore, (s) => s.settings.analyticsOptOut);
  return (
    <label className="counter-opt-out">
      <input
        type="checkbox"
        checked={!out}
        onChange={(e) => {
          actions().setSetting('analyticsOptOut', !e.target.checked);
        }}
      />{' '}
      Count my visits anonymously (helps me see whether {APP_NAME} is used).{out ? ' Off in this browser.' : ''}
    </label>
  );
}
