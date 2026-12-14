import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import '../../src/sim/index';
import { FROM_CODE, versionIn, versionsPage, VERSIONS_PAGE } from './versions';

describe('Versions this content follows', () => {
  it('versions read from the code are still in the code', () => {
    for (const r of FROM_CODE) {
      const text = readFileSync(join(__dirname, '../..', r.file), 'utf8');
      for (const v of r.version.split(', ')) expect(text, `${r.tool} ${v} in ${r.file}`).toContain(v.replace(' LTS', ''));
    }
  });

  it('the Sources page table is current (rerun npm run accuracy)', () => {
    expect(readFileSync(VERSIONS_PAGE, 'utf8')).toBe(versionsPage());
  });

  it('takes the first version number of a line', () => {
    expect(versionIn('aws-cli/2.22.2 Python/3.12.6')).toBe('2.22.2');
    expect(versionIn('GNU bash, version 5.2.21(1)-release')).toBe('5.2.21');
    expect(versionIn('v3.16.2+g13654a5')).toBe('v3.16.2');
  });
});
