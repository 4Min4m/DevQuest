/** Platform pack: HashiCorp Vault (and later other platform tools); checks and starting state. */
import '../../sim/packs/platform';
import { newServer, rootToken, vaultState } from '../../sim/vault/api';
import { findMachine } from '../../sim/machines';
import { seedSql } from '../../sim/pg/seed';
import { dirname } from '../../sim/vfs/path';
import { Vfs } from '../../sim/vfs/vfs';
import { registerSeeder } from '../initialState';
import { SEED_KEYS } from '../packTable';
import { describePlatform, evaluatePlatform, PlatformCheck } from '../platformChecks';
import { registerChecks } from '../validators';

registerChecks('platform', { describe: (c) => describePlatform(c as PlatformCheck), evaluate: (c, state) => evaluatePlatform(c as PlatformCheck, state) });

registerSeeder('platform', {
  keys: SEED_KEYS.platform,
  before(state, spec) {
    const root = new Vfs(state.fs, { name: 'root', groups: ['root'] });
    const owner = new Vfs(state.fs, { name: state.user, groups: [state.user] });
    (spec.vault?.servers ?? []).forEach((v, i) => {
      const [host, port = '8200'] = v.addr.split(':');
      const s = newServer({ dev: v.dev, sealed: v.sealed, initialized: v.initialized, shares: v.shares, threshold: v.threshold });
      s.tls = v.tls;
      vaultState(state).servers[`${host}:${port}`] = s;
      if (host !== '127.0.0.1' && !/^\d+\.\d+\.\d+\.\d+$/.test(host)) root.writeFile('/etc/hosts', root.readFile('/etc/hosts') + `${v.ip ?? `10.0.3.${60 + i}`}\t${host}\n`);
      const addr = `${v.tls ? 'https' : 'http'}://${host}:${port}`;
      const exp = (k: string, val: string) => {
        state.vars[k] = val;
        if (!state.exported.includes(k)) state.exported.push(k);
      };
      if (v.env) exp('VAULT_ADDR', addr);
      if (v.env === 'token' && rootToken(s)) exp('VAULT_TOKEN', rootToken(s)!);
      if (v.keysFile && s.initialized) {
        owner.mkdir(dirname(v.keysFile), { parents: true });
        owner.writeFile(v.keysFile, `${s.unsealKeys.map((k, n) => `Unseal Key ${n + 1}: ${k}`).join('\n')}\n\nInitial Root Token: ${rootToken(s)}\n`);
        owner.chmod(v.keysFile, 0o600);
      }
    });
    for (const p of spec.postgres ?? []) {
      const m = findMachine(state, p.host);
      if (!m) throw new Error(`postgres seed: no machine "${p.host}"`);
      seedSql(m, p.db ?? 'postgres', p.sql);
    }
  },
});
