import { describe, expect, it } from 'vitest';
import { authorMarkdown } from './Author';

describe('author page', () => {
  it('fills in the name and a readable LinkedIn link, and drops the editing comment', () => {
    const md = authorMarkdown('<!-- note -->\n## Hi, I am {NAME}\nLinkedIn: {LINKEDIN}', { name: 'Sam', linkedin: 'https://www.linkedin.com/in/sam/' });
    expect(md).toBe('## Hi, I am Sam\nLinkedIn: [linkedin.com/in/sam](https://www.linkedin.com/in/sam/)');
  });
});
