import aboutText from '../../content/about.md?raw';
import { APP_NAME, APP_TAGLINE, REPO_URL } from '../../brand';
import { Markdown } from '../Markdown';
import { ReportLink } from '../ReportLink';

/** The About page: what the app is, how it was made, disclaimers, privacy and license. */
export function About() {
  return (
    <div className="about-page">
      <h1>About {APP_NAME}</h1>
      <p className="muted">{APP_TAGLINE}</p>
      <Markdown text={aboutText.replace(/\{APP_NAME\}/g, APP_NAME)} />
      <p className="about-links">
        <ReportLink context={() => ({ where: 'the About page' })} />
        <a href={REPO_URL} target="_blank" rel="noopener noreferrer">
          Source code ↗
        </a>
        <a href={`${REPO_URL}/blob/main/LICENSE`} target="_blank" rel="noopener noreferrer">
          License ↗
        </a>
      </p>
    </div>
  );
}
