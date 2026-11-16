import { obsCommands } from '../obs';
import { registerPack } from '../registry';
import { securityCommands } from '../security';
import './cloud';
import './kube';
import { promChart } from '../obs/view';
import { registerView } from '../views';

registerPack('ops', [...obsCommands, ...securityCommands]);
registerView('ops', promChart);
