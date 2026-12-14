# Content roadmap — after launch

Written at step 105 (2026-12-14). The pre-launch brief puts **new lessons out of scope until launch**
(`docs/prelaunch/BRIEF.md`, "Out of scope"), so everything here starts after step 141. Numbers below are from
`docs/CATALOG.md`; proposals are ordered by **value ÷ effort**, where effort is mostly "how much new simulator
does it need". Each item notes what it reuses. Pick by number; I recommend the order given.

## Where content stands

94 lessons in one library across 5 roadmaps (DevOps 70, SRE 29, Platform 37, Cloud 26, ML 14); 279 hands-on
missions, 74 boss fights, 100 knowledge checks; 5 capstones; 6 practice exams; 3 exam simulators (CKA/CKAD/CKS
style); 8 web UIs (Prometheus, Grafana incl. Explore and Alerting, AWS Console, Argo CD, Headlamp, Vault, GitHub-like
forge). Interview Mode picks 3 missions you already solved; there are **no authored interview scenarios**.

Known thin spots (from Checkpoints 7–12): the ML roadmap (10 of 14 lessons are theory only), placeholder theory in
DevOps lessons 50–53, no traces in observability, AWS only (no Azure/GCP), no SRE or Platform practice exam,
Learn prose never reviewed.

## 1. New roadmaps (each is mostly a `roadmaps.ts` entry that borrows lessons)

| # | Roadmap | Reuses | New content needed | Effort |
|---|---|---|---|---|
| 1.1 | **DevSecOps / Security Engineer** | workload security, runtime & supply chain (trivy, cosign, SBOM), Falco, Vault + `vault-ui`, gitleaks, ufw/sshd, IAM least privilege, network policies, RBAC | 2 own lessons: *policy as code* (Kyverno or Gatekeeper on the kube core, like VAP) and *security in CI* (SAST/secret scanning gates on the forge, signed images enforced at admission); a "breach week" boss | M — best reuse of all |
| 1.2 | **Linux System Administrator** (LFCS-style) | every Linux, networking, storage/LVM, systemd, cron, users, nginx, DNS, firewall lesson + the build-a-server capstone + LFCS practice exam | an LFCS-style **exam simulator** (3.2) | S |
| 1.3 | **Database Reliability Engineer** | PostgreSQL, Kafka, RDS, backups, storage, observability, on-call | 2 lessons: *Postgres replication & failover* (a replica on a second machine), *migrations without downtime*; a capstone "the slow database" | M |
| 1.4 | **Junior / career changer** ("first 90 days") | Base Camp lessons in a gentler order + theory lessons | 1 orientation lesson (how teams ship software, tickets, on-call etiquette), quiz-heavy | S |
| 1.5 | **ML Engineer, part 2 (MLOps)** | existing 4 hands-on ML lessons, MLflow, DVC, docker, kube, monitoring | notebook missions for the 10 theory lessons; an MLOps capstone (train → register → serve → drift alarm) | L |

## 2. New lessons on existing roadmaps

