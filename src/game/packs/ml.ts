/** ML pack: python3 training scripts, MLflow, DVC and model serving; their checks and starting state. */
import './docker';
import './git';
import '../../sim/packs/ml';
import { generateChurn, requestJson } from '../../sim/ml/data';
import { emptyStore, mlState } from '../../sim/ml/tracking';
import { dirname } from '../../sim/vfs/path';
import { Vfs } from '../../sim/vfs/vfs';
import { registerSeeder } from '../initialState';
import { describeMl, evaluateMl, MlCheck } from '../mlChecks';
import { SEED_KEYS } from '../packTable';
import { registerChecks } from '../validators';

registerChecks('ml', { describe: (c) => describeMl(c as MlCheck), evaluate: (c, state) => evaluateMl(c as MlCheck, state) });

registerSeeder('ml', {
  keys: SEED_KEYS.ml,
  before(state, spec) {
    const root = new Vfs(state.fs, { name: 'root', groups: ['root'] });
    const owner = new Vfs(state.fs, { name: state.user, groups: [state.user] });
    for (const d of spec.datasets ?? []) {
      owner.mkdir(dirname(d.path), { parents: true });
      const csv = generateChurn(d);
      owner.writeFile(d.path, csv);
      if (d.json) {
        owner.mkdir(dirname(d.json), { parents: true });
        owner.writeFile(d.json, requestJson(csv));
      }
    }
    const servers = spec.mlflow?.servers ?? [];
    servers.forEach((key, i) => {
      mlState(state).servers[key] = emptyStore('mlflow-artifacts:', state.clock);
      const host = key.split(':')[0];
      root.writeFile('/etc/hosts', root.readFile('/etc/hosts') + `10.0.3.${50 + i}\t${host}\n`);
    });
  },
});
