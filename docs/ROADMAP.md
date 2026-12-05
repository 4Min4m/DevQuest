# DevQuest — state of the project and what's next

A one-page view to continue from, in a new chat or on your own. For the to-do list right after the
merge see `docs/AFTER_MERGE.md`; for how the code is organised see `CLAUDE.md`; for the history of each
step see `README.md`.

## 1. Where the project stands (December 2026, after step 75)

**What it is.** A free, fully client-side learning platform: you practise DevOps and platform
engineering in a simulated terminal with Duolingo-style progression. No backend, no account, no
runtime API cost; static hosting on Netlify, works offline once loaded. Launch-ready since step 45:
public "Further reading" on every lesson, "Report a problem" (a pre-filled email while the repository is
private, a GitHub issue once it is public), an About page with disclaimers, MIT (code) + CC BY-NC-SA 4.0
(content); named **DevQuest**, with an anonymous GoatCounter visitor counter (step 57).

Five roadmaps draw on **one library of 85 lessons** with one progress profile: 239 guided/free
missions, 65 boss fights, 91 knowledge checks, 5 capstones, 6 practice exams, 3 exam simulators.

**Content**
- **DevOps Engineer roadmap:** 62 lessons in 8 tracks (theory, linux, containers, git, kubernetes,
  delivery, cloud, operations): 199 guided/free missions, 56 boss fights, 72 knowledge checks. Lessons
  50–53 have placeholder theory; 54–62 were written for DevQuest.
- **Site Reliability Engineer roadmap (steps 48–49):** 26 lessons — 24 borrowed from the DevOps
  library (progress shared) plus *SLOs and error budgets in Prometheus* and *On call — from page to
  postmortem*; its own "Start here" path.
- **Platform Engineer roadmap (steps 51–53):** 33 lessons — 31 borrowed from the DevOps library plus
  *Multi-tenancy — onboard a team onto a shared cluster* and *Golden paths and guardrails*; the
  Kubernetes-platform and ship-the-shop capstones, CKA and Terraform practice exams, the CKA simulator;
  its own "Start here" path. (SRE also borrows capstones and exams since step 50.)
- **Cloud Engineer roadmap (steps 59–75):** 25 lessons — 20 borrowed (Linux and networking, Docker
  basics, AWS fundamentals, FinOps, Terraform, Packer, Ansible, theory) plus *IAM least privilege*, *VPC
  design*, *Load balancing and Auto Scaling*, *Managed databases with RDS* and *Alarms and automation*
  (CloudWatch, SNS, Lambda, EventBridge); two capstones of its own in Terraform — the **landing zone**
  (remote state, two-AZ VPC with NAT, IAM roles, a budget, drift) and the **three-tier app** (RDS, ALB +
  Auto Scaling in private subnets, alarms that page, a nightly snapshot Lambda, a game day) — plus the
  build-a-server capstone, AWS/Terraform/LFCS practice exams and its own "Start here" path.
- **ML Engineer roadmap:** 14 lessons — 4 hands-on (Python notebooks, MLflow, DVC, model monitoring)
  and 10 theory lessons with knowledge checks (NumPy → LLM basics), written from general knowledge; a
  "Start here" page with three paths (first model, MLOps, LLM apps).
- **Extras:** 5 capstone projects, 6 practice exams (LFCS, CKA, CKAD, CKS, Terraform, AWS style) with
  score history, **3 exam simulators** (CKA 18 tasks, CKAD 17, CKS 14 — killer.sh-style, on kubeadm
  clusters whose nodes you `ssh` to), Interview Mode, a daily mission, spaced-repetition recall
  challenges, recommendations from your weak areas, and a **walkthrough** for stuck learners (missions,
  notebook missions and capstone stages).
- **Learning support (steps 34–41):** a **"Start here"** page with six learning paths (first DevOps job,
  LFCS, CKA, CKAD, CKS, cloud) that track your progress, and a **"📖 Learn the topic"** section on all 57
  hands-on lessons (concept, worked example with real simulator output, cheat-sheet, common mistakes).

