# DevQuest

A free, fully client-side, gamified web app for learning DevOps and platform engineering by doing:
Duolingo-style progression + KodeKloud-style labs, in a **simulated** browser terminal. Linux, Docker,
Git, Kubernetes, CI/CD, GitOps, AWS, Terraform, Ansible, observability, security and incident
response, all simulated in TypeScript. No backend, no runtime network calls (one exception: the anonymous GoatCounter visitor counter,
`src/counter.ts`: production only, honours Do Not Track and an opt-out), no AI calls at runtime, no recurring cost. The owner's goal: *a local and free place to practise and learn DevOps/Platform
work* (and, next, other roles such as ML Engineer).

User-facing guide: `docs/TUTORIAL.md`. Status and history: `README.md`. The journey, known gaps,
must-haves and direction: `docs/CHECKPOINT.md`. Next session: `docs/NEXT_SESSION_PROMPT.md`.

## Stack
- Vite + React + TypeScript (strict), xterm.js terminal, Zustand store persisted to localStorage
  (export/import progress as JSON), `yaml` for content and manifests.
- Vitest: ~1800 tests. The simulators **and every lesson's reference solution** are tested.
- Static hosting: Netlify builds `main` (`netlify.toml`); `ci.yml` runs tests. Name (DevQuest), tagline, repo URL (`REPO_PUBLIC`), report email, author (`AUTHOR`, page text `src/content/author.md`) and the counter URL: `src/brand.ts`.
  Licenses: MIT (code, `LICENSE`), CC BY-NC-SA 4.0 (`src/content/`, `LICENSE-CONTENT.md`). About page text: `src/content/about.md`.
- Scripts: `npm run dev | test | typecheck | build | preview | check:bundle` (first-load budget, also in CI), `npm run sim -- 'cmd' 'cmd'` (drive the
  simulator from a real terminal), `npm run learn:output -- [--write] <lesson>` (fill Learn example outputs), `npm run check:links` (every Further reading/guide link answers; authoring time, needs internet), `npm run draft:lesson -- note.md --branch x --id y` (authoring-time
  Claude API draft from vault notes, verified by `src/content/verify.ts`, written to `drafts/`; the
  SDK is a devDependency and must never be imported by `src/`).

