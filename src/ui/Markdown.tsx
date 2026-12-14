import { marked } from 'marked';
import { useMemo } from 'react';

marked.use({ gfm: true, breaks: false });

/**
 * Renders lesson markdown. Content is bundled with the app (never user input),
 * so the HTML is trusted.
 */
export function Markdown({ text, className, newTab }: { text: string; className?: string; newTab?: boolean }) {
  const html = useMemo(() => {
    const out = marked.parse(text, { async: false }) as string;
    // Links that leave the app (other sites, files) open in a new tab, so the app stays open; #/ routes and
    // mailto: links stay as they are.
    return newTab ? out.replace(/<a href="(?!#|mailto:)/g, '<a target="_blank" rel="noopener noreferrer" href="') : out;
  }, [text, newTab]);
  return <div className={`md ${className ?? ''}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
