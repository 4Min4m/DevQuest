import { argoCommands } from '../argocd';
import { ciCommands, setRunnerShellFactory } from '../ci';
import { createShell } from '../core';
import { helmCommands } from '../helm';
import { kubeCommands, setPodShellFactory } from '../kube';
import { registerPack } from '../registry';
import './docker';

registerPack('kube', [...kubeCommands, ...helmCommands, ...ciCommands, ...argoCommands]);

// Commands inside pods (shell images, kubectl exec) and on CI runner machines run through the same shell.
setPodShellFactory((state) => createShell(state));
setRunnerShellFactory((state) => createShell(state));
