/** Storage pack: disks, partitions, filesystems, LVM and swap; checks and starting state. */
import '../../sim/packs/storage';
import { seedStorage } from '../../sim/storage/seed';
import { registerSeeder } from '../initialState';
import { SEED_KEYS } from '../packTable';
import { describeStorage, evaluateStorage, StorageCheck } from '../storageChecks';
import { registerChecks } from '../validators';

registerChecks('storage', { describe: (c) => describeStorage(c as StorageCheck), evaluate: (c, state) => evaluateStorage(c as StorageCheck, state) });

registerSeeder('storage', {
  keys: SEED_KEYS.storage,
  before(state, spec) {
    if (spec.storage) seedStorage(state, spec.storage.disks);
  },
});
