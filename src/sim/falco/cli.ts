/** The `falco` binary on a node: --version, -L (list rules), -V (validate rules files). It runs as a service. */
import type { CommandDef } from '../shell/types';
import { FALCO_VERSION } from './defaults';
import { loadFalco } from './engine';
import { compile, FalcoLoadError, loadRules, type RuleSet } from './rules';

export const falco: CommandDef = {
  name: 'falco',
  summary: 'runtime security (runs as the falco service; --version, -L, -V FILE)',
  run(ctx) {
    if (!ctx.vfs.exists('/usr/bin/falco')) {
      ctx.err('falco: command not found\n');
      return 127;
    }
    const a = ctx.args;
    if (a.includes('--version')) {
      ctx.out(`Falco version: ${FALCO_VERSION}\nLibs version:  0.18.2\nPlugin API:    3.7.0\nEngine:        0.43.0\nDriver:\n  API version:    8.0.0\n  Schema version: 2.0.0\n  Default driver: 7.3.0+driver\n`);
      return 0;
    }
    if (a.includes('-L') || a.includes('--list')) {
      const r = loadFalco(ctx.state);
      if ('error' in r) {
        ctx.err(r.error.join('\n') + '\n');
        return 1;
      }
      ctx.out(r.ok.rules.rules.filter((x) => x.enabled !== false).map((x) => `${x.rule}\n    ${(x.desc ?? '').replace(/\s+/g, ' ').trim()}\n`).join('\n'));
      return 0;
    }
    const vi = a.findIndex((x) => x === '-V' || x === '--validate');
    if (vi >= 0) {
      const files = a.slice(vi + 1).filter((x) => !x.startsWith('-'));
      // Validate on top of the default rules, as Falco would load them.
      const set: RuleSet = { lists: {}, macros: {}, rules: [] };
      let out = 'Validating rules file(s):\n' + files.map((f) => `   ${f}\n`).join('');
      let code = 0;
      for (const f of ['/etc/falco/falco_rules.yaml', ...files.filter((x) => x !== '/etc/falco/falco_rules.yaml')]) {
        let text: string;
        try {
          text = ctx.vfs.readFile(ctx.resolve(f));
        } catch {
          out += `${f}: Invalid\nCould not read rules file ${f}\n`;
          code = 1;
          continue;
        }
        try {
          loadRules(set, f, text);
          for (const r of set.rules) if (r.enabled !== false) compile(r.condition, set);
          if (files.includes(f)) out += `${f}: Ok\n`;
        } catch (e) {
          const detail = e instanceof FalcoLoadError ? e.detail : `LOAD_ERR_COMPILE_CONDITION (Error compiling condition): ${(e as Error).message}`;
          out += `${f}: Invalid\n1 Errors:\n------\n${detail}\n`;
          code = 1;
        }
      }
      ctx.out(out);
      return code;
    }
    ctx.err('opsipelago: falco runs as a service here: sudo systemctl restart falco, then journalctl -u falco (falco --version, -L and -V FILE work on the command line)\n');
    return 1;
  },
};
