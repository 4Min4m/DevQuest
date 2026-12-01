import type { ReadingLink } from '../../game/types';

/** A lesson's "Further reading": free official documentation, opened in a new tab (never fetched). */
export function FurtherReading({ links }: { links: ReadingLink[] }) {
  return (
    <details className="theory further-reading">
      <summary>📚 Further reading</summary>
      <ul className="reading-links">
        {links.map((l) => (
          <li key={l.url}>
            <a href={l.url} target="_blank" rel="noopener noreferrer">
              {l.title} ↗
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
