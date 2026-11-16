/**
 * Vite plugin: `virtual:lesson-index` is the catalog without the lesson content (ids, titles,
 * branches, prerequisites and each mission's id, title, type and XP). The app shell (skill tree,
 * profile, progress store) imports only this, so the lesson texts and the simulators can load later.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import type { Plugin } from 'vite';

const ID = 'virtual:lesson-index';
const RESOLVED = '\0' + ID;

interface RawLesson {
  id: string;
  title: string;
  branch: string;
  prerequisites?: string[];
  missions?: { id: string; title: string; type: string; xp: number }[];
}

export function lessonIndex(): Plugin {
  const root = resolve(__dirname, '../src/content');
  const files = (): { roadmap: string; path: string }[] =>
    readdirSync(root)
      .filter((d) => statSync(join(root, d)).isDirectory())
      .sort()
      .flatMap((roadmap) =>
        readdirSync(join(root, roadmap))
          .filter((f) => f.endsWith('.yaml'))
          .sort()
          .map((f) => ({ roadmap, path: join(root, roadmap, f) })),
      );
  return {
    name: 'devquest-lesson-index',
    resolveId: (id) => (id === ID ? RESOLVED : undefined),
    load(id) {
      if (id !== RESOLVED) return;
      const index = files().map(({ roadmap, path }) => {
        this.addWatchFile(path);
        const l = parse(readFileSync(path, 'utf8')) as RawLesson;
        return {
          id: l.id,
          roadmap,
          file: `./${roadmap}/${path.split('/').pop()}`,
          title: l.title,
          branch: l.branch,
          prerequisites: l.prerequisites ?? [],
          missions: (l.missions ?? []).map((m) => ({ id: m.id, title: m.title, type: m.type, xp: m.xp })),
        };
      });
      return `export default ${JSON.stringify(index)};`;
    },
    handleHotUpdate({ file, server }) {
      if (!file.startsWith(root) || !file.endsWith('.yaml')) return;
      const mod = server.moduleGraph.getModuleById(RESOLVED);
      if (mod) server.moduleGraph.invalidateModule(mod);
    },
  };
}
