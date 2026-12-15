# Prompt for the next session

Copy everything below the line into a new chat with this repository attached (branch: the one the session gives
you; the work so far is on `claude/clever-heisenberg-v8y8bo` until you merge it into `main`). Fill in the
decisions at the end first.

---

Read, in this order and fully: `CLAUDE.md`; `docs/prelaunch/BRIEF.md` (my pre-launch brief — **the job for this
and the next sessions**); `docs/prelaunch/00-discovery.md` (how the app maps onto the brief, with the risks already
found); `docs/prelaunch/PLAN.md` (steps 106–141, decisions D1–D10, risks R1–R9); `design/README.md`,
`design/handoff/tokens.css` and `design/handoff/components.md` (the "Expedition" design; open the screens in
`design/screens/` in Chromium when you build each one); then the top of `docs/CHECKPOINT.md` (Checkpoint 12).
Skim `docs/HISTORY.md` (history of steps 1–105), `docs/CATALOG.md` (what the app contains) and
`docs/CONTENT_ROADMAP.md` (content plans for **after** launch — no new lessons before launch).

This is **DevQuest**, a free, browser-only, gamified DevOps learning platform with a simulated terminal and
simulated web consoles (no backend, no runtime AI; the only runtime network call is the anonymous GoatCounter
counter). Steps 1–105 are done. Now: get it ready for a public launch with the brief — legal and content audit,
free resilient hosting (Cloudflare Pages primary, Netlify mirror), the Expedition redesign, launch features
(landing page, archipelago map, mission/boss/exam screens, achievement cards and sharing, progress safety and the
transfer link, states, SEO and prerendering, analytics events, feedback), quality (tests, design QA, Lighthouse,
accessibility) and launch readiness.

How to work (my rules; they override the brief where they differ):

- Follow `docs/prelaunch/PLAN.md` step by step from **step 106**. One numbered step at a time: tests and typecheck
  after each step, then commit and push to the session's branch; **no pull requests**; after each step summarize and
  wait for "start step N" — unless I say "continue through step N", then go on without stopping until N or a
  checkpoint. Split L-size steps when you start them and update PLAN.md.
- **Brief checkpoints still apply:** C2 (Phase 1 items needing my decision), C3 (any token value change), C4 (Phase 5
  green), and the "any time" stops (deleting or substantially rewriting lesson content, a progress-format change that
  could lose data, a dependency over 50 kB gzipped, any third-party service). Reports go to `docs/prelaunch/`.
  Summaries in English are fine; no Persian needed. C1 is done: this prompt is the "go".
- **Fixed decisions (never revisit):** no accounts; **no monetization of any kind** (no donate/sponsor/Ko-fi, no
  FUNDING.yml, no ads); code **FSL-1.1-MIT** (tag `last-mit-release` first), content **CC BY-NC-SA 4.0**, say
  "source-available", never "open source"; everything simulated is labelled "Simulated"; **no vendor or
  certification logos** and consoles that do not look like the real products; exams are "exam-style practice";
  **no new tracking, cookies or third-party requests** beyond GoatCounter — fonts self-hosted; never invent numbers
  (counts are computed from content at build time); name, tagline, URLs and author links in one config module,
  `SITE_URL` from config/environment; `{SITE_HOST}` is a placeholder; we do not own `devquest.app`.
- Keep CLAUDE.md's rules: fidelity of simulated tools, all content in YAML, the layer separation, verify every UI
  change in a real browser (Playwright, `npx vite preview --port 4173`) at phone and desktop widths, the first-load
  budget, the e2e fixture that fails on any other host. Keep `docs/prelaunch/PLAN.md` ticked and update
  `docs/CHECKPOINT.md` at the end of the body of work.
- Recommend one choice when you need a decision; don't give me a survey.

My decisions (edit before pasting; the recommendation is pre-filled):

- D1 repository public at launch: **yes, at launch** · D2 Base Camp = the lessons every roadmap borrows; islands =
  the 5 roadmaps · D3 name/host: **undecided, keep it in config** · D4 path URLs instead of `#/`: **yes** ·
  D5 GoatCounter: **own small sender, no third-party script** · D6 service worker: **yes, with kill switch** ·
  D7 report includes last commands: **opt-in only** · D8 neutral exam titles: **yes** · D9 mirror: **Codeberg** ·
  D10 light theme for consoles: **yes**

Start with step 106.
