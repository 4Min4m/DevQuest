# DevOps Quest — state of the project and what's next

A one-page view to continue from, in a new chat or on your own. For the to-do list right after the
merge see `docs/AFTER_MERGE.md`; for how the code is organised see `CLAUDE.md`.

## 1. Where the project stands (November 2026)

**What it is.** A free, fully client-side learning platform. You practise DevOps and platform
engineering in a simulated terminal with Duolingo-style progression. There is no backend, no account
and no runtime API cost. It is static hosting on GitHub Pages and works offline once loaded.

**Content**
- **DevOps Engineer roadmap:** 53 lessons in 8 tracks (theory, linux, containers, git, kubernetes,
  delivery, cloud, operations), covering 160 guided/free missions, 47 boss fights and 63 knowledge
  checks. Lessons 50–53 have placeholder theory.
- **ML Engineer roadmap (sample):** 4 lessons (Python notebooks, MLflow, DVC, model monitoring),
  placeholders until your notes arrive.
- **Extras:** 1 capstone project (one machine, many stages, saved in IndexedDB), 4 practice exams (LFCS,
  CKA, Terraform, AWS style), Interview Mode, a daily mission, spaced-repetition recall challenges, and
  recommendations from your weak areas.

**Simulators** (all TypeScript, tested with about 1360 tests, including every lesson's reference
solution)
- **Linux and bash:** a bash subset with scripts, control flow, functions, here-docs, `awk`, `sed`,
  `xargs`…
- **Linux services:** systemd, users/sudo, cron, logrotate, apt, ssh to other machines, nginx (proxy,
  load balancing, TLS), iptables/ufw, BIND DNS.
- **Containers and delivery:** Docker + Compose, Git (real SHA-1 objects), GitHub Actions / GitLab CI,
  a registry.
- **Kubernetes:** a 3-node cluster with controllers, storage, HPA, Ingress, NetworkPolicies and RBAC,
  plus Helm, Argo CD, PodDisruptionBudgets, Chaos Mesh and an Istio service mesh.
- **Cloud:** a mock AWS account (IAM, S3, EC2/VPC, billing, Cost Explorer, Budgets), Terraform,
  Ansible, Packer, Crossplane.
- **Operations:** Prometheus/PromQL, Alertmanager, Loki, trivy, gitleaks, openssl/TLS.
- **Platform services:** Vault, PostgreSQL, Kafka.
- **ML:** real Python (self-hosted Pyodide), training scripts, MLflow, DVC, model serving with drift
  metrics.

**Architecture highlights.** The first load is about 231 kB. Simulators are split into 7 lazily
loaded packs (git, docker, kube, cloud, ops, ml, platform). All content is YAML. Progress is saved per
roadmap (save format v3). An authoring-time script drafts lessons from your notes with Claude and
verifies them.

## 2. Must-haves (do these before inviting other people)

1. **Your notes into the content.** Replace the placeholder theory (lessons 50–53, ML 01–04), check
   lessons 45–49, and build step 13 (ML roadmap I: Python & data → statistics → classical ML) from
   your notes with `npm run draft:lesson`.
2. **A playtest pass by you.** You are the first real user. Play each track once and collect "this
   should have worked" commands. Each one is a small fix (an alternative accepted path, or a
   flag/command to simulate).
3. **Fidelity gaps found during this work** (small, contained fixes):
   - `systemctl start/restart` of a forking service (nginx) exits 0 even when the service fails. Real
     systemd prints `Job for nginx.service failed…` and exits 1.
   - curl to a local port where nothing listens sometimes reports `(6) Could not resolve host`
     instead of `(7) Failed to connect`.
   - PostgreSQL `listen_addresses` only affects `psql`, not port checks or other clients.
   - Crossplane reconciles instantly. The real poll interval is about 1 minute, which matters when
     you explain "why didn't it change yet?".
   - Istio: pods with `restartPolicy: Never` (`kubectl run --rm`) are never injected. That keeps
     `kubectl run` usable but differs from real Istio.
   - Chaos Mesh `container-kill` and other chaos kinds (NetworkChaos, StressChaos) are not simulated.
4. **Shell gaps** that real scripts hit: arrays, background jobs (`&`, `wait`), `getopts`, process
   substitution `<(...)`, `select`; `read` can't prompt interactively.
5. **More capstones.** There is only one. Capstones are the closest thing to real work; aim for one
   per track (Linux server build-out, Kubernetes platform, cloud landing zone, incident week).
6. **A backup reminder.** Progress lives only in the browser: add a gentle "export your progress"
   nudge (for example after every 10 missions) and an import check on first load.

