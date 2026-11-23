# After merging `claude/great-fermi-yeldnt` — your to-do list

This branch holds plan steps 17–33 (37 commits on top of `main`). This page lists everything **you**
have to do or decide; you don't need to have read the chat. Work top to bottom; the first block takes
about 15 minutes.

**What the branch adds, in one paragraph.** Fidelity and shell gaps (arrays, background jobs,
`getopts`, process substitution, a GNU `sed` engine, `jq`, hashes, `scp`...), a backup reminder,
two capstones (*Stand up a server*, *Run a Kubernetes platform*), cert-manager with a simulated Let's
Encrypt, the Gateway API, CKAD/CKS practice exams with history, **exam simulators** for the CKA, CKAD
and CKS (kubeadm clusters whose nodes you `ssh` to: kubelet, static pods, etcd backup/restore, kubeadm
upgrade, Pod Security, audit logs, encryption at rest, AppArmor), routed Linux networks (`ip`,
`sysctl`, `netplan`), Kustomize, disks/LVM/swap (a new `storage` pack), runtime and supply-chain
security (RuntimeClass/gVisor, ValidatingAdmissionPolicy with CEL, Falco, `syft`, `cosign`),
ResourceQuota/LimitRange, seven new lessons (56–62) and the **"Stuck? Show walkthrough"** button.

---

## 1. Merge and deploy (do this first)

- [ ] **Merge the branch into `main`.** No pull request was opened (your rule). On GitHub: *Pull
      requests → New → base `main`, compare `claude/great-fermi-yeldnt`* → merge. Or locally:

  ```bash
  git checkout main && git pull
  ```

  ```bash
  git merge --no-ff origin/claude/great-fermi-yeldnt
  ```

  ```bash
  git push origin main
  ```

- [ ] **Watch the workflows on `main`** (Actions tab): `ci.yml` runs the typecheck, about 1640 tests
      (including every lesson's reference solution) and the first-load budget; it downloads Pyodide
      (about 30 MB, cached) because the notebook tests are required in CI. `deploy.yml` publishes to
      GitHub Pages. You also host on Netlify: check that its build ran from `main`.
- [ ] **Open the deployed site** and play one mission of each new kind: an exam simulator task
      (*Exams → Simulators*), the Kustomize lesson, *Disks, LVM & Swap*, *Runtime & supply-chain
      security* (the Falco mission) and *Quotas & limits*. On a free mission, fail **Check** twice to see
      the walkthrough button.
- [ ] Optionally **delete the branch** after the merge.

## 2. Your existing progress

- [ ] **Export your progress first** (Profile → Export) if you have any in the deployed app. The save
      format did not change (v3); missions solved with the walkthrough get an `assisted` flag, which old
      saves simply don't have.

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
  under 300 kB (it is about 249 kB now).
- `npm run sim -- 'kubectl get pods' 'lsblk'` drives the simulator from a real terminal.

## 4. Content that is waiting for your notes

All missions are tested and work. What needs you is **theory text** written without your Obsidian
notes:

| Lesson(s) | State | What to do |
|---|---|---|
| ML Engineer 01–04 (`src/content/ml-engineer/`) | Sample lessons; `sources:` says "TODO: your notes" | Replace with lessons drafted from your notes (see §5). Keep or adapt the missions. |
| 50 Chaos engineering, 51 Service mesh, 52 Crossplane, 53 HTTPS with nginx | Theory starts with "Placeholder theory until the owner's notes…" | Rewrite the theory from your notes, and fix `sources:`. |
| 54 cert-manager, 55 Gateway API | Theory written from general knowledge, `sources: []` | Skim; add your notes as `sources:` if you have them. |
| 56–62 (workload security, cluster maintenance, Linux networking, Kustomize, disks/LVM, runtime & supply chain, quotas & limits) | Written for DevOps Quest on purpose ("not from the vault notes") | Read once; nothing to replace. |
| 45–49 (Vault, PostgreSQL, Kafka, FinOps, Packer) | `sources:` name the chapter I expected | Correct the `sources:` paths if your vault uses other names. |
| ML roadmap I (Python & data → statistics → classical ML) | Not started | Needs your notes. |

## 5. Drafting lessons from your notes (when you're ready)

- [ ] Get an Anthropic API key. This is the only paid part, and it runs at **authoring time** only; the
      app itself never calls an API.
- [ ] Draft a lesson from a note:

  ```bash
  ANTHROPIC_API_KEY=... npm run draft:lesson -- path/to/note.md --roadmap ml-engineer --branch python-basics --id python-basics
  ```

  Add `--prereq <lesson-id>` for a hands-on lesson. The draft is checked like a published lesson
  (schema, unique ids, every reference solution played in the simulator) and written to
  `drafts/<id>.yaml`. Review it, move it into `src/content/<roadmap>/`, add the branch to
  `src/game/roadmaps.ts` and to the expected list in `content.test.ts`, then run `npm test`.
- [ ] Never put real secrets in lessons. Fake keys go through `FAKE_SECRETS` in
      `src/content/index.ts`.

## 6. Small things to know while you practise

- Progress lives in your browser only (localStorage, plus IndexedDB for capstones and exam
  simulators). **Export now and then.** Clearing site data erases it.
- When a command or flag isn't supported, the terminal says "devquest: … not simulated". That is
  expected. Note the ones you miss and add them to `docs/ROADMAP.md` §3.
- **Stuck?** Guided missions: use the hints; after the last one, **Show walkthrough** appears. Free
  missions and bosses offer it after two failed checks or twice the par. The mission still counts
  (base XP, no bonuses) and comes back in recall challenges.
- If a mission rejects something that should work, the fastest fix in a new chat is: "mission `<id>`
  rejects `<command>`; expected it to pass". Every mission has a tested reference solution, so this is
  usually a missing alternative path.

## 7. Continuing in a new chat

Paste the prompt from `docs/NEXT_SESSION_PROMPT.md` (edit its list first). It points the new session
at `CLAUDE.md`, this file and `docs/ROADMAP.md`.
