# Prompt for the next session

Copy everything below the line into a new chat with this repository attached. Edit the list at the
end first.

---

Read `CLAUDE.md` fully, then `docs/CHECKPOINT.md` (Checkpoint 8 is the latest; Checkpoint 7 has the full state: what exists, known
gaps, must-haves before going public, direction), `docs/ROADMAP.md` (open gaps and options) and
`docs/AFTER_MERGE.md` (my open to-do items). Skim `README.md` for the history of each step,
`docs/CATALOG.md` for everything the app contains and simulates, and `docs/TUTORIAL.md` for the user's view.

This is **DevQuest**, a free, fully client-side, gamified learning platform with simulated tools
(no backend, no runtime AI; the only runtime network call is the anonymous GoatCounter counter). Plan
steps 1–75 are done and merged into `main`. Keep following the working rules in CLAUDE.md: plan first,
work in numbered steps, run tests and typecheck after each step, commit and push after each step to the
session's branch, **no pull requests**, verify UI changes in a real browser, give me a recommended choice
rather than a survey, after each step summarize and wait for "start step N", and update
`docs/CHECKPOINT.md` when I say "update checkpoint" or a body of work ends.

Where things stand: launch-ready; one shared library of 85 lessons with one progress profile; five
roadmaps — DevOps Engineer (62 lessons), Site Reliability Engineer (26), Platform Engineer (33), Cloud
Engineer (25: 20 shared + IAM, VPC, load balancing and Auto Scaling, RDS, CloudWatch alarms and Lambda; a
Terraform landing-zone capstone and a three-tier-app capstone), ML Engineer (14); 239 hands-on missions, 65
boss fights, 91 knowledge checks; 5 capstones, 6 practice exams, 3 exam simulators. The mock AWS account
evaluates IAM and VPC reachability like AWS and runs ALBs, Auto Scaling, RDS, CloudWatch, SNS, Lambda
(Python handlers) and EventBridge, all from the `aws` CLI and Terraform.

What I want now (edit this list before pasting):

1. What the GoatCounter dashboard shows after launch: <visitors, top pages, roles picked, first-mission events>.
2. My playtest findings, if any: <commands that should have worked, with mission ids, or reports I received>.
3. Next body of work (choose): **optional accounts with cloud sync** (recommended if the counter shows
   returning visitors; never required to play — Checkpoint 8 §4 has the recommended shape, built from what
   my project WatchClock (`4Min4m/watchclock`, attach it to the session) already does for sign-in and GDPR), or **SRE and Platform depth** (an "incident week" capstone, a practice exam drawn from
   their lessons), or **Cloud part 3** (Route 53 + HTTPS with ACM, KMS, VPC endpoints).

Start with a short plan for this session (steps, what each builds, risks), then begin step 1 (number
the new steps from 76).
