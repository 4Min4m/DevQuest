# After merging `claude/zen-keller-7xq3yy` — your to-do list

This branch holds plan steps 34–42 (9 commits on top of `main` after the merge of
`claude/great-fermi-yeldnt`). This page lists everything **you** have to do or decide; you don't need
to have read the chat. Work top to bottom; the first block takes about 15 minutes.

**What the branch adds, in one paragraph.** Learning support, so the app can teach and not only
exercise: a **"Start here"** page (how a lesson works, six learning paths — first DevOps job, LFCS,
CKA, CKAD, CKS, cloud — with your progress on each step, and what to read before each track); a
**"📖 Learn the topic"** section on all 57 hands-on lessons (the idea from scratch, a worked example
whose output is the simulator's real output and is replayed by the tests, a cheat-sheet, common
mistakes); and the **walkthrough** on notebook missions and capstone stages too. Writing the examples
turned up about a dozen simulator fidelity bugs, all fixed with tests (`bash -x`, `git push -q`,
`kubectl exec` users, rollout change-causes, Terraform `set()` variables, scheduler messages...).

---

## 1. Merge and deploy (do this first)

- [ ] **Merge the branch into `main`.** No pull request was opened (your rule). On GitHub: *Pull
      requests → New → base `main`, compare `claude/zen-keller-7xq3yy`* → merge. Or locally:

  ```bash
  git checkout main && git pull
  ```

  ```bash
  git merge --no-ff origin/claude/zen-keller-7xq3yy
  ```

  ```bash
  git push origin main
  ```

- [ ] **Watch the workflows on `main`** (Actions tab): `ci.yml` runs the typecheck, about 1730 tests
      (every lesson's reference solution, every Learn example, every capstone stage and exam task,
      and the notebook missions with Pyodide) and the first-load budget (250 kB of 300 kB).
      `deploy.yml` publishes to GitHub Pages; check that Netlify also built from `main`.
- [ ] **Open the deployed site** and try the new parts:
  - [ ] **Start here** (header): pick a path, see the first step highlighted, press *Start*.
  - [ ] In any hands-on lesson, open **📖 Learn the topic** under the theory.
  - [ ] **Projects → Stand up a server**: press **Check** twice on the first stage — *Stuck? Show
        walkthrough* appears; the stage would then pay half its XP.
  - [ ] Switch to the **ML Engineer** roadmap, first lesson: the same button after two failed checks.

## 2. Decide (each is a one-line change if you disagree)

- [ ] **Capstone stages solved with the walkthrough pay half their XP** (`assistedStageXp` in
      `src/game/walkthrough.ts`). Missions keep base XP without bonuses, as before.
- [ ] **The learning paths** in `src/content/devops/guide/start.yaml`: the order and the notes on each
      step are my proposal. The test only requires every lesson's prerequisites to come earlier in its
      path.
- [ ] **"In your notes" chapter names** in the same file (e.g. `03-Linux`, `05-Kubernetes`,
      `13-SRE-Practices`) were taken from lessons' `sources:` — check they match your vault.

## 3. Your existing progress

- [ ] Nothing to migrate: the save format is unchanged (v3). Saved capstone projects get two optional
      fields (failed checks and walkthrough for the current stage); older saves load as before.
      Exporting your progress first is still good practice (**Profile → Export**).

## 4. Read once (content written without your notes)

| What | Where | Note |
|---|---|---|
| Learn sections of all 57 hands-on lessons | the `learn:` block of each lesson in `src/content/devops/` | Written for DevOps Quest from general knowledge. The examples are checked against the simulator; the prose isn't. Skim a track you know well first. |
| Learn sections of lessons 50–55 | chaos, service mesh, Crossplane, HTTPS, cert-manager, Gateway API | Their **theory** is still a placeholder waiting for your notes; the Learn sections don't claim to be from your notes. |
| The "Start here" texts | `src/content/devops/guide/start.yaml`, `src/content/ml-engineer/guide/start.yaml` | Intro, how a lesson works, paths, what to read per track (with free official doc links). |

The rest of the content list from the previous handover still applies: ML Engineer lessons 01–04 and
lessons 50–53 need your notes; `npm run draft:lesson` drafts lessons from a note (authoring time only).

## 5. Run it locally (only if you want to)

```bash
npm ci
```

```bash
npm run fetch:python
```

```bash
npm run dev
```

- `npm test` and `npm run typecheck` before you commit; `npm run check:bundle` for the first-load budget.
- **Writing a Learn section:** add a `learn:` block between `theory:` and `missions:` (format in
  `docs/TUTORIAL.md` §10, "Learn sections"), write the example steps with `output: ''`, then let the
  simulator fill in the real output:

  ```bash
  npm run learn:output -- --write <lesson-id>
  ```

  `npm test` then fails if a simulator change ever alters that output.

## 6. Small things to know

- **Simulator gaps found this session** (worked around in the examples, listed in `docs/ROADMAP.md`
  §3): errors inside scripts say `bash:` instead of `./script.sh: line N:`; PostgreSQL has no JOIN /
  GROUP BY; `dig` can't query SOA; `docker history`, `column`, `kubectl run --overrides`, `kubectl get
  managed`/`crd` aren't simulated; the `alpine` image has no `wget`.
- If a mission rejects something that should work, the fastest fix in a new chat is: "mission `<id>`
  rejects `<command>`; expected it to pass".

## 7. Continuing in a new chat

Paste the prompt from `docs/NEXT_SESSION_PROMPT.md` (edit its list first). It points the new session
at `CLAUDE.md`, this file and `docs/ROADMAP.md`.
