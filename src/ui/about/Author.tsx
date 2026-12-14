import authorText from '../../content/author.md?raw';
import { AUTHOR } from '../../config/site';
import { Markdown } from '../Markdown';

/** Whether the author page is filled in (it and its links stay hidden until then). */
export const hasAuthorPage = (): boolean => !!AUTHOR.name.trim();

/** The text of the author page with the name and LinkedIn link filled in. */
export function authorMarkdown(text: string, author: { name: string; linkedin: string }): string {
  const link = author.linkedin ? `[${author.linkedin.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}](${author.linkedin})` : '';
  return text
    .replace(/<!--[\s\S]*?-->\s*/g, '')
    .replace(/\{NAME\}/g, author.name)
    .replace(/\{LINKEDIN\}/g, link);
}

/** "About the author": a short introduction and the LinkedIn profile. */
export function Author() {
  return (
    <div className="about-page author-page">
      <Markdown text={authorMarkdown(authorText, AUTHOR)} />
      {AUTHOR.linkedin && (
        <p className="about-links">
          <a href={AUTHOR.linkedin} target="_blank" rel="noopener noreferrer">
            LinkedIn profile ↗
          </a>
        </p>
      )}
    </div>
  );
}
