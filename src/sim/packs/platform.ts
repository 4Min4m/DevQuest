import { registerHttpProvider } from '../net';
import { registerPack } from '../registry';
import { vault } from '../vault/cli';
import { vaultProvider } from '../vault/http';

registerPack('platform', [vault]);
registerHttpProvider(vaultProvider, 5);
