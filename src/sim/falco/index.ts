/** Falco wiring (kube pack): the service's start hook, the tick that reports container activity, the CLI. */
import { registerController } from '../kube/extensions';
import { settle } from '../kube/controllers';
import { worldOf } from '../machines';
import { registerTick } from '../registry';
import { falcoTick } from './engine';

registerController(falcoTick);

// Alerts keep coming while you only look at the node (journalctl, tail): catch the cluster up after
// every command, as long as a node runs Falco.
registerTick((state) => {
  const host = state.machine ? worldOf(state) : (state.context?.host ?? state);
  if (!host?.kube || host.kube.cluster?.flavor !== 'kubeadm') return;
  if (!Object.values(host.machines ?? {}).some((m) => m.falco)) return;
  settle(host);
});

export { falco } from './cli';
export { observeExec } from './engine';
