import { dockerCommands } from '../docker';
import { registerPack } from '../registry';
import './git';

registerPack('docker', dockerCommands);
