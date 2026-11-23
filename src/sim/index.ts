/**
 * The whole simulator: the core plus every pack, registered eagerly. Tests and tools import this;
 * the app imports `./core` and loads packs on demand.
 */
import './packs/git';
import './packs/docker';
import './packs/kube';
import './packs/cloud';
import './packs/ops';
import './packs/ml';
import './packs/platform';
import './packs/storage';

export * from './core';
