/** Operations pack: Prometheus, Alertmanager, Loki and the security tools, their checks and the monitoring stack. */
import './cloud';
import './kube';
import '../../sim/packs/ops';
import { backdateRules, installStack } from '../../sim/obs/install';
import { registerSeeder } from '../initialState';
import { SEED_KEYS } from '../packTable';
import { describeOps, evaluateOps, OpsCheck } from '../opsChecks';
import { registerChecks } from '../validators';

registerChecks('ops', { describe: (c) => describeOps(c as OpsCheck), evaluate: (c, state) => evaluateOps(c as OpsCheck, state) });

registerSeeder('ops', {
  keys: SEED_KEYS.ops,
  before(state, spec) {
    if (spec.observability) installStack(state, spec.observability);
  },
  after(state, spec) {
    if (spec.observability) {
      // The mission starts now: models are relative to this moment.
      if (!state.obs) installStack(state, spec.observability);
      state.obs!.epoch = state.clock;
      state.obs!.predLog = {};
      if (spec.observability.firingSince !== undefined) backdateRules(state, spec.observability.firingSince);
    }
  },
});