## Architecture (keep these layers separate)
1. `src/sim/` — the simulated world. `SimState` (`src/sim/state.ts`) is **plain serializable data**:
   missions can start from any pre-built (even broken) state, and validators inspect it.
   - `vfs/` filesystem (modes, owners, mtimes) · `shell/` lexer/parser/executor (pipes, redirects,
     `&& || ;`, quotes, expansions, here-docs, control flow, functions, builtins; registry; tab completion) · `commands/linux/` (one module
     per command group) · `systemd/` (units, journal, failure modes; `hooks.ts` = start/reload hooks and
     `appHandlers` for programs with their own HTTP API) · `netsim/` (DNS, /etc/hosts, remotes, dig/ss; `routing.ts` = opt-in
     routed networks (links, routes, forwarding; `initialState.routing` + machine `links`), `ipcmd.ts`, `netplan.ts`)
     · `net.ts` (HTTP for curl: providers register by priority) · `disk.ts` · `users/` (accounts,
     sudoers, visudo) · `cron/` (schedules, crontab, the cron daemon via `registerTick`, date, logrotate)
     · `web/` (nginx config parser + reverse proxy/load balancer + TLS per server block) · `fw/` (iptables) · `dns/` (BIND zones,
     named, rndc; `dig @server` via `registerDnsServer`). Programs that read their own config at start use
     `appStart` in `systemd/hooks.ts`; machines reach neighbours through `worldOf(m)` (hidden link).
   - `docker/` engine, catalog (offline images), Dockerfile builder, compose · `git/` real SHA-1 objects,
     porcelain · `kube/` time-stepped cluster (controllers, storage, HPA, ingress, netpol, RBAC, Argo CD
     controller; `kustomize.ts` = kustomize build for `kubectl kustomize/apply -k/delete -k` and the `kustomize` CLI; `cel.ts` + `vap.ts` = ValidatingAdmissionPolicy (admission hooks: `registerAdmission` in `extensions.ts`); `runtimeclass.ts` = RuntimeClass/gVisor; `quota.ts` = ResourceQuota + LimitRange (mutating admission hook); `chaos.ts` = PodDisruptionBudgets + Chaos Mesh PodChaos; `mesh.ts` + `istioctl.ts` = Istio sidecars, routing, mTLS; `extensions.ts` = hooks for kinds and controllers from other packs) · `helm/` · `forge/` + `ci/` GitHub Actions & GitLab CI on runner machines, registry,
     gh/glab/npm · `argocd/`.
   - `machines/` other servers (`state.machines`), `apt` package catalog, `ssh` · `ansible/` (inventory,
     Jinja subset, modules, playbook runner) · `aws/` mock account (`api.ts` is the single API used by
     both the `aws` CLI and Terraform; `prices.ts` + `costs.ts` bill every resource hourly with a ledger,
     `finops.ts` = Cost Explorer, Budgets, tagging API; `images.ts` = custom AMIs as machine snapshots; `iam.ts` = IAM policy evaluation (explicit deny > allow > implicit deny, NotAction, resources, String* conditions), managed/inline policies, roles + trust, role sessions; `vpc.ts` = NAT gateways (pending → available after 60 s, billed hourly; `aws ec2 wait nat-gateway-available`; `awsResource` kind `natGateway`) and network paths: `egressPath` (instance → internet via public IP + IGW or a NAT gateway in a public subnet, SG egress), `privatePath` (instance → instance by private IP, SG by CIDR or source group); machines' `internetBlocked` makes apt time out without a way out; `ssh -J` jumps through a bastion; Terraform-launched instances run user-data after the apply (`bootPending`); check `awsReach`; `elb.ts` = ALBs (target groups, health from real probes, listeners/rules, `albRequest`; HTTP provider for `*.elb.amazonaws.com`), `asg.ts` = launch templates + Auto Scaling groups (`reconcileAsgs` on every tick and before each `aws` call, replaying long sleeps in 15 s steps; target tracking reads `aws.demand[group]`, seeded by `initialState.aws.demand`), `appcli.ts` = their `elbv2`/`autoscaling`/launch-template CLI; `rds.ts` = RDS for PostgreSQL (DB instances are hidden machines `m.machine.rds` running `../pg`, endpoint A records in `state.net.records`, status timelines, Multi-AZ failover, snapshots holding the cluster data, billing; the gate in `index.ts` applies security groups and split-horizon DNS), `rdscli.ts` = `aws rds` + waiters, checks `awsResource` kinds `dbInstance`/`dbSubnetGroup`/`dbSnapshot`; `iamcli.ts` = the IAM policy/role commands, `sts assume-role`, `iam simulate-principal-policy`, role profiles in ~/.aws/config; users' legacy `allow` patterns still work, check `awsCan`, seeds `initialState.aws.policies/userPolicies/userInline/roles`); monitoring: `metrics.ts` (CloudWatch series, `record`, statistics), `alarms.ts` (metric alarms, M of N, treat-missing-data, history, actions via `alarmHooks`), `sns.ts` (topics, email subscriptions confirmed by a token mailed to `/var/mail/<user>`, Lambda subscriptions), `logs.ts` (CloudWatch Logs), `lambda.ts` (functions, Pending → Active, role trust, resource policies, `invokeAs`) + `lambdart.ts` (runs a handler: log lines, metrics, timeouts, `boto3` clients over the CLI service functions) + `py/` (a Python subset: lexer with INDENT/DEDENT, parser, interpreter, stdlib json/os/time/logging/datetime; unknown modules say not simulated), `events.ts` (EventBridge scheduled rules), `monitor.ts` (the `steps.ts` step: samples metrics each minute, evaluates alarms, fires schedules; `catchUp` before each call), `moncli.ts` (`aws cloudwatch/logs/sns/lambda/events` + waiters); `awsResource` kinds `alarm`/`snsTopic`/`snsSubscription`/`lambdaFunction`/`logGroup`/`eventRule`; `ids.ts` = ids from `aws.uidSeq` ·
     `packer/` (templates on the Terraform HCL parser, amazon-ebs builds into the mock account) · `terraform/` (HCL parser/evaluator, engine, plan renderer,
     providers (`kit.ts` = shared schema types/errors/tags; `awsextra.ts` = NAT gateway, IAM role/policy/attachment, budgets; `awsapp.ts` = aws_lb*, launch templates, Auto Scaling; `awsrds.ts` = aws_db_subnet_group, aws_db_instance; `awsmon.ts` = SNS, CloudWatch alarms/log groups, Lambda + permissions, EventBridge rules/targets, `archive_file`), state/backends, fmt).
   - `certmanager/` cert-manager on the kube core through `kube/extensions.ts` (Issuer/ClusterIssuer: selfSigned, CA, ACME;
     Certificate → CertificateRequest → Order → Challenge; ingress-shim; renewal; simulated Let's Encrypt production/staging
     with HTTP-01 solver pods and the self-check; `cmctl`); `kube/ingresstls.ts` = TLS at ingress-nginx (SNI, fake
     certificate, 308 redirect). Loaded by the `kube` pack (`certManager` initial state).
   - `gateway/` Kubernetes Gateway API with Envoy Gateway (GatewayClass/Gateway/HTTPRoute/ReferenceGrant; `attach.ts` =
     allowedRoutes, hostnames, ReferenceGrants; `controller.ts` = status, addresses 172.18.255.200+, Envoy proxy pods;
     `data.ts` = listener/route matching, weights, filters, TLS listeners). Loaded by the `kube` pack (`gatewayApi`).
   - `crossplane/` Crossplane on the kube core through `kube/extensions.ts` (packages, ProviderConfig, managed
     S3 resources reconciled against the mock AWS account, XRDs with schema validation, Compositions with
     patch-and-transform, claims, `crossplane beta trace`); loaded by the `ops` pack (needs kube + cloud).
   - `obs/` metric **models** (computed on demand; phases can depend on live state via predicates so
     fixes show in metrics), PromQL engine, Prometheus rules/alerts/HTTP API (31 days of model history; ranges over 8 h are sampled at most ~2000 points), promtool, amtool, Loki +
     LogQL + logcli · `security/` X.509 + openssl + curl TLS verification, trivy (+ offline vulndb),
     gitleaks, ufw, sshd; `sbom.ts` (syft, trivy SBOMs), `cosign.ts` (keys, signatures and attestations on the registry by digest).
   - `ml/` training scripts (`trainer.ts` reads a scikit-learn script and fits a real small model to the
     CSV), MLflow tracking stores + registry + REST API (`server.ts`), `mlflow` CLI, model server program
     (`serve.ts`, via docker's `extraPrograms`; `/metrics` with drift z-scores), drift scripts (`drift.ts`,
     real KS test) · `dvc/` DVC (md5 cache, remotes, `dvc.yaml`/`dvc.lock`).
   - `pg/` PostgreSQL: `sql.ts` (parser) + `engine.ts` (execution, privileges) + `server.ts` (cluster per
     machine, postgresql.conf/pg_hba.conf at start/reload, libpq connect + auth errors) + `psql.ts`,
     `tools.ts` (pg_dump/pg_restore/createdb...), `seed.ts` (superuser SQL for seeding and checks).
   - `kafka/` Kafka: `cluster.ts` (cluster on the workstation state, brokers on machines, ISR/leaders from
     running services, murmur2, retention, `bootstrap`), `cli.ts` (the five tools), `install.ts` (brokers,
     KRaft config, node.id check at start).
   - `falco/` Falco on kubeadm nodes (kube pack): `rules.ts` (rules files, condition language, outputs), `engine.ts` (rules
     loaded at service start via `appStart.falco`, events from container scripts and `kubectl exec`, alerts to the journal
     and `file_output`), `cli.ts`; installed with `apt-get install falco`.
   - `storage/` (the `storage` pack) block storage on `state.storage`: `model.ts` (devices, UUID=/LABEL= resolution,
     LVM allocation, `attach`/`detach` = a filesystem's files replace the mount point's, /dev nodes, fstab), `partition.ts`
     (parted, fdisk), `fs.ts` (mkfs, swap, blkid, resize2fs, xfs_growfs), `lvm.ts`, `mount.ts` (mount -a, findmnt --verify,
     `bootReport` = what the next boot would mount), `lsblk.ts`. The core `lsblk`/`mount`/`free` hand over via `storagehook.ts`.
   - `vault/` HashiCorp Vault: `api.ts` is the one HTTP API (KV, policies, tokens, AppRole, userpass,
     seal/unseal) used by the CLI (`cli.ts`, `client.ts`) and curl (`http.ts`); `policy.ts` = ACL engine.
   - **Views:** `views.ts` (registry + plain view models); each simulator has a `view.ts` builder
     (docker, kube, aws topologies; obs PromQL chart) registered by its pack; `src/ui/views/` only draws.
   - **Packs:** `src/sim/core.ts` is the always-loaded core (`createShell`); `registry.ts` lists the packs
     (`git`, `docker`, `kube` = kubectl/istioctl/Helm/Argo CD/CI, `cloud` = AWS/Terraform/Ansible/Packer, `ops` =
     observability/security/Crossplane, `ml` = python3 training/MLflow/DVC, `platform` = Vault, PostgreSQL, Kafka and later platform tools, `storage` = partitions, filesystems, LVM, swap), what they require and their command names; `packs/*.ts` register them.
     `src/sim/index.ts` = core + every pack (tests and tools). App code imports `core`, never `index`.
