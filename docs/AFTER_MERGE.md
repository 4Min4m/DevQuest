# After merging `claude/determined-hopper-k9q2ld` — your to-do list

This branch holds plan steps 44–48 on top of `main` (more steps may follow on the same branch; this
page is updated with them). It lists everything **you** have to do or decide; you don't need to have
read the chat. Work top to bottom; the first block takes about 20 minutes.

**What the branch adds, in one paragraph.** The app is **launch-ready**: it no longer refers to your
private notes (every lesson has public **📚 Further reading** links to free official docs instead);
there is a **⚑ Report a problem** link under every mission that opens a pre-filled GitHub issue
(mission, last commands, failing checks — nothing is sent by the app); an **About** page with the
disclaimers (simulated tools, AI-assisted content, unofficial exams, trademarks, privacy); a
**license** (MIT for code, CC BY-NC-SA 4.0 for content); **Netlify** as the only host; and the ML
"Start here" page now has three paths through all 14 ML lessons.

---

## 1. Merge and deploy (do this first)

- [ ] **Merge the branch into `main`.** No pull request was opened (your rule). On GitHub: *Pull
      requests → New → base `main`, compare `claude/determined-hopper-k9q2ld`* → merge. Or locally:

  ```bash
  git checkout main && git pull
  ```

  ```bash
  git merge --no-ff origin/claude/determined-hopper-k9q2ld
  ```

  ```bash
  git push origin main
  ```

- [ ] **Netlify:** open the site's *Deploys* page and check the build of `main` used `netlify.toml`
      (build command `npm run fetch:python && npm run build`, publish `dist`). The file overrides any
      build command set in the Netlify UI.
- [ ] **GitHub Pages:** the deploy workflow is deleted. Turn Pages off: *Settings → Pages → Source:
      None* (or leave the last deployment up until Netlify is your public URL).
- [ ] **Watch CI on `main`** (Actions tab): typecheck, about 1740 tests (with Pyodide), build and the
      first-load budget (255 kB of 300 kB).
- [ ] **Optional:** create the label `learner-report` in the repository (*Issues → Labels → New
      label*), so reported problems are easy to filter. Without it the link still works.

## 2. Try it on the deployed site

- [ ] Any lesson: open **📚 Further reading** under the theory; click a link or two.
- [ ] In a mission, type a couple of commands, press **Check**, then **⚑ Report a problem**: GitHub opens
      with the mission and your commands filled in. Close the tab without submitting.
- [ ] Footer → **About & disclaimers**: read it once — it speaks in your name (`src/content/about.md`).
- [ ] Switch to **ML Engineer** → **Start here**: three paths (first model, MLOps, LLM apps).
- [ ] Switch to **Site Reliability Engineer**: lessons you finished in DevOps are already ticked; its
      own lesson *SLOs and error budgets in Prometheus* opens after *Metrics, logs and alerts*.

## 3. Decide (each is a one-line change if you disagree)

- [ ] **Analytics: none.** Kept the "no runtime network calls" rule. GitHub's *Insights → Traffic*
      (repo visits) and reported issues are the first signal. If you want numbers later, Netlify's
      server-side analytics needs no code change (paid); a client counter would be a new decision.
- [ ] **Name: still "DevOps Quest".** Too narrow once SRE/ML roles are in and possibly taken. To rename,
      edit `APP_NAME` in `src/brand.ts` (title, header, About page follow). Check the name on GitHub,
      the domain and LinkedIn first.
- [ ] **Licenses:** MIT (code) and CC BY-NC-SA 4.0 (content, so nobody can sell your lessons). The
      copyright line in `LICENSE` uses your GitHub handle `4Min4m`; put your real name there if you
      prefer.
- [ ] **The ML paths** in `src/content/ml-engineer/guide/start.yaml` are my proposal.
- [ ] Older open decisions from the previous branch still apply: half XP for capstone stages solved
      with the walkthrough (`assistedStageXp` in `src/game/walkthrough.ts`) and the order of the DevOps
      learning paths (`src/content/devops/guide/start.yaml`).

## 3b. Your existing progress (step 47 changes the save format)

- [ ] **Export your progress before opening the new version** (Profile → Export) — just in case.
- Progress is now **one profile for every roadmap** (save format v4). On first load, your DevOps and ML
  profiles are **merged**: XP adds up, every finished mission is kept, the better streak and earliest
  badges win. Nothing to do; older export files (v1–v3) still import and are merged the same way.
- **Import now replaces** the progress in the browser (before, it only replaced the roadmaps in the file),
  and **Reset clears every roadmap**.

## 4. Check once (written without your review)

| What | Where | Note |
|---|---|---|
| Further reading links (76 lessons) | the `reading:` block of each lesson | Written from memory, never fetched. Top-level doc pages are stable; a few deep links (GitLab, MLflow, Kubernetes task pages) may have moved. Click one lesson per track. |
| Reworded quiz prompts | lessons 10–14, 18, 20 | "What do your notes say…" became neutral questions; the answers didn't change. |
| About page | `src/content/about.md` | The honesty and trademark statements. |
| SRE roadmap | `src/game/roadmaps.ts` (`SRE`), `src/content/sre/` | Which DevOps lessons it borrows and in what order; the SLO lesson's theory and boss fight. |

## 5. Before posting on LinkedIn (checkpoint §3, still open)

- [ ] **Content you own:** if any vault notes came from paid courses, content derived from them is a
      copyright risk once public. Skim the theory of a track you took a course on.
- [ ] **Review one track personally** (the Linux track is the most visited) — the About page says the
      explanations aren't all reviewed yet; update that sentence when they are.
- [ ] **Export your progress** (Profile → Export) before testing on the live site.

## 6. Continuing in a new chat

Paste the prompt from `docs/NEXT_SESSION_PROMPT.md` (edit its list first). It points the new session
at `CLAUDE.md`, `docs/CHECKPOINT.md`, this file and `docs/ROADMAP.md`.
