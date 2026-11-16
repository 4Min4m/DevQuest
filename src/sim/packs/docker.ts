import { dockerCommands } from '../docker';
import { registerPack } from '../registry';
import './git';
import { dockerView } from '../docker/view';
import { registerView } from '../views';

registerPack('docker', dockerCommands);
registerView('docker', dockerView);
