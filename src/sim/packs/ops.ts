import { obsCommands } from '../obs';
import { registerPack } from '../registry';
import { securityCommands } from '../security';
import './cloud';
import './kube';

registerPack('ops', [...obsCommands, ...securityCommands]);