| # | Lesson | Roadmap(s) | Simulator work | Effort |
|---|---|---|---|---|
| 2.1 | **Distributed tracing** (OpenTelemetry spans, a trace view, latency by span) | SRE, DevOps observability | new `obs/traces.ts` model next to metrics/logs + a Tempo/Jaeger-like page in the browser | M |
| 2.2 | **`kubectl debug` / `explain` / ephemeral containers** | DevOps, SRE, CKA/CKAD | small: kube core already has pods/exec | S |
| 2.3 | **Policy as code** (Kyverno or Gatekeeper) | Platform, DevSecOps | reuse the VAP admission hook | M |
| 2.4 | **certbot for nginx** (HTTP-01 against the simulated Let's Encrypt) | DevOps Linux/web | reuse cert-manager's ACME + nginx TLS | S |
| 2.5 | **Redis** (cache, persistence, eviction) | DevOps, DBRE | new small server like `pg/` | M |
| 2.6 | **NFS, RAID (mdadm), LUKS** | Linux SysAdmin | extend `storage/` | M |
| 2.7 | **Rewrite placeholder theory** of lessons 50–53 from the owner's notes | DevOps | none | S |
| 2.8 | **Azure or GCP basics** (one cloud, the same "mock account" pattern as AWS) | Cloud | large: a second cloud API + Terraform provider | L — only if users ask |

## 3. Exams (always "exam-style practice", neutral titles, the brief's notice)

| # | Exam | Notes | Effort |
|---|---|---|---|
| 3.1 | **SRE practice exam** and **Platform practice exam** | drawn from those roadmaps' lessons (same engine as the 6 existing ones) | S |
| 3.2 | **Linux admin exam simulator** (LFCS-style, ~18 tasks on several machines) | engine exists (`examSim.ts`) | M |
| 3.3 | **Terraform exam simulator** (hands-on tasks with state, modules, imports) | engine exists | M |
| 3.4 | **Observability practice exam** (PromQL, LogQL, alerting; Prometheus-Certified-Associate-style multiple choice + hands-on) | quiz engine + checks exist | S |
| 3.5 | **Cloud ops simulator** (AWS-style hands-on: IAM, VPC, ALB/ASG, RDS, alarms) | engine exists; Cloud roadmap has no simulator today | M |

## 4. New web UIs (each with its own lesson, kept apart from "as code")

| # | UI | Simulator it sits on | Effort |
|---|---|---|---|
| 4.1 | **MLflow UI** (experiments, runs compare, model registry stages) | `ml/server.ts` REST API already exists | M |
| 4.2 | **Alertmanager UI** (alerts, silences, receivers) | `amtool` + Prometheus alerting exist | S |
| 4.3 | **Trace explorer** | with 2.1 | M |
| 4.4 | **Kafka UI** (topics, partitions, consumer lag) | `kafka/` exists | M |
| 4.5 | **GitLab-like pipelines view** | `ci/` GitLab CI exists; the forge renderer can be reused | M |
| 4.6 | **Database console** (query, explain, roles) | `pg/` exists | M |

All of them use the original "simulated console" language from the redesign, the SIMULATED badge and the
"Not affiliated with …" footer (brief §1.2).

## 5. Interview scenarios (authored, not random)

Today Interview Mode replays 3 random solved missions in 10 minutes. Proposed: **authored scenarios**, each a
broken starting state + an interviewer's opening line + 2–3 follow-up questions (quiz) + a rubric shown at the
end. Same engine (MissionSession + quiz), a new `interviews/` content folder, 3–4 per roadmap:

- **Junior DevOps:** "the website is down" (nginx + systemd), "the build is red" (CI secret), "disk full at 2 a.m."
- **SRE:** "error rate doubled after a deploy" (metrics + logs + rollback), "the alert that never fires", "write the postmortem timeline"
- **Platform:** "a team can't deploy" (quota/RBAC/VAP), "drift in production" (Argo CD), "noisy neighbour"
- **Cloud:** "the bill tripled" (FinOps), "the private instance can't reach the internet" (NAT/SG), "public S3 bucket"
- **Kubernetes:** "CrashLoopBackOff", "pending pods" (scheduling/taints), "service has no endpoints"
- **Security:** "leaked key in the repo", "unsigned image in the cluster"

Effort: M for the engine and the first 6, then S per scenario. This is the most job-relevant feature after launch.

## 6. Maintenance passes (from the pre-launch accuracy review, C2)

- **Node.js 20 → 22 or 24** in the CI lessons (`28-ci-github-actions`, `29-pipeline-design-gitlab`, `69-github-ui`):
  Node 20 reached end of life in April 2026. The offline image catalog and the expected outputs change with it.
- **Quote `$(...)` and `$VAR`** in Learn examples when those lessons are next edited (ShellCheck SC2046/SC2086;
  `docs/prelaunch/accuracy-report.md` lists them).
- **`kubectl debug`** is the most useful command a cheatsheet mentions that is not simulated (CKA/CKAD material).

## Recommended order after launch

1. **3.1 + 1.2** (cheap, fills obvious gaps), 2. **interview scenarios** (§5), 3. **1.1 DevSecOps** with 2.3,
4. **2.1 + 4.3 tracing**, 5. **4.1 MLflow UI + 1.5**, then the rest by learner demand (GoatCounter page views and
"Lesson request" issues will tell).