**Simulators** (TypeScript, about 1980 tests including every lesson's reference solution and every Learn example)
- **Linux:** a bash subset (scripts, control flow, functions, arrays, here-docs, background jobs,
  `awk`, GNU `sed`, `jq`, `xargs`...), systemd, users/sudo, cron, logrotate, apt, ssh/scp, nginx
  (proxy, load balancing, TLS), iptables/ufw, BIND DNS, routed networks (`ip`, `sysctl`, `netplan`),
  **disks** (partitions, ext4/xfs, mount/fstab, LVM, swap).
- **Containers and delivery:** Docker + Compose, Git (real SHA-1 objects), GitHub Actions / GitLab CI,
  a registry, Argo CD.
- **Kubernetes:** several clusters (kubeconfig contexts), a kind-style cluster and kubeadm clusters with
  real node machines (kubelet, static pods, etcd backup/restore, kubeadm upgrade, crictl); workloads,
  storage, HPA, Ingress (+TLS, cert-manager), Gateway API, NetworkPolicies, RBAC, Helm, Kustomize,
  PDBs/drain, Chaos Mesh, Istio, Pod Security Admission, audit logs, encryption at rest, AppArmor,
  ValidatingAdmissionPolicy (CEL), RuntimeClass/gVisor, Falco, ResourceQuota/LimitRange.
- **Cloud:** a mock AWS account (S3, EC2/VPC, billing, Cost Explorer, Budgets) whose **IAM decides
  like AWS** (explicit Deny > Allow > implicit deny, managed/inline policies, roles and trust policies,
  `sts assume-role`, role profiles, `simulate-principal-policy`) and whose **VPC decides reachability like
  AWS** (internet gateway or NAT gateway routes, security groups by CIDR or group, `ssh -J` through a
  bastion, apt timing out without a way out); **application load balancers and Auto Scaling** (health
  from real probes, path rules, target tracking, instance refresh); **RDS for PostgreSQL** (subnet groups,
  snapshots, Multi-AZ failover); **CloudWatch** metrics, alarms and logs, **SNS**, **Lambda** (Python
  handlers on a small interpreter, `boto3` over the mock account) and **EventBridge** schedules; Terraform
  for all of it, Ansible, Packer, Crossplane.
- **Operations and security:** Prometheus/PromQL, Alertmanager, Loki, trivy, gitleaks, openssl/TLS,
  syft SBOMs, cosign signatures.
- **Platform services:** Vault, PostgreSQL, Kafka. **ML:** Pyodide notebooks, training scripts,
  MLflow, DVC, model serving with drift metrics.

**Architecture.** First load about 274 kB (budget 300 kB). Simulators live in 8 lazily loaded packs.
All content is YAML. Lessons form **one shared library**: a roadmap's branch can list lessons from any
content folder, and progress is **one profile for every roadmap** (save format v4, older saves merged).
An authoring-time script drafts lessons from your notes with Claude and verifies them.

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
4. **Breadth gaps a job may still ask for** (each one lesson or less): observability depth (dashboards,
   traces), Azure/GCP (only AWS is simulated), Redis/MongoDB, `kubectl debug`/`explain`, RAID/LUKS/NFS,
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
- **TLS:** certbot/ACME for nginx on servers, DNS-01, GRPCRoute/TLSRoute.

## 4. Larger options (for more users and more roadmaps)

- **Azure and GCP** next to AWS (one API module per cloud used by its CLI and by Terraform), **Pulumi**.
- **A sandbox with presets** ("a broken cluster", "3 servers and a load balancer").
- **A mistake journal** (every failed check and its fix, feeding recall challenges).
- **A lesson editor in the app** (YAML with live validation and "play the reference solution").
- **Accessibility pass and translations; optional sync** (GitHub Gist or a cloud-drive file, no server).
- **More roadmaps** (each = a folder in `src/content/<roadmap>/` + an entry in `src/game/roadmaps.ts`):
  SRE (reuses the most), Cloud/Platform engineer, DevSecOps, Data engineer, ML Engineer (from your
  notes).

## 5. Recommended next job

Steps 44–75 are done: launch-ready, DevQuest name and counter, the shared library, four role roadmaps on
top of DevOps (SRE, Platform, Cloud, ML), and Cloud part 2 (the application tier and the three-tier
capstone). **Recommended next: launch** — merge, check Netlify, CI and the counter, run
`npm run check:links`, play one "Start here" path per role (Cloud especially: five new lessons and two
projects) and post on LinkedIn: "one app, five career paths".

**After that, let the counter decide.** If people come back on other devices: **optional cloud save**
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
