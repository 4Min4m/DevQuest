/** Git pack: the git command, its checks and hosted remotes in a mission's starting state. */
import '../../sim/packs/git';
import { newRepo } from '../../sim/git';
import { treeFromFlat, writeBlob, writeCommit } from '../../sim/git/objects';
import type { Repo } from '../../sim/git/types';
import { describeGit, evaluateGit, GitCheck } from '../gitChecks';
import { registerSeeder } from '../initialState';
import { SEED_KEYS } from '../packTable';
import { registerChecks } from '../validators';

/** Give a hosted remote an initial commit with these files. */
function seedRemote(remote: Repo, branch: string, files: Record<string, string>, message: string, clock: number): void {
  const flat: Record<string, { sha: string; mode: '100644' | '100755' }> = {};
  for (const [path, content] of Object.entries(files)) flat[path] = { sha: writeBlob(remote.objects, content), mode: path.endsWith('.sh') ? '100755' : '100644' };
  const who = { name: 'Acme Dev', email: 'dev@acme.test', time: Math.floor(clock / 1000) - 86400 };
  const sha = writeCommit(remote.objects, { tree: treeFromFlat(remote.objects, flat), parents: [], author: who, committer: who, message });
  remote.heads[branch] = sha;
}

registerChecks('git', { describe: (c) => describeGit(c as GitCheck), evaluate: (c, state) => evaluateGit(c as GitCheck, state) });

registerSeeder('git', {
  keys: SEED_KEYS.git,
  before(state, spec) {
    for (const h of spec.gitHosted ?? []) {
      const remote = newRepo(h.url, h.branch ?? 'main', true);
      (state.git ??= { repos: {}, remotes: {} }).remotes[h.url] = remote;
      if (h.files) seedRemote(remote, h.branch ?? 'main', h.files, h.message ?? 'Initial commit', state.clock);
    }
  },
  after(state, spec) {
    // Branch protection applies after setup, so setup itself can seed the protected branches.
    for (const h of spec.gitHosted ?? []) {
      const remote = state.git?.remotes[h.url];
      if (remote && h.protected) remote.protectedBranches = [...h.protected];
    }
  },
});