## 3. Could-haves (make it more useful for you)

- **More exams:** CKAD, Kubernetes security (CKS-style), AWS DevOps Professional-style, Linux
  networking. Add exam history and trend charts.
- **Azure and GCP** next to AWS (reuse the mock-cloud pattern: one API module used by the CLI and by
  Terraform providers), and **Pulumi**.
- **cert-manager + ACME** (Let's Encrypt-style automated certificates) for both nginx and Kubernetes
  Ingress, building on the TLS work just done. **Kubernetes Gateway API.**
- **More Kubernetes:** ResourceQuota/LimitRange, VPA, Kustomize, `kubectl debug`, `kubectl wait`,
  CRD authoring, operators.
- **Observability depth:** Grafana-style dashboards built from your PromQL, OpenTelemetry traces
  (Tempo/Jaeger-style), SLO burn-rate alerting labs.
- **Security depth:** Falco runtime alerts, OPA/Gatekeeper or Kyverno policies, SBOMs and signing
  (syft/cosign), AppArmor/SELinux basics.
- **Data & platform:** Redis, MongoDB, backup/restore drills, database migrations in CI, Kafka
  Connect.
- **A sandbox with presets:** "give me a broken cluster", "give me 3 servers and a load balancer" for
  free practice outside lessons.
- **A mistake journal:** every failed check and its fix, reviewable later (feeds recall challenges).
- **A lesson editor in the app:** edit YAML with live validation and "play the reference solution",
  so you can write content without the command line.

## 4. Nice-to-haves (for more users and more roadmaps)

**Growing the audience**
- **PWA install / offline-first** (service worker; the app is already static).
- **Optional sync without a backend of your own:** export/import already exists. Sync to a GitHub
  Gist or a file in the user's cloud drive keeps the "no server, no cost" promise.
- **Accessibility pass** (screen-reader labels, contrast, keyboard-only navigation outside the
  terminal) and **translations** (content and UI strings).
- **A community content model:** a documented YAML format (already in TUTORIAL §10), a
  `CONTRIBUTING.md`, a "content pack" folder per roadmap, and CI that runs every contributed lesson's
  reference solution (already how tests work).
- **Privacy-friendly, opt-in local stats** ("which missions do people fail most?") only if you ever
  host it for others. Keep it off by default.

**More roadmaps** (each = a folder in `src/content/<roadmap>/` + an entry in `src/game/roadmaps.ts`;
simulators are shared)
- **SRE:** SLOs, incident command, capacity planning, chaos; reuses obs, kube and chaos.
- **Cloud / platform engineer:** multi-cloud, Crossplane, landing zones, FinOps.
- **DevSecOps / security engineer:** supply chain, policies, secrets, hardening.
- **Data engineer:** SQL, Kafka, Airflow-style DAGs (a new simulator), dbt-style transforms.
- **Backend developer ops basics:** Git, Docker, CI, Postgres, HTTP/TLS for developers.
- **ML Engineer:** finish it from your notes, then add a deep-learning-concepts track (PyTorch-lite in
  Pyodide is heavy; prefer conceptual notebooks plus MLOps simulators).

**Gamification for groups**
- Shared challenges via a URL that encodes a mission seed, with no server.
- Badges for exams and capstones, streak freezes, and "boss rush" mode.

## 5. Suggested order for the next sessions

1. Merge and play (`docs/AFTER_MERGE.md`); collect issues in a list.
2. Fix the playtest findings + the fidelity gaps in §2.3 (one session).
3. Your notes → ML roadmap I (step 13) and the placeholder theories.
4. Two more capstones (Linux server build-out; Kubernetes platform).
5. cert-manager/ACME + Gateway API, then CKAD and CKS-style exams.
6. Then decide on growing: PWA + Gist sync + CONTRIBUTING, and the next roadmap (SRE reuses the most).

## 6. Risks and constraints to keep in mind

- **Bundle size:** keep the first load under the 300 kB budget (`npm run check:bundle` runs in CI). New
  simulators go into a pack, never into the core.
- **Fidelity vs scope:** every simulated tool is a subset. Unsupported things must say "not
  simulated" rather than behave wrongly, which is the main rule for learner trust.
- **Content correctness:** missions are tested end to end, but theory text isn't. Your notes are the
  source of truth.
- **Pyodide:** about 30 MB on first use of an ML lesson; self-hosted and cached, but heavy on mobile
  data.
- **No backend** is a feature (free, private, offline). Any sync or community feature should keep
  that property.
