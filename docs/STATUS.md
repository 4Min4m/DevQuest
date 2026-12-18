# Opsipelago: status snapshot

**This file is the current status snapshot** (job B in `CLAUDE.md`, "Change history, status and documentation").
It is kept true at the end of every session that changes a product fact; its numbers are generated
(`npm run readme`, checked by `scripts/lib/readme.test.ts`). Called `docs/ROADMAP.md` until step 150, when its
assessment after step 96 (open gaps, larger options) moved to [CONTENT_ROADMAP.md](CONTENT_ROADMAP.md) §7. Where else
to look: the change log is
[HISTORY.md](HISTORY.md) ("Changes (newest first)"), the launch checklist [LAUNCH-READINESS.md](LAUNCH-READINESS.md),
the content plans after launch [CONTENT_ROADMAP.md](CONTENT_ROADMAP.md), how the code is organised `CLAUDE.md`.

## Status snapshot (2026-12-16, after step 150)

| | |
|---|---|
| Name | **Opsipelago** (DevQuest until step 143, 2026-12-16) |
| What it is | A free, fully client-side, gamified app for practising DevOps and platform work in simulated tools. No accounts, no backend, no runtime AI calls, no monetization. |
| Code licence | FSL-1.1-MIT (source-available; versions up to the tag `last-mit-release` were MIT) |
| Content licence | CC BY-NC-SA 4.0 (`src/content/`) |
| Repository | Public. Links point to `github.com/4Min4m/opsipelago`; the repository itself is still named `4Min4m/DevQuest` until the owner renames it ([ops/repository-settings.md](ops/repository-settings.md) §0). |
| Primary host | Cloudflare Pages, `opsipelago.pages.dev`: **unknown** whether the project exists yet (owner step). |
| Mirror | Netlify, `opsipelago.netlify.app`, same commit; its 301 to the primary is written in `netlify.toml`, commented out until launch. Whether the Netlify site is renamed yet: **unknown** (owner step). |
| GitHub Pages | Off (no workflow since step 45; the API reports no Pages site). Emergency option only. |
| Counter | GoatCounter `devquest.goatcounter.com` (name kept on purpose), production only, honours Do Not Track and the opt-out. |
| Reports | "Report a mistake" opens a pre-filled GitHub issue form in the public repository (email as the fallback). |
| App version | `0.1.0` in `package.json`; no `v*` release yet. |
| Tags | `last-mit-release` exists locally, **not pushed** to GitHub; no release tags. |
| `main` | `7f9877f` (2026-12-15). Steps 142–149 are on `claude/practical-ritchie-bom7vx`, not merged. |
| Tests | Vitest 3050 tests in 168 files; Playwright 206 tests in 35 files (desktop, Pixel 7, component gallery), run in CI. |
| Launch | Not launched. Code side done; the owner's steps are in [LAUNCH-READINESS.md](LAUNCH-READINESS.md). |

<!-- generated:try -->
**Try it: [opsipelago.pages.dev](https://opsipelago.pages.dev)**, free, no account. Source: [github.com/4Min4m/opsipelago](https://github.com/4Min4m/opsipelago).
<!-- /generated:try -->

**What it holds:**

<!-- generated:numbers -->
| | |
|---|---|
| Career paths | 5 |
| Lessons (one shared library) | 94 |
| Hands-on missions | 279 |
| Boss fights (a broken system, no hints) | 74 |
| Knowledge checks | 100 |
| Capstone projects | 5 |
| Practice exams | 6 |
| Exam simulators | 3 |
| Simulated commands | 237 |
| Simulated web consoles | 7 |
<!-- /generated:numbers -->

**Career paths** (one shared library; a lesson can be on several paths):

<!-- generated:paths -->
- **DevOps Engineer**: 70 lessons
- **Site Reliability Engineer**: 29 lessons
- **Platform Engineer**: 37 lessons
- **Cloud Engineer**: 26 lessons
- **ML Engineer**: 14 lessons
<!-- /generated:paths -->

**Consoles:**

<!-- generated:consoles -->
- In the Browser: Metrics Console (simulated Prometheus), Dashboards Console (simulated Grafana), Cloud Console (simulated AWS Management Console), GitOps Console (simulated Argo CD), Cluster Explorer Console (simulated Headlamp), Secrets Console (simulated Vault), Code Hosting Console (simulated GitHub).
- Beside the terminal: Containers Console (simulated Docker), Cluster Console (simulated Kubernetes), Cloud Network Console (simulated AWS), Chart Console (simulated Prometheus queries).
<!-- /generated:consoles -->

Everything it contains and simulates, command by command: [CATALOG.md](CATALOG.md) (generated). The newest
checkpoint (known gaps, must-haves, direction): [CHECKPOINT.md](CHECKPOINT.md).
