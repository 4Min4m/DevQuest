# After merging `claude/clever-heisenberg-v8y8bo` — your to-do list

This branch holds plan steps 88–105 on top of `main` (steps 44–87 came from earlier branches and are already merged).
It lists everything **you** have to do or decide; you don't need to have read the chat. Work top to bottom; the
first block takes about 20 minutes.

**Newest on this branch (steps 97–105): a GitHub-like forge, Grafana alerting, every web-UI lesson in e2e, and the
pre-launch plan.**
- **Forge** (steps 97–100): pull requests, reviews, branch protection and Actions runs on the simulated remote, at
  https://github.com in the 🌐 Browser (neutral look). Lesson *Pull requests in the browser* (also Platform).
- **Grafana alerting** (steps 101–103): alert rules, contact points (email via `[smtp]`, webhooks), notification
  policies, silences. Lesson *Alerting in Grafana* (also SRE).
- **e2e** (step 104): the boss of every web-UI lesson is played in Chromium on each CI run (32 tests).
- **Pre-launch** (step 105): your brief is in `docs/prelaunch/BRIEF.md`, the design in `design/`, the plan in
  `docs/prelaunch/PLAN.md`. **Your to-do:** answer decisions **D1–D10** in PLAN.md (the next-session prompt has
  the recommendations pre-filled), then start a new chat with `docs/NEXT_SESSION_PROMPT.md`.

**Steps 88–96: three more web UIs, each with a lesson, and browser tests in CI.**
- **Headlamp** (the Kubernetes SIG web UI): installed with Helm, sign in with a ServiceAccount token from
  `kubectl create token`; overview, every common kind, logs, scale, restart, edit, delete, all limited by the
  token's RBAC. Lesson *Kubernetes in the browser* (Kubernetes track, after RBAC & Helm; also Platform).
- **Vault UI** at `http://<server>:8200/ui/`: initialize and unseal, sign in with a token, a username or an AppRole,
  KV secrets with versions, policies, auth methods, seal. Lesson *Vault in the browser* (after *Secrets with
  Vault*; also Platform).
- **Loki in Grafana Explore**: a LogQL engine, a label browser, a logs volume by level, the 1000-line limit, display
  options (dedup, oldest first, prettify JSON) and line details with *Filter for value*. Lesson *Logs in Grafana
  Explore* (after *Dashboards with Grafana*; also SRE).
- **e2e tests:** a Playwright suite (`e2e/`) plays every web UI in Chromium, also on a phone, as its own CI job.
  Changes to docs only no longer run CI.

**Steps 83–87 (already merged): lessons played in the web UIs.** The Sandbox has a *Start with* picker
(Linux + Docker, Prometheus + Grafana, an AWS account, Kubernetes + Argo CD). Three new lessons are played in the
🌐 Browser: *The AWS Management Console* (Cloud), *Argo CD in the browser* (DevOps and Platform) and *The Prometheus
web UI* (DevOps and SRE). Also a terminal fix: output without a final newline (like a password from
`base64 -d`) no longer disappears behind the prompt.

