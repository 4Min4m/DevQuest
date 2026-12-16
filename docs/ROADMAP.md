# Opsipelago: status snapshot and what's next

**This file is the current status snapshot** (job B in `CLAUDE.md`, "Change history, status and documentation").
Section 1 is kept true at the end of every session that changes a product fact; its numbers are generated
(`npm run readme`, checked by `scripts/lib/readme.test.ts`). Sections 2–6 are the assessment written after step 96,
kept as history, with what has changed since marked inline. Where else to look: the change log is
[HISTORY.md](HISTORY.md) ("Changes (newest first)"), the launch checklist [LAUNCH-READINESS.md](LAUNCH-READINESS.md),
the content plans after launch [CONTENT_ROADMAP.md](CONTENT_ROADMAP.md), how the code is organised `CLAUDE.md`.

## 1. Status snapshot (2026-12-16, after step 149)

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

## 2. Is the content enough? (assessment after step 42)

**For practising and now also for learning DevOps / platform work, the DevOps roadmap is complete.**
Every chapter of your vault, the LFCS/CKA/CKAD/CKS curricula and the everyday tools of a DevOps job have
missions, a boss fight, a knowledge check and — new — a Learn section that teaches the topic without
the notes; the "Start here" paths give a newcomer an order to follow.

What is thinner, in order of impact:

1. **The ML Engineer roadmap** has 4 hands-on lessons; the 10 theory lessons need notebook missions.
2. **Placeholder theory** in lessons 50–53 (the Learn sections now cover the gap for learners, but the
   theory should come from your notes).
3. ~~**No cloud capstone**~~ ✅ the landing zone (step 64) and the three-tier app (step 74). Still no
   "incident week" capstone for SRE, and no practice exam drawn from the SRE or Platform lessons.
4. **Breadth gaps a job may still ask for** (each one lesson or less): observability depth (traces;
   ✅ dashboards: Grafana, step 79), Azure/GCP (only AWS is simulated), Redis/MongoDB, `kubectl debug`/`explain`, RAID/LUKS/NFS,
   Kyverno/Gatekeeper, certbot for nginx.
5. **Learn prose is untested.** The examples are replayed by the tests; the explanations are not.

## 3. Open gaps (good first tasks, each small)

- **Commands:** `watch`, `rsync`, ~~`zip`~~ (✅ `zip`/`unzip`), `yq`, `python3 -c`, `kubectl explain/debug/diff/cp`, `select`
  and `>(cmd)` in the shell; `read` cannot prompt. Errors inside scripts say `bash:` instead of
  `./script.sh: line N:`. PostgreSQL: single-table `SELECT` only (no JOIN, GROUP BY, table aliases).
  `dig` cannot query SOA records. Not simulated: `docker history`, `column`, `kubectl run --overrides`,
  `kubectl get managed`/`crd`, `kubectl api-resources --api-group`; the `alpine` image has no `wget`.
  (The Learn examples work around all of these; fixing them lets the examples show the usual command.)
- **Kubernetes:** VPA, Kustomize components/remote bases, CRD authoring, Gatekeeper/Kyverno, keyless
  cosign and signature verification at admission, quota scopes, event aggregation ("x9 over 4m").
- **Chaos/mesh:** NetworkChaos bandwidth/duplicate/corrupt, IOChaos/TimeChaos/HTTPChaos, Istio native
  sidecars.
- **Storage:** RAID (mdadm), LUKS, NFS, filesystem quotas, LVM snapshots, shrinking.
- **AWS:** Route 53, ACM + HTTPS listeners, KMS, Organizations/SCPs, VPC endpoints, NLBs, ECS/EKS,
  DynamoDB, SQS (✅ RDS, Lambda, ALB + Auto Scaling, CloudWatch in steps 68–73); RDS is PostgreSQL only; the
  Lambda Python subset has no class definitions (except exceptions), `with` or sets; IAM resource policies (bucket policies) don't take part in IAM decisions; IAM conditions only
  know `aws:RequestedRegion`, `aws:username` and `aws:PrincipalTag/*`.
