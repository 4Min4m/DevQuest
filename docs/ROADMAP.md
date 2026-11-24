# DevOps Quest — state of the project and what's next

A one-page view to continue from, in a new chat or on your own. For the to-do list right after the
merge see `docs/AFTER_MERGE.md`; for how the code is organised see `CLAUDE.md`; for the history of each
step see `README.md`.

## 1. Where the project stands (November 2026, after step 33)

**What it is.** A free, fully client-side learning platform: you practise DevOps and platform
engineering in a simulated terminal with Duolingo-style progression. No backend, no account, no
runtime API cost; static hosting (GitHub Pages / Netlify), works offline once loaded.

**Content**
- **DevOps Engineer roadmap:** 62 lessons in 8 tracks (theory, linux, containers, git, kubernetes,
  delivery, cloud, operations): 199 guided/free missions, 56 boss fights, 72 knowledge checks. Lessons
  50–53 have placeholder theory; 54–62 were written for DevOps Quest.
- **ML Engineer roadmap (sample):** 4 lessons (Python notebooks, MLflow, DVC, model monitoring),
  placeholders until your notes arrive.
- **Extras:** 3 capstone projects, 6 practice exams (LFCS, CKA, CKAD, CKS, Terraform, AWS style) with
  score history, **3 exam simulators** (CKA 18 tasks, CKAD 17, CKS 14 — killer.sh-style, on kubeadm
  clusters whose nodes you `ssh` to), Interview Mode, a daily mission, spaced-repetition recall
  challenges, recommendations from your weak areas, and a **walkthrough** for stuck learners.

**Simulators** (TypeScript, about 1640 tests including every lesson's reference solution)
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
- **Cloud:** a mock AWS account (IAM, S3, EC2/VPC, billing, Cost Explorer, Budgets), Terraform,
  Ansible, Packer, Crossplane.
- **Operations and security:** Prometheus/PromQL, Alertmanager, Loki, trivy, gitleaks, openssl/TLS,
  syft SBOMs, cosign signatures.
- **Platform services:** Vault, PostgreSQL, Kafka. **ML:** Pyodide notebooks, training scripts,
  MLflow, DVC, model serving with drift metrics.

**Architecture.** First load about 249 kB (budget 300 kB). Simulators live in 8 lazily loaded packs
(git, docker, kube, cloud, ops, ml, platform, storage). All content is YAML. Progress is saved per
roadmap (save format v3). An authoring-time script drafts lessons from your notes with Claude and
verifies them.

## 2. Is the content enough? (assessment after step 33)

**For practising DevOps / platform work, the hands-on side is essentially complete.** Every chapter of
your vault, the LFCS/CKA/CKAD/CKS curricula and the everyday tools of a DevOps job have missions, a
boss fight and a knowledge check, and the exam simulators cover the three Kubernetes exams end to end.
There is no large missing *topic* left for the "DevOps Engineer" job.

What is thinner, in order of impact:

1. **Theory depth.** Lesson theory is a short reminder meant to sit next to your notes. It works
   for you; for anyone else (or for you on an unread topic) it is too thin to learn from. → the
   learning path work in §5.
2. **Placeholder theory** in lessons 50–53 and the ML roadmap (needs your notes).
3. **Breadth gaps a job may still ask for** (smaller, each one lesson or less): observability depth
   (dashboards, traces, SLO burn-rate alerts), Azure/GCP (only AWS is simulated), Redis/MongoDB,
   `kubectl debug`/`explain`, RAID/LUKS/NFS, Kyverno/Gatekeeper, certbot for nginx.
4. **No cloud capstone** (a landing zone with Terraform + IAM + networking + budgets) and no
   "incident week" capstone.

## 3. Open gaps (good first tasks, each small)

- **Commands:** `watch`, `rsync`, `zip`, `yq`, `python3 -c`, `kubectl explain/debug/diff/cp`, `select`
  and `>(cmd)` in the shell; `read` cannot prompt. Errors inside scripts say `bash:` instead of
  `./script.sh: line N:`. PostgreSQL: single-table `SELECT` only (no JOIN, GROUP BY, table aliases).
  `dig` cannot query SOA records. `docker history` is not simulated; the `alpine` image has no `wget`. No `column`; `kubectl run --overrides`; `kubectl get managed`/`crd`; `kubectl api-resources --api-group`.
- **Kubernetes:** VPA, Kustomize components/remote bases, CRD authoring, Gatekeeper/Kyverno, keyless
  cosign and signature verification at admission, quota scopes, event aggregation ("x9 over 4m").
- **Chaos/mesh:** NetworkChaos bandwidth/duplicate/corrupt, IOChaos/TimeChaos/HTTPChaos, Istio native
  sidecars.
- **Storage:** RAID (mdadm), LUKS, NFS, filesystem quotas, LVM snapshots, shrinking.
- **TLS:** certbot/ACME for nginx on servers, DNS-01, GRPCRoute/TLSRoute.
- **Walkthrough:** offered in lessons only; capstone stages and notebook missions don't have it yet.

## 4. Larger options (for more users and more roadmaps)

- **Azure and GCP** next to AWS (one API module per cloud used by its CLI and by Terraform), **Pulumi**.
- **A sandbox with presets** ("a broken cluster", "3 servers and a load balancer").
- **A mistake journal** (every failed check and its fix, feeding recall challenges).
- **A lesson editor in the app** (YAML with live validation and "play the reference solution").
- **Accessibility pass and translations; optional sync** (GitHub Gist or a cloud-drive file, no server).
- **More roadmaps** (each = a folder in `src/content/<roadmap>/` + an entry in `src/game/roadmaps.ts`):
  SRE (reuses the most), Cloud/Platform engineer, DevSecOps, Data engineer, ML Engineer (from your
  notes).

## 5. Recommended next job: a learning path

Finish one job before starting another: the DevOps roadmap is complete as practice; what it lacks is
**learning support**. Recommended order (each line is roughly one step):

1. ~~**"Stuck? Show walkthrough"**~~ — done in step 33.
2. ~~**A "Start here" page**~~ — done in step 34 (half a step): how a lesson works (theory → missions → hints → walkthrough),
   suggested orders per goal (first DevOps job, LFCS, CKA, CKAD, CKS, Terraform), what to read in your
   vault or in free official docs before each track.
3. ~~**Richer theory, one track per step**~~ — done in steps 35–40 (57 lessons, examples replayed by tests) (4–6 steps): each lesson gets a "Learn" section — the concept
   in plain words, a worked example with real output, a command cheat-sheet and "common mistakes" —
   so it can be learned without the vault notes. Order: Linux → containers → Git → Kubernetes →
   delivery → cloud → operations. Keep `sources:` pointing to your notes as the deeper reading.
4. **Walkthrough for capstones and notebook missions** (small).

After that: your notes (lessons 50–53, ML roadmap I), then a cloud capstone or the SRE roadmap.

## 6. Risks and constraints to keep in mind

- **Bundle size:** keep the first load under the 300 kB budget (`npm run check:bundle` runs in CI). New
  simulators go into a pack, never into the core.
- **Fidelity vs scope:** every simulated tool is a subset. Unsupported things must say "not
  simulated" rather than behave wrongly — the main rule for learner trust.
- **Content correctness:** missions are tested end to end, theory text isn't. Your notes are the
  source of truth.
- **Pyodide:** about 30 MB on first use of an ML lesson; self-hosted and cached, but heavy on mobile
  data.
- **No backend** is a feature (free, private, offline). Any sync or community feature should keep
  that property.
