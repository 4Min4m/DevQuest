import { useState } from 'react';
import aboutText from '../../content/about.md?raw';
import { isOptedOut, setOptedOut } from '../../counter';
import { APP_NAME, APP_TAGLINE, AUTHOR, REPO_PUBLIC, REPO_URL } from '../../config/site';
import { navigate } from '../router';
import { Markdown } from '../Markdown';
import { ReportLink } from '../ReportLink';

/** The About page: what the app is, how it was made, disclaimers, privacy and license. */
export function About() {
  return (
    <div className="about-page">
      <h1>About {APP_NAME}</h1>
      <p className="muted">{APP_TAGLINE}</p>
      <Markdown text={aboutText.replace(/\{APP_NAME\}/g, APP_NAME)} />
      <CounterOptOut />
      <p className="about-links">
        <ReportLink context={() => ({ where: 'the About page' })} />
        {AUTHOR.name && (
          <button className="link-button about-author-link" onClick={() => navigate({ view: 'author' })}>
            About the author
          </button>
        )}
        {REPO_PUBLIC && (
          <>
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
              Source code ↗
            </a>
            <a href={`${REPO_URL}/blob/main/LICENSE`} target="_blank" rel="noopener noreferrer">
              License ↗
            </a>
          </>
        )}
      </p>
    </div>
  );
}

/** The visitor counter's opt-out (takes effect on the next page load). */
function CounterOptOut() {
  const [out, setOut] = useState(isOptedOut);
  return (
    <label className="counter-opt-out">
      <input
        type="checkbox"
        checked={!out}
        onChange={(e) => {
          setOptedOut(!e.target.checked);
          setOut(!e.target.checked);
        }}
      />{' '}
      Count my visits anonymously (helps me see whether {APP_NAME} is used).{out ? ' Off in this browser.' : ''}
    </label>
  );
}
