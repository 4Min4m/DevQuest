# Prompt for the next session

Copy everything below the line into a new chat with this repository attached. Edit the list at the
end first.

---

Read `CLAUDE.md` fully, then `docs/CHECKPOINT.md` (Checkpoint 9 is the latest: what exists, known gaps, must-haves before going
public, direction; Checkpoint 8 holds the accounts review), `docs/ROADMAP.md` (open gaps and options) and
`docs/AFTER_MERGE.md` (my open to-do items). Skim `README.md` for the history of each step,
`docs/CATALOG.md` for everything the app contains and simulates, and `docs/TUTORIAL.md` for the user's view.

This is **DevQuest**, a free, fully client-side, gamified learning platform with simulated tools
(no backend, no runtime AI; the only runtime network call is the anonymous GoatCounter counter). Plan
steps 1–82 are done and merged into `main`. Keep following the working rules in CLAUDE.md: plan first,
work in numbered steps, run tests and typecheck after each step, commit and push after each step to the
session's branch, **no pull requests**, verify UI changes in a real browser, give me a recommended choice
rather than a survey, after each step summarize and wait for "start step N", and update
`docs/CHECKPOINT.md` when I say "update checkpoint" or a body of work ends.

Where things stand: launch-ready; one shared library of 86 lessons with one progress profile; five
roadmaps — DevOps Engineer (63 lessons), Site Reliability Engineer (26), Platform Engineer (33), Cloud
Engineer (25), ML Engineer (14); 244 hands-on missions, 66 boss fights, 92 knowledge checks; 5 capstones,
6 practice exams, 3 exam simulators. The mock AWS account evaluates IAM and VPC reachability like AWS and runs
ALBs, Auto Scaling, RDS, CloudWatch, SNS, Lambda and EventBridge from the `aws` CLI and Terraform. A 🌐 Browser
view opens web interfaces on the simulated machines — Prometheus, Grafana (with the lesson *Dashboards with
Grafana*), the AWS Console and Argo CD — that read and change the same state as the terminal. Web UIs stay apart
from "as code" lessons; accounts are parked until I decide.

What I want now (edit this list before pasting):

1. What the GoatCounter dashboard shows after launch: <visitors, top pages, roles picked, first-mission events>.
2. My playtest findings, if any: <commands that should have worked, with mission ids, or reports I received>.
3. Next body of work (choose): **lessons played in the web UIs already built** (recommended; kept
   apart from "as code" lessons, like *Dashboards with Grafana*: the AWS Console, Argo CD, the Prometheus UI), or **more web UIs** (Kubernetes Dashboard/Headlamp, Vault UI, a forge
   UI for pull requests and Actions runs, log search over Loki), or **optional accounts with cloud sync**
   (Checkpoint 8 §4; attach `4Min4m/watchclock`), or **SRE and Platform depth** (an "incident week" capstone, a
   practice exam from their lessons), or **Cloud part 3** (Route 53 + HTTPS with ACM, KMS, VPC endpoints).

Start with a short plan for this session (steps, what each builds, risks), then begin step 1 (number
the new steps from 83).
