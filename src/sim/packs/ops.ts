import { obsCommands } from '../obs';
import { registerPack } from '../registry';
import { securityCommands } from '../security';
import { crossplaneCli } from '../crossplane/cli';
import { wireCrossplane } from '../crossplane/controller';
import './cloud';
import './kube';
import { promChart } from '../obs/view';
import { registerView } from '../views';
import { wirePrometheusWeb } from '../obs/web';

wireCrossplane();
registerPack('ops', [...obsCommands, ...securityCommands, crossplaneCli]);
registerView('ops', promChart);
wirePrometheusWeb();
