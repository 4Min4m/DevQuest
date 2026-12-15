# DevQuest — state of the project and what's next

A one-page view to continue from, in a new chat or on your own. For the to-do list right after the
merge see `docs/AFTER_MERGE.md`; for how the code is organised see `CLAUDE.md`; for the history of each
step see `docs/HISTORY.md`.

> **Update, step 105 (2026-12-14):** the next body of work is the **pre-launch program** (`docs/prelaunch/PLAN.md`,
> steps 106–141: legal/content audit, Cloudflare Pages, the "Expedition" redesign, launch features, quality). Content
> plans for after launch moved to `docs/CONTENT_ROADMAP.md`. The sections below are the state after step 96 and
> stay as history; forge and Grafana alerting (§5) are done (steps 97–103).

## 1. Where the project stands (December 2026, after step 96)

A free, fully client-side learning platform: DevOps, SRE, Platform, Cloud and ML Engineer roadmaps on one
shared library of lessons, practised in simulated tools with Duolingo-style progression. No backend, no
account, no runtime API cost; static hosting on Netlify. Launch-ready since step 45. Since steps 77–81 a
🌐 Browser view next to the terminal opens real web interfaces on the simulated machines: Prometheus, Grafana
(with Loki log search in Explore), the AWS Console, Argo CD, Headlamp and Vault, which read and change the same
state as the command line; each has a lesson played in it (steps 79, 84–86, 90, 93 and 95), the Sandbox opens
ready-made machines (step 83), and a Playwright suite plays every UI in CI (step 91).

- **Everything it contains and simulates** — roadmaps and lessons, projects and exams, every command, AWS
  service, Terraform resource, Kubernetes kind and package: [CATALOG.md](CATALOG.md) (generated from the code).
- **How it got here and what is missing:** the newest checkpoint in [CHECKPOINT.md](CHECKPOINT.md).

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

- **Commands:** `watch`, `rsync`, `zip`, `yq`, `python3 -c`, `kubectl explain/debug/diff/cp`, `select`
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
  web-UI lesson (those playthroughs are still manual). YAML errors show the JavaScript parser's text, not Go's.
  Not built yet: a forge UI (pull requests, Actions runs).
- **LogQL:** `unpack`, `label_replace`, `vector()`, `absent_over_time`, `offset`; a numeric label filter on a
  non-number should keep the line with `__error__="LabelFilterErr"` (it drops it); `logcli` metric output is
  `{labels} => value`, not Loki's JSON.
- **TLS:** certbot/ACME for nginx on servers, DNS-01, GRPCRoute/TLSRoute.

## 4. Larger options (for more users and more roadmaps)

- **Azure and GCP** next to AWS (one API module per cloud used by its CLI and by Terraform), **Pulumi**.
- ✅ **A sandbox with presets** (step 83: Linux + Docker, Prometheus + Grafana, AWS, Kubernetes + Argo CD; more
  presets such as "a broken cluster" are one entry each in `src/game/sandboxPresets.ts`).
- **A mistake journal** (every failed check and its fix, feeding recall challenges).
- **A lesson editor in the app** (YAML with live validation and "play the reference solution").
- **Accessibility pass and translations; optional sync** (GitHub Gist or a cloud-drive file, no server).
- **More roadmaps** (each = a folder in `src/content/<roadmap>/` + an entry in `src/game/roadmaps.ts`):
  SRE (reuses the most), Cloud/Platform engineer, DevSecOps, Data engineer, ML Engineer (from your
  notes).

## 5. Recommended next job

Steps 44–96 are done: launch-ready, DevQuest name and counter, the shared library, four role roadmaps on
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
