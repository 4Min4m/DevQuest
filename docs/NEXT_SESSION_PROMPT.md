# Prompt for the next session

Copy everything below the line into a new chat with this repository attached.

---

Read `CLAUDE.md` fully, then `README.md` and `docs/TUTORIAL.md`, and skim the code layout it describes.
This is **DevOps Quest**, a free, fully client-side, gamified learning platform with simulated tools
(no backend, no runtime network calls). The DevOps roadmap (steps 1–14) is finished and merged to
`main`. Keep following the working rules in CLAUDE.md: plan first, work in numbered steps, run tests
and typecheck after each step, commit and push after each step, **no pull requests**, and after each
step stop and wait for me to say "start step N".

My goal is still a local and free place to practise and learn — now for more roles than DevOps.

## Part A — improvements to the platform (from the previous session's review)

1. **Close the shell gaps.** Add command substitution `$(...)` (and backticks), here-documents
   (`<<EOF`, `<<-EOF`, quoted delimiters), `for`/`while`/`until` loops, `if`/`case`, `[[ ]]`, shell
   functions, `read`, arithmetic `$(( ))`, and `xargs`/`awk`/`cut`/`tr` (currently "not simulated").
   Real DevOps work uses these constantly. Afterwards simplify lesson solutions that work around them.
2. **Performance: code-split the simulators.** The main bundle is over 500 kB. Lazy-load heavy
   simulators (Kubernetes, Terraform, AWS, observability, security, CI) per lesson/command so the first
   load is fast, especially on mobile.
3. **Capstone projects.** Multi-lesson scenarios whose state carries from mission to mission: build an
   image → CI pipeline → registry → Terraform the infrastructure → deploy with Argo CD → add alerts →
   survive an incident. Needs persisted per-capstone `SimState` and a capstone screen.
4. **Certification-style exam mode.** Timed, scored exams modelled on CKA/CKAD, Terraform Associate,
   AWS (SAA/DevOps), LFCS: a pool of tasks, no hints, partial credit per task, a score report with weak
   areas.
5. **Visual panes next to the terminal.** A small Grafana-like chart for PromQL queries, and topology
   views (Kubernetes objects and their relations, AWS VPC/subnets/instances/security groups,
   Docker networks). Read-only, driven by `SimState`.
6. **Content pipeline (from the original plan).** A Node script that reads Obsidian markdown notes and
   uses the Claude API to draft lessons in our YAML format, then a QA pass that flags wrong or ambiguous
   missions. The drafts must pass `schema.ts` and the reference-solution tests before review. This is
   authoring-time only — never at runtime.
7. **Mobile UX.** Touch-friendly extra keys above the on-screen keyboard (Tab, Ctrl, Esc, arrows, |, ~),
   better small-screen layout of lesson pane vs terminal.
8. **Personal recommendations.** From local progress data (lost hearts, hints used, failed checks per
   branch/topic), suggest what to review next and feed it into recall challenges. No server.

## Part B — more subjects, courses and roadmaps (my own idea)

I want the platform to grow beyond one roadmap:

1. **More subjects for the existing DevOps roadmap**, e.g. more DevOps Core Foundation topics
   (Linux deeper: users/sudoers, cron, logrotate, LVM/filesystems, SELinux/AppArmor basics, bash
   scripting; networking: TCP/IP labs, iptables/nftables, load balancers, DNS servers; HTTP/TLS;
   Python for automation), and more courses across the whole roadmap (Azure and GCP alongside AWS,
   Pulumi, Packer, Vault/secrets management, service mesh, databases operations, Kafka, cost
   optimization/FinOps, chaos engineering, platform engineering/IDPs).
2. **A roadmap layer above tracks.** Introduce `Roadmap` (e.g. *DevOps Engineer*, *ML Engineer*, later
   others) → tracks → branches → lessons. Roadmap selector in the UI, content in
   `src/content/<roadmap>/`, progress/XP/badges per roadmap (keep existing DevOps progress working —
   migrate the stored progress format with a version bump).
3. **An ML Engineer roadmap.** Proposed approach:
   - **Real Python in the browser with Pyodide** (numpy, pandas, scikit-learn, matplotlib), loaded
     lazily only for ML lessons — no backend, works offline once cached. Python missions validated by
     running checks against the learner's code/results (e.g. a model's accuracy on a held-out set, a
     dataframe's shape).
   - Notebook-like UI (cells + output) next to the terminal for data work.
   - Simulate the MLOps tools the same way as the DevOps ones: MLflow (experiments, model registry),
     DVC (data versioning on top of our Git sim), model serving (an inference API in Docker/Kubernetes),
     feature stores, GPU scheduling in Kubernetes, monitoring for drift (reusing the Prometheus sim),
     CI/CD for models.
   - Curriculum: Python & data foundations → statistics/ML basics → classical ML with scikit-learn →
     deep learning concepts → MLOps (experiment tracking, data/model versioning, packaging, serving,
     monitoring) → LLM applications basics. I will provide notes for it (like the DevOps vault).

**Start by proposing a plan** covering Part A and Part B: order of steps (I suggest the roadmap layer
and shell gaps early, since later content depends on them), what each step builds, and risks (bundle
size, Pyodide load time, progress migration). Recommend one order, then wait for "start step 1".
