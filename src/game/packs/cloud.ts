/** Cloud pack: AWS, Terraform and Ansible, their checks and the AWS account of a starting state. */
import './git';
import '../../sim/packs/cloud';
import { createAwsState, DEFAULT_KEY } from '../../sim/aws/api';
import { seedAwsResources } from './awsSeed';
import { seedIam } from './iamSeed';
import { identityOf } from '../../sim/shell/identity';
import { Vfs } from '../../sim/vfs/vfs';
import { describeInfra, evaluateInfra, InfraCheck } from '../infraChecks';
import { registerSeeder } from '../initialState';
import { SEED_KEYS } from '../packTable';
import { registerChecks } from '../validators';

registerChecks('cloud', { describe: (c) => describeInfra(c as InfraCheck), evaluate: (c, state) => evaluateInfra(c as InfraCheck, state) });

registerSeeder('cloud', {
  keys: SEED_KEYS.cloud,
  before(state, spec) {
    if (spec.aws) {
      state.aws = createAwsState({ users: spec.aws.users });
      const ownKeys = new Set(Object.values(spec.aws.keys ?? {}).map((k) => k.user));
      for (const [id, k] of Object.entries(state.aws.keys)) if (ownKeys.has(k.user) && id !== DEFAULT_KEY.id) delete state.aws.keys[id];
      for (const [id, k] of Object.entries(spec.aws.keys ?? {})) state.aws.keys[id] = { ...k, status: 'Active', created: state.clock - 200 * 86400000 };
      if (spec.aws.configured !== false) {
        const home = state.vars.HOME;
        const learner = new Vfs(state.fs, identityOf(state), () => state.clock);
        learner.mkdir(`${home}/.aws`, { parents: true });
        learner.writeFile(`${home}/.aws/credentials`, `[default]\naws_access_key_id = ${DEFAULT_KEY.id}\naws_secret_access_key = ${DEFAULT_KEY.secret}\n`);
        learner.writeFile(`${home}/.aws/config`, `[default]\nregion = ${spec.aws.region ?? 'us-east-1'}\noutput = json\n`);
      }
      if (spec.aws.console) {
        for (const u of Object.values(state.aws.users)) delete u.login;
        delete state.aws.console?.lab;
        for (const [user, v] of Object.entries(spec.aws.console)) {
          const l = typeof v === 'string' ? { password: v } : v;
          if (state.aws.users[user]) state.aws.users[user].login = { password: l.password, reset: !!l.reset, created: state.clock - 30 * 86400000 };
        }
      }
      seedIam(state, spec.aws);
      seedAwsResources(state, spec.aws);
      if (spec.aws.demand) state.aws.demand = { ...spec.aws.demand };
    }
  },
});
