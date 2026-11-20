# After merging `claude/gifted-galileo-y3uoea` — your to-do list

This branch holds 31 commits (plan steps 1–16, except step 13, which waits for your ML notes). This page
lists everything **you** have to do or decide. You don't need to have read the chat. Work top to
bottom; the first block takes about 15 minutes.

---

## 1. Merge and deploy (do this first)

- [ ] **Merge the branch into `main`.** No pull request was opened (your rule). On GitHub: *Pull
      requests → New → base `main`, compare `claude/gifted-galileo-y3uoea`* → merge. Or locally:

  ```bash
  git checkout main && git pull
  ```

  ```bash
  git merge --no-ff origin/claude/gifted-galileo-y3uoea
  ```

  ```bash
  git push origin main
  ```

- [ ] **Watch the two workflows on `main`** (Actions tab):
  - `ci.yml`: typecheck + about 1360 tests. It downloads Pyodide (about 30 MB, cached after the first
    run) because the notebook tests are required in CI (`REQUIRE_PYODIDE=1`).
  - `deploy.yml`: builds and publishes to GitHub Pages. If Pages was never enabled: *Settings → Pages
    → Source: GitHub Actions*, then re-run the workflow.
- [ ] **Open the deployed site** and play one mission from each kind: a Linux lesson, a Kubernetes
      lesson, a notebook lesson (ML Engineer roadmap) and one practice exam. The first visit to an ML
      lesson downloads Python (Pyodide) once; after that it works offline.
- [ ] Optionally **delete the branch** after the merge.

## 2. Your existing progress

- [ ] **Export your progress first** (Profile → Export) if you have any in the deployed app. Saves moved
      to format v3 (one profile per roadmap). Old v1/v2 saves and export files are migrated into the
      DevOps profile automatically, but a backup costs nothing.

## 3. Run it locally (only if you want to)

```bash
npm ci
```

```bash
npm run fetch:python
```

```bash
npm run dev
```

- `npm run fetch:python` downloads Pyodide into `public/pyodide/` (git-ignored). Without it everything
  works except notebook missions, and `notebooks.test.ts` is skipped locally.
- `npm test` and `npm run typecheck` before you commit. `npm run check:bundle` keeps the first load
  under 300 kB (it is about 231 kB now).
- `npm run sim -- 'kubectl get pods' 'docker ps'` drives the simulator from a real terminal. It is
  handy for trying commands quickly.

## 4. Content that is waiting for your notes

These lessons were written without your Obsidian notes. Their **missions are tested and work**; their
**theory text** needs your review or replacement.

| Lesson(s) | State | What to do |
|---|---|---|
| ML Engineer 01–04 (`src/content/ml-engineer/`) | Sample lessons; `sources:` says "TODO: your notes" | Replace with lessons drafted from your notes (see §5). Keep or adapt the missions. |
| 50 Chaos engineering, 51 Service mesh, 52 Crossplane, 53 HTTPS with nginx | Theory starts with "Placeholder theory until the owner's notes…" | Rewrite the theory from your notes, and fix `sources:` to point at the real note paths. |
| 45 Vault, 46 PostgreSQL, 47 Kafka, 48 FinOps, 49 Packer | `sources:` name the vault chapter I *expected*, but I wrote the theory from general knowledge | Skim the theory; correct the `sources:` paths if your vault uses other names. |
| Step 13 (ML roadmap I: Python & data → statistics → classical ML) | Not started (blocked) | Give me (or the drafting script) the notes. |

## 5. Drafting lessons from your notes (when you're ready)

- [ ] Get an Anthropic API key. This is the only paid part, and it runs at **authoring time** only; the
      app itself never calls an API.
- [ ] Draft a lesson from a note:

  ```bash
  ANTHROPIC_API_KEY=... npm run draft:lesson -- path/to/note.md --roadmap ml-engineer --branch python-basics --id python-basics
  ```

  Add `--prereq <lesson-id>` for a hands-on lesson. The draft is checked like a published lesson
  (schema, unique ids, every reference solution played in the simulator); problems go back to Claude
  for another round (`--rounds`), and the result is written to `drafts/<id>.yaml`. Review it, move it into
  `src/content/<roadmap>/`, add the branch to `src/game/roadmaps.ts` and to the expected list in
  `content.test.ts`, then run `npm test`.
- [ ] Never put real secrets in lessons. Fake keys go through `FAKE_SECRETS` in
      `src/content/index.ts`.

## 6. Small things to know while you practise

- Progress lives in your browser only (localStorage, plus IndexedDB for capstones). **Export now and
  then.** Clearing site data erases it.
- When a command or flag isn't supported, the terminal says "devquest: … not simulated". That is
  expected. Note the ones you miss and add them to `docs/ROADMAP.md` §4.
- Interview Mode, the daily mission, recall challenges and the recommendations all use your local
  progress, so they get better the more you play.
- If a mission feels wrong (a correct answer is rejected), the fastest fix in a new chat is:
  "mission `<id>` rejects `<command>`; expected it to pass". Every mission has a tested reference
  solution, so this is usually a missing alternative path.

## 7. Continuing in a new chat

Paste the prompt from `docs/NEXT_SESSION_PROMPT.md`. It points the new session at `CLAUDE.md`, this
file and `docs/ROADMAP.md`.
