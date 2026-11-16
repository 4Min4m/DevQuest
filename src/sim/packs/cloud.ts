import { ansibleCommands } from '../ansible';
import { awsCommand } from '../aws';
import { registerPack } from '../registry';
import { terraform } from '../terraform/cli';
import './git';
import { awsView } from '../aws/view';
import { registerView } from '../views';

registerPack('cloud', [...ansibleCommands, awsCommand, terraform]);
registerView('cloud', awsView);