**Steps 76–82: web interfaces.** A 🌐 **Browser** view next to the terminal opens web
UIs running on the simulated machines, through the same network as curl (a stopped service or a firewall breaks
the page as it would for real). Four apps: **Prometheus** (query, graph, alerts, targets), **Grafana** (installed
with apt; dashboards, panel editor, variables, data sources, Explore) with a new lesson *Dashboards with Grafana*
played in the UI, the **AWS Console** (sign in as an IAM user; EC2 with the launch wizard, S3, IAM, VPC,
CloudWatch alarms, Billing — every click is the CLI's API call, same permissions and costs) and **Argo CD**
(`kubectl port-forward`, log in with the initial secret, create/sync/diff/roll back apps, the resource tree).
Also `docs/CATALOG.md`: everything the app contains and simulates, generated from the code.

**Steps 67–75.** CI no longer fails with every test green ("Timeout calling
onTaskUpdate"). **Cloud part 2**: the mock AWS account gained application load balancers and Auto Scaling,
RDS for PostgreSQL, CloudWatch metrics/alarms/logs, SNS email, Lambda (Python handlers) and EventBridge
schedules — in the `aws` CLI and in Terraform — and the Cloud roadmap gained three lessons (*Load balancing
and Auto Scaling*, *Managed databases with RDS*, *Alarms and automation*) and a second project, **Ship a
three-tier app on AWS**. The Cloud roadmap now has 25 lessons (20 shared + 5 of its own).

**What the earlier branch added (steps 44–66), for reference.**
**What the branch adds, in one paragraph.** The app is **launch-ready**: it no longer refers to your
private notes (every lesson has public **📚 Further reading** links to free official docs instead);
there is a **⚑ Report a problem** link under every mission that opens a pre-filled GitHub issue
(mission, last commands, failing checks — nothing is sent by the app); an **About** page with the
disclaimers (simulated tools, AI-assisted content, unofficial exams, trademarks, privacy); a
**license** (MIT for code, CC BY-NC-SA 4.0 for content); **Netlify** as the only host; and the ML
"Start here" page now has three paths through all 14 ML lessons. Lessons now form **one shared
library** with **one progress profile** for every roadmap, and a third roadmap is live: **Site
Reliability Engineer** (24 lessons shared with DevOps, plus *SLOs and error budgets* and *On call —
from page to postmortem*). Capstones and exams are shared between roadmaps too, and a fourth roadmap is
live: **Platform Engineer** (31 shared lessons plus *Multi-tenancy* and *Golden paths and guardrails*).
The app is now called **DevQuest**, counts visits anonymously with GoatCounter, sends problem reports to
your email while the repository is private, and has a fifth roadmap: **Cloud Engineer** (20 shared lessons
plus *IAM least privilege*, *VPC design* and a Terraform **landing-zone** project), on a mock AWS account
whose IAM and VPC networking now decide like AWS.

---

## 1. Merge and deploy (do this first)

- [ ] **Merge the branch into `main`.** No pull request was opened (your rule). On GitHub: *Pull
      requests → New → base `main`, compare `claude/clever-heisenberg-v8y8bo`* → merge. Or locally:

  ```bash
  git checkout main && git pull
  ```

  ```bash
  git merge --no-ff origin/claude/clever-heisenberg-v8y8bo
  ```

  ```bash
  git push origin main
  ```

- [ ] **Cloudflare Pages (primary host, step 115):** create the Pages project and set `VITE_SITE_URL`, following
      `docs/ops/cloudflare-pages-setup.md`; then set Netlify's `VITE_SITE_URL` to the Cloudflare address and run
      the checks in that file on both hosts.
- [ ] **When the site address is final (step 133c):** put it in `.env` (`VITE_SITE_URL`) and run `npm run og`: the
      share images show the address, and `og.test.ts` fails until they are redrawn. Then check a link preview (e.g.
      LinkedIn Post Inspector) on a path page and an achievement page.
- [ ] **Operations (step 117, `docs/ops/`):** after the merge, run *Actions → Monitor* once by hand. Set the
      repository variable `MIRROR_URL` to the Netlify address. Set up the uptime monitor and status page
      (`monitoring.md` §2). Add the Codeberg secret and variable (`RUNBOOK.md` "Codeberg mirror"). Tag the first
      release (`v1.0.0` at launch) and check that its zip appears.
- [ ] **Netlify:** open the site's *Deploys* page and check the build of `main` used `netlify.toml`
      (build command `npm run fetch:python && npm run build`, publish `dist`). The file overrides any
      build command set in the Netlify UI.
- [x] **Private repository:** reports now go by email to your address and the source/license links are
      hidden (`REPO_PUBLIC = false` in `src/brand.ts`; flip it if you make the repository public).
- [x] **About the author:** written from your résumé (step 66): `AUTHOR` in `src/brand.ts`, text in
      `src/content/author.md`. Read it at `#/author` and change any words you like.
- [ ] **Netlify deploy previews:** docs-only changes no longer build (step 66). To stop previews for pull
      requests altogether: *Site configuration → Build & deploy → Branches and deploy contexts* → Deploy
      Previews: *None*, Branch deploys: *Deploy only the production branch*.
- [ ] **Watch CI on `main`** (Actions tab): two jobs. *test*: typecheck, about 2152 tests (with Pyodide), build and
      the first-load budget (279 kB of 300 kB). *e2e*: 17 Playwright tests of the web UIs (desktop + phone); on a
      failure its report is uploaded as an artifact. A push that only changes docs runs neither.
- [ ] **When the repository goes public (decision D1, step 139):** set `REPO_PUBLIC = true` in
      `src/config/site.ts` (reports and "Suggest a lesson" then open the issue forms in `.github/ISSUE_TEMPLATE/`)
      and create the labels the forms use: `content`, `bug`, `lesson-request` (*Issues → Labels → New label*;
      GitHub ignores a label that does not exist). The old `learner-report` label is no longer used.
      Step 139: the whole launch-day list (visibility, `REPO_PUBLIC`, description, topics, social preview
      `.github/social-preview.png`, labels, private vulnerability reporting, secret scanning, branch rule) is in
      `docs/ops/repository-settings.md`.

- [ ] **GoatCounter:** after the first deploy, open https://devquest.goatcounter.com — your own visit
      should appear within a minute (page `/tree` or `/start`). Finish a mission and look for the
      `first-mission` event. In GoatCounter's settings you can add your own browser to *Ignore IPs*, or
      untick "Count my visits" on the About page.

## 2. Try it on the deployed site

- [ ] Any lesson: open **📚 Further reading** under the theory; click a link or two.
- [ ] In a mission, type a couple of commands, press **Check**, then **Report a mistake**: the dialog lists the
      lesson, step and app version; tick **Include my last commands**, then **Write the email**: your mail app
      opens a message to your report address with all of it filled in. Don't send it.
- [ ] Footer → **About & disclaimers**: read it once — it speaks in your name (`src/content/about.md`).
- [ ] Switch to **ML Engineer** → **Start here**: three paths (first model, MLOps, LLM apps).
- [ ] Switch to **Site Reliability Engineer**: lessons you finished in DevOps are already ticked; its
      own lessons *SLOs and error budgets in Prometheus* (after *Metrics, logs and alerts*) and *On call —
      from page to postmortem* (after the SLO lesson). Try the 3 a.m. boss fight. **Projects** and
      **Exams** now show the Linux-server and Kubernetes capstones and the LFCS/CKA exams.
- [ ] Switch to **Platform Engineer**: its own lessons are at the end (*Multi-tenancy*, then *Golden paths
      and guardrails*); the "Start here" path covers everything it shows.
- [ ] Switch to **Cloud Engineer** → **Start here**: *IAM least privilege* and *VPC design* come right after
      *AWS fundamentals*; **Projects** shows *Build a landing zone* (5 stages, all Terraform — stage 2's apply
      takes a moment: the NAT gateway). Try the two bosses ("the app that could do anything", "the server that
      can't patch").
- [ ] **Web-UI lessons (steps 84–86)**, first mission of each, on a desktop and on a phone: *The AWS Management
      Console* (Cloud, after *AWS fundamentals*: sign in with the lab password, change it), *Argo CD in the
      browser* (DevOps delivery track, after *GitOps with Argo CD*: read the initial password with
      `kubectl ... | base64 -d`, log in, change it), *The Prometheus web UI* (DevOps operations track, after
      *Observability*: find the DOWN target). The bosses are worth one try each.
- [ ] **Sandbox → Start with:** open the *Prometheus + Grafana* preset and click the 🔥 and Grafana bookmarks.
- [ ] **Web-UI lessons of steps 88–95**, first mission of each, on a desktop and on a phone:
      *Kubernetes in the browser* (DevOps Kubernetes track: install Headlamp with Helm, `kubectl create token`,
      sign in), *Vault in the browser* (DevOps operations track: initialize and unseal a new server in the UI;
      write the keys down before you continue), *Logs in Grafana Explore* (DevOps operations track: log in as
      admin/admin, **Skip**, Explore → Label browser). The bosses are worth one try each.
- [ ] **Sandbox → Start with:** *Kubernetes + Headlamp* (find the crash-looping worker) and *HashiCorp Vault* (sign in
      with the token from `echo $VAULT_TOKEN`); in *Prometheus + Grafana*, open Grafana → Explore → data source Loki.
- [ ] Still in **Cloud Engineer**, the three new lessons after *VPC design*: *Load balancing and Auto Scaling*
      (boss: the flapping fleet), *Managed databases with RDS* (boss: the database on the internet) and *Alarms
      and automation* (boss: the weekend bill). Then **Projects → Ship a three-tier app on AWS**: five stages;
      stage 5 is a game day — something breaks and you only learn it from the alarm email in `/var/mail`.

- [ ] **Web interfaces (steps 77–81)**, on a laptop and on your phone:
  - [ ] *Dashboards with Grafana* (DevOps, operations track, after Observability): play the first two missions in
        the Browser view — install, change the password, add Prometheus with *Save & test*.
  - [ ] *AWS fundamentals*, any mission: open the Browser → ☁️ AWS Console, sign in with *Fill in*, launch an
        instance with the wizard, then `aws ec2 describe-instances` in the terminal shows it (and it is billed).
  - [ ] *GitOps with Argo CD*, mission 1: `kubectl port-forward svc/argocd-server -n argocd 8080:443`, Browser →
        🐙 Argo CD, log in as `admin` (password: `kubectl -n argocd get secret argocd-initial-admin-secret -o
        jsonpath='{.data.password}' | base64 -d`), + NEW APP, SYNC, watch it turn Healthy.
  - [ ] *Metrics, logs and alerts*: the 🔥 Prometheus bookmark, a query as a graph, the Alerts page.

## 3. Decide (each is a one-line change if you disagree)

- [x] **Analytics:** decided — GoatCounter (step 57), anonymous, honours Do Not Track, opt-out on the About
      page. It is the only runtime network call.
- [x] **Name:** decided — **DevQuest** (step 56), like the repository. `APP_NAME` in `src/brand.ts`.
- [x] **Licenses:** MIT (code) and CC BY-NC-SA 4.0 (content, so nobody can sell your lessons). The
      copyright line in `LICENSE` uses your GitHub handle `4Min4m`; put your real name there if you
      prefer. *Superseded by step 113 (2026-12-14): code FSL-1.1-MIT, licensor Amin Amini; content unchanged.*
- [ ] **The ML paths** in `src/content/ml-engineer/guide/start.yaml` are my proposal.
- [ ] **The Cloud roadmap** (`CLOUD` in `src/game/roadmaps.ts`): which DevOps lessons it borrows and in what
      order, and its "Start here" path (`src/content/cloud/guide/start.yaml`) are my proposal.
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
| Further reading links (about 200 distinct: 192 in lessons, 52 in the guides) | the `reading:` blocks | Written from memory. **Run `npm run check:links` on your machine** (it needs internet, which my container doesn't have): it lists every link that doesn't answer, with the file it's in. |
| Reworded quiz prompts | lessons 10–14, 18, 20 | "What do your notes say…" became neutral questions; the answers didn't change. |
| About page | `src/content/about.md` | The honesty and trademark statements. |
| SRE roadmap | `src/game/roadmaps.ts` (`SRE`), `src/content/sre/` | Which DevOps lessons it borrows and in what order; the theory and boss fights of the SLO and on-call lessons; the SRE "Start here" path. |
| Platform roadmap | `src/game/roadmaps.ts` (`PLATFORM`), `src/content/platform/` | The borrowed lessons and their order; the tenancy and golden-path lessons (their bosses especially). |
| Cloud lessons and project | `src/content/cloud/` | *IAM least privilege*, *VPC design* and the landing-zone capstone: theory, explanations and boss stories. Prices quoted (NAT gateway ~$33/month) are us-east-1 list prices as I know them. |
| IAM and VPC behaviour | `src/sim/aws/iam.ts`, `vpc.ts` | Evaluation order and reachability follow AWS's documented rules; resource policies (bucket policies) are not part of IAM decisions yet. |
| Cloud part 2 lessons and project | `src/content/cloud/03-elb-asg.yaml`, `04-rds.yaml`, `05-monitoring.yaml`, `capstones/three-tier.yaml` | Theory, explanations and boss stories (written by me, replayed by tests). Timings follow AWS's documented behaviour roughly (an ALB provisions in about 2 minutes, an RDS instance in 5, alarms evaluate at period boundaries). |
| Lambda's Python | `src/sim/aws/py/` | A subset: functions, dicts, lists, exceptions, `json`/`os`/`time`/`logging`/`datetime`, `boto3` clients for the simulated services. Anything else says "not simulated". |
| Metric history | `src/sim/obs/metrics.ts` | Models now keep 31 days (for 30-day SLO windows); long ranges are sampled coarsely. All existing missions still pass. |

| Web UIs | `src/sim/browser`, `src/sim/obs/web.ts`, `src/sim/grafana/`, `src/sim/aws/console/`, `src/sim/argocd/web.ts`; renderers in `src/ui/browser/apps/` | Their look follows each product loosely (no logos or copied assets; names are used to say what is simulated). Things that aren't simulated say so on the page. |
| *Dashboards with Grafana* | `src/content/devops/63-grafana.yaml` | Theory, explanations and boss story (written by me, replayed by tests). |
| Headlamp, Vault and Explore lessons | `src/content/devops/66-headlamp-ui.yaml`, `67-vault-ui.yaml`, `68-loki-explore.yaml` | Theory, explanations and boss stories (written by me, replayed by tests, played in a browser). In the Vault boss the unseal keys sit in a break-glass file on the machine, a lab shortcut: check the text doesn't read as advice to do that for real. |
| LogQL behaviour | `src/sim/obs/logql.ts` | Follows Loki 3's documented rules (left-open range windows, `__error__` on parser failures, a pipeline error only when such a line reaches a metric aggregation). The gaps are listed in `docs/ROADMAP.md`. |

## 5. Before posting on LinkedIn (checkpoint §3, still open)

- [ ] **Content you own:** if any vault notes came from paid courses, content derived from them is a
      copyright risk once public. Skim the theory of a track you took a course on.
- [ ] **Review one track personally** (the Linux track is the most visited) — the About page says the
      explanations aren't all reviewed yet; update that sentence when they are.
- [ ] **Export your progress** (Profile → Export) before testing on the live site.

## 6. Continuing in a new chat

Paste the prompt from `docs/NEXT_SESSION_PROMPT.md` (edit its list first). It points the new session
at `CLAUDE.md`, `docs/CHECKPOINT.md`, this file and `docs/ROADMAP.md`.
