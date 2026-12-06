import { ansibleCommands } from '../ansible';
import { awsCommand } from '../aws';
import { registerPack } from '../registry';
import { terraform } from '../terraform/cli';
import { packer } from '../packer/cli';
import './git';
import { awsView } from '../aws/view';
import { registerView } from '../views';
import { wireConsole } from '../aws/console/server';

registerPack('cloud', [...ansibleCommands, awsCommand, terraform, packer]);
registerView('cloud', awsView);
wireConsole();