- **Web UIs (steps 77–95):** AWS Console pages for RDS, Lambda, ELB/ASG, SNS and Logs (other services say
  "not simulated"), alarm creation in the console; Argo CD Settings (repositories, clusters, projects),
  ApplicationSets; Grafana alerting, users and teams; Prometheus TSDB status; Headlamp metrics charts, maps and
  plugins; Vault PKI/Transit/OIDC/namespaces in the UI; Explore live tail, "Add to dashboard", level filter from the
  volume legend, and the details/dedup view on dashboard Logs panels. The e2e suite covers each UI, not each
  web-UI lesson (✅ since step 104 the first mission and the boss of every web-UI lesson are played in e2e). YAML errors
  show the JavaScript parser's text, not Go's. ✅ The forge UI (pull requests, Actions runs) was built in steps 97–100,
  Grafana alerting in steps 101–103.
- **LogQL:** `unpack`, `label_replace`, `vector()`, `absent_over_time`, `offset`. (✅ Fixed since: a numeric label
  filter on a non-number keeps the line with `__error__="LabelFilterErr"`, and `logcli` metric queries print Loki's JSON.)
- **TLS:** certbot/ACME for nginx on servers, DNS-01, GRPCRoute/TLSRoute.

## 4. Larger options (for more users and more roadmaps)

- **Azure and GCP** next to AWS (one API module per cloud used by its CLI and by Terraform), **Pulumi**.
- ✅ **A sandbox with presets** (step 83: Linux + Docker, Prometheus + Grafana, AWS, Kubernetes + Argo CD; more
  presets such as "a broken cluster" are one entry each in `src/game/sandboxPresets.ts`).
- **A mistake journal** (every failed check and its fix, feeding recall challenges).
- **A lesson editor in the app** (YAML with live validation and "play the reference solution").
- ✅ **Accessibility pass** (step 137). **Translations; optional sync** (GitHub Gist or a cloud-drive file, no server).
- **More roadmaps** (each = a folder in `src/content/<roadmap>/` + an entry in `src/game/roadmaps.ts`):
  SRE (reuses the most), Cloud/Platform engineer, DevSecOps, Data engineer, ML Engineer (from your
  notes).

## 5. Recommended next job

> **Superseded.** The recommendation now is the launch ([LAUNCH-READINESS.md](LAUNCH-READINESS.md)), then the
> content plans in [CONTENT_ROADMAP.md](CONTENT_ROADMAP.md). The forge UI and Grafana alerting below are done
> (steps 97–103). The optional cloud save through Supabase conflicts with the brief's decision "no accounts" and is
> off the table. The text below is the assessment after step 96, kept as history.

Steps 44–96 are done: launch-ready, DevQuest name (Opsipelago since step 143) and counter, the shared library, four role roadmaps on
top of DevOps (SRE, Platform, Cloud, ML), Cloud part 2, the catalog, six web interfaces (Prometheus, Grafana with
Loki in Explore, the AWS Console, Argo CD, Headlamp, Vault), a lesson played in each of them, sandbox presets and an
e2e suite in CI.
**Recommended next: launch** — merge, check Netlify, CI and the counter, run `npm run check:links`, play one
"Start here" path per role and the first mission of each web-UI lesson, then post on LinkedIn: "one app, five
career paths — the terminal and the console side by side".

**Next body of work, recommended: finish the web UIs and make them teach more** (apart from the "as code"
lessons): a **forge UI** for pull requests, reviews and Actions runs (the CI/CD lessons), **Grafana alerting** on
Prometheus and Loki queries with contact points that mail `/var/mail`, and one e2e test per web-UI lesson (its first
mission and its boss) so the playthroughs stop being manual.

**Then let the counter decide.** If people come back on other devices: **optional cloud save**
(never required to play): sign in with GitHub or Google through Supabase, one `progress` row per learner
holding the existing save, the Supabase client loaded only on demand, export and account deletion copied
from WatchClock — the full shape is in `docs/CHECKPOINT.md`, Checkpoint 8 §4. Otherwise: **SRE and Platform depth** — an "incident week" capstone and
a practice exam drawn from their lessons. Cloud part 3 (Route 53 + HTTPS with ACM, KMS, VPC endpoints) after
that.

## 6. Risks and constraints to keep in mind

- **Bundle size:** keep the first load under the 300 kB budget (`npm run check:bundle` runs in CI). New
  simulators go into a pack, never into the core.
- **Fidelity vs scope:** every simulated tool is a subset. Unsupported things must say "not
  simulated" rather than behave wrongly — the main rule for learner trust.
- **Content correctness:** missions and Learn examples are tested end to end; theory and Learn prose
  aren't. Your notes are the source of truth.
- **Pyodide:** about 30 MB on first use of an ML lesson; self-hosted and cached, but heavy on mobile
  data.
- **No backend** is a feature (free, private, offline). Any sync or community feature should keep
  that property.
