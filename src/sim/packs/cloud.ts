import { ansibleCommands } from '../ansible';
import { awsCommand } from '../aws';
import { registerPack } from '../registry';
import { terraform } from '../terraform/cli';
import './git';

registerPack('cloud', [...ansibleCommands, awsCommand, terraform]);