2. `src/game/` — mission engine: `packs.ts` (loads packs on demand; `packsForMission` derives them from
   checks, `initialState` fields and commands), `packs/*.ts` (each pack's checks and starting-state seeders),
   `checkTypes.ts` + `packTable.ts` (names only, so the core knows which pack owns what), `initialState.ts` (builds a `SimState` from a compact spec),
   `validators.ts` + `*Checks.ts` (declarative checks), `session.ts` (MissionSession: auto-validates
   after each command; explicit Check), `roadmaps.ts` (roadmap → tracks → branches; a branch may list lessons from anywhere by id), `library.ts` (the shared lesson library: a role's lessons, `roadmapProblems`), `progress.ts` (XP, levels, hearts, streaks,
   unlocking, skill tree), `saves.ts` + `store.ts` (**one progress profile shared by every roadmap**, save format v4; `merge.ts` merges older per-roadmap profiles), badges, daily mission, spaced review, `recommend.ts` (weak areas from per-mission struggles), Interview Mode, `capstone.ts` (multi-stage projects on one machine; `capstoneStore.ts` saves it in IndexedDB via `sim/snapshot.ts`), `exams.ts` (practice exam definitions, task drawing, scoring; `examScore.ts` scores a task's machine), store.
3. `src/content/<roadmap>/*.yaml` — **all content**; `catalog.ts` = light index built at compile time
   (`virtual:lesson-index`, the only content the app shell imports), `load.ts` = one full lesson on demand,
   `index.ts` = everything eagerly (tests and tools only — never import it from `src/ui`). **All content** (never hardcode lessons in components). `schema.ts`
   validates; `content.test.ts` checks the catalog and runs every reference solution.
4. `src/py/` — Pyodide runtime (`runtime.ts`: lazy loader, `PyNamespace` run/check, packages loaded on
   import; `helpers.ts`: the Python side). Self-hosted in `public/pyodide/` (git-ignored, made by
   `npm run fetch:python` from `scripts/pyodide-packages.json`); `src/game/notebook.ts` = NotebookSession.
   Notebook missions: `notebook {packages, files, setup, cells}`, `pyCheck` checks, solution = cells;
   `notebooks.test.ts` runs them (skipped without `public/pyodide`, required in CI by `REQUIRE_PYODIDE`).
5. `src/ui/` — skill tree, lesson/mission pane, quiz runner, terminal pane + nano editor, sandbox,
   interview, profile. Hash router (works on any static host).

## Content format (see docs/TUTORIAL.md §10)
Lesson: `id, title, branch, prerequisites, sources? (authoring notes, never shown), reading[] {title, url} ("Further reading", https, required), theory (markdown), learn?, missions[]`.
`learn` = `concept, example {intro?, from? | initialState?, setup?, steps[] {cmd, output, note?}}, cheatsheet[] {cmd, does},
mistakes[] {mistake, fix}`; outputs are real simulator output (`npm run learn:output -- --write <id>`, checked by `learn.test.ts`).
Mission: `id (globally unique), title, type (guided | free | boss | quiz), prompt, initialState,
hints[] ({text, cost}; free/boss: []), validator {checks[], guards[]}, xp, par, solution[], explain`.
Quiz missions: `questions[]` (kind single, options, answer index), no validator/solution.
Capstones (`src/content/<roadmap>/capstones/*.yaml`): `id, title, summary, intro, initialState, stages[]`;
a stage is `id, title, prompt, hints[] (strings), validator, xp, setup[] (hidden commands), solution[],
explain`. `capstones.test.ts` plays every stage on the one machine, with a save/restore between stages.
"Start here" guide (`src/content/<roadmap>/guide/start.yaml`, model `src/game/guide.ts`, page `src/ui/guide/`): `title, intro,
howItWorks, paths[] {id, title, icon, goal, summary, steps[] (one of lesson/capstone/exam/examSim, + note)}, reading[] {track,
before, notes?, links[]}`; `guide.test.ts` requires every lesson's prerequisites earlier in the same path.
Exam simulators (`src/content/<roadmap>/exams/*.yaml`, engine `src/game/examSim.ts`): `id, title, modelledOn,
summary, intro, minutes, passPercent, xp, initialState, tasks[]`; a task is `id, title, context (kubeconfig
context its checks run in), weight (all add up to 100), domain, prompt, setup[], validator, solution[],
explain`. `examsims.test.ts` plays every solution in order on one machine: each task starts at 0, ends at
100%, and no task undoes another. Checks that already hold at the start count only once the rest of the task is done.

Rules enforced by tests: every mission starts unsolved; the reference solution passes within `par`;
solution lines print nothing on stderr (notes are fine; end a line with `|| true` when it is meant to
fail); solution lines containing `": "` must be quoted; hands-on lessons have exactly one prerequisite
that appears earlier in each roadmap's course order (`lessonsOfRoadmap`; the library as a whole only needs it to exist); theory-only lessons have none. `initialState` fields and every
check type are documented in `src/game/types.ts`. A new check type or `initialState` field for a pack's
simulator is listed in `checkTypes.ts` / `packTable.ts` and implemented in that pack; a new command name
goes into `PACK_COMMANDS` (`packs.test.ts` checks the tables against what the packs register). Roadmaps, tracks and branches are data in
`src/game/roadmaps.ts`: adding a branch = one entry there (+ the expected list/counts in
`content.test.ts`); a lesson's home roadmap is its folder under `src/content/`, but lessons form one
**shared library**: a branch with `lessons: [ids]` shows lessons from any folder, so a new role reuses
lessons instead of copying them (`src/game/library.ts`; `library.test.ts` runs `roadmapProblems` on every
roadmap: known ids, no repeats, every folder lesson shown, prerequisites included). A roadmap also borrows capstones, practice exams and exam simulators by id (`capstones`, `exams`, `examSims` on the roadmap; `roadmapExtrasProblems`); a borrowed practice exam still draws its tasks from its home roadmap's lessons. Lesson and mission ids
are unique across roadmaps. Progress is **one shared profile** (`src/game/saves.ts`, save format version
4: `{ active, shared }`); v3 per-roadmap profiles are merged (`merge.ts`: XP adds up, better/later
records win), v1/v2 become the shared profile. The daily mission is picked from the active role's lessons.
Fake secrets used by missions are assembled in `src/content/index.ts` (`FAKE_SECRETS`, placeholders like
`__LEAKED_AWS_KEY_ID__`) so GitHub push protection doesn't flag the repo — never write realistic keys
literally in the repository.

## Fidelity rules
- Output, error messages and exit codes must match the real tools (`ls: cannot access 'x': No such
  file or directory`, `Error response from daemon: ...`, Terraform's boxed diagnostics, etc.).
- Unsupported commands/flags say so clearly ("devquest: ... not simulated") instead of failing silently.
- Every command gets unit tests, including error paths. Simulated time: each command advances the clock
  1 s; `sleep` jumps.
- The shell is a bash subset (`src/sim/shell/`): `$(...)`, `$(( ))`, `${var%...}` forms, brace expansion,
  here-documents, `if`/`case`/`for`/`while`/`until`, `[[ ]]`, `(( ))`, functions with `local`/`return`,
  `read`, `set -euo pipefail`/`-x`, `trap ... EXIT`, scripts (`bash file`, `./file`, `source`, `bash -c`).
  Text tools include `awk` (no user functions/getline), `xargs`, `cut`, `tr`, `seq`, `paste`, `bc`, GNU `sed`, `jq`, `zip`/`unzip` (`readZip` lets Lambda read the code); aliases expand at the interactive prompt only.
  Indexed and associative arrays (`declare -a/-A`, `mapfile`, `read -a`), `getopts`, process substitution
  `<(cmd)` (files in /dev/fd), background jobs (`&`, `wait`, `jobs`, `fg`; they run at once but off the
  clock, so `wait` takes as long as the longest job). Each command of a pipeline runs in a subshell (as in
  bash). Known gaps: `select`, `>(cmd)`, `coproc`, job control signals. Loops stop after 10 000 iterations;
  `read` cannot prompt (the shell is synchronous).

## Gamification (done)
Skill tree with tracks (theory, linux, containers, git, kubernetes, delivery, cloud, operations) and
locked branches; XP + bonuses (no hints, within par); levels; daily streak; 3 hearts per lesson (failed
checks and broken guards cost one); badges; daily mission; spaced-review recall challenges; recommendations; timed
Interview Mode; practice exams (LFCS, CKA, CKAD, CKS, Terraform, AWS style) with score history; exam simulators (CKA, CKAD, CKS).
Stuck learners get a walkthrough (`walkthroughOffered` in `src/game/walkthrough.ts`, used by MissionSession, NotebookSession and CapstoneSession;
missions: base XP only, the record is `assisted`; capstone stages: half XP).

## Current content
62 DevOps lessons (one per branch) + an SRE roadmap (`sre`, steps 48–49: 26 lessons, 24 borrowed from the DevOps folder + `sre-slos` (SLI query, recording rules, burn-rate alert, budget left, quiz, boss) + `sre-oncall` (triage, what changed, rollback, postmortem, quiz, boss); its own "Start here") + a Platform Engineer roadmap (`platform`, steps 51–53: 31 borrowed lessons + `pe-tenancy` (namespace, quota + LimitRange, group RBAC, default-deny network policy, quiz, noisy-neighbour boss) + `pe-golden-paths` (Kustomize golden-path overlay, ValidatingAdmissionPolicy guardrails, Warn-first rollout, quiz, buggy-guardrail boss), the kube-platform and ship-the-shop capstones, CKA and Terraform practice exams, the CKA simulator, its own "Start here") + a Cloud Engineer roadmap (`cloud`, step 61: 20 borrowed lessons (Linux & networking, Docker basics, AWS fundamentals, FinOps, Terraform, Packer, Ansible, theory), the build-a-server capstone + its own `landing-zone` (step 64) and `three-tier` (step 74) capstones, AWS/Terraform/LFCS practice exams, its own "Start here"; its own `cl-iam` IAM least privilege lesson (CI policy, role instead of keys, explicit Deny guardrail, role profile, quiz, admin-role boss), step 62; `cl-vpc` VPC design (public/private route tables, bastion + `ssh -J`, NAT gateway, security groups as tiers, quiz, can't-patch boss), step 63; `cl-elb` load balancing & Auto Scaling (ALB, unhealthy targets, path rules, ASG with ELB health, target tracking on `aws.demand`, instance refresh, quiz, flapping-fleet boss), step 69; `cl-rds` managed databases (private RDS instance from the app tier, can't-connect debugging, snapshot restore, Multi-AZ + backups + deletion protection, forced failover, quiz, database-on-the-internet boss), step 71; `cl-monitoring` alarms & automation (CPU alarm → SNS email, the page nobody got, a Lambda that stops dev servers, EventBridge weekday schedule, debugging a function by its logs, quiz, weekend-bill boss), step 73) + 14 ML Engineer lessons (4 hands-on: notebooks, MLflow, DVC, monitoring; 10 theory + knowledge-check lessons from general knowledge, step 43; ML "Start here" with three paths, step 46): 239 guided/free missions, 65 boss fights, 91 knowledge checks, built
from the owner's Obsidian vault (14 chapters: foundations → SRE); lessons 50–55 have placeholder theory; lessons 56–62 (workload security, cluster maintenance, Linux networking, Kustomize, disks/LVM, runtime & supply chain, quotas & limits) are written for DevQuest; 5 capstone projects (Linux server, Kubernetes platform, ship the shop; the Cloud roadmap's Terraform landing zone, step 64, and three-tier app on AWS, step 74: RDS, ALB + Auto Scaling in private subnets, alarms, a snapshot Lambda, a game day); 6 practice exams; 3 exam simulators (CKA 18 tasks, CKAD 17, CKS 14). Every hands-on DevOps lesson (57) has a `learn` section (steps 35–40) and the roadmap has a "Start here" guide (step 34).
Launch-ready since steps 44–46 (Further reading, Report a problem, About page, licenses, Netlify); shared lesson library + one progress profile since step 47. Handover (step 75, Checkpoint 7): `docs/AFTER_MERGE.md` (owner's to-do list) and `docs/ROADMAP.md` (gaps and next steps).

## Working rules (the owner's)
- Plan first, then implement step by step; **run tests (and typecheck) after each step**.
- Commit after each step with clear messages and push to the session's designated branch.
- **Do not open pull requests** — the owner merges when a body of work is finished.
- After finishing a step, summarize and **stop; wait for "start step N"** before the next one.
- Park improvement suggestions unless asked; the owner likes a recommended choice, not a survey.
- Verify UI changes in a real browser (Playwright + `npx vite preview --port 4173`).
- Prefer small, composable modules; no giant files. Never add runtime network calls (beyond the counter) or paid services.
- **"Update checkpoint"**: when the owner says it (and at the end of every body of work, before the
  handover), add a new dated checkpoint at the top of `docs/CHECKPOINT.md` with its four headings (what
  exists, known gaps, must-haves, direction) and mark finished items of older checkpoints as done —
  never delete history; it is the record of how the app was built.
