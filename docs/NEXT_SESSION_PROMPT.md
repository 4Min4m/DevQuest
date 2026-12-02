# Prompt for the next session

Copy everything below the line into a new chat with this repository attached. Edit the list at the
end first.

---

Read `CLAUDE.md` fully, then `docs/CHECKPOINT.md` (Checkpoint 6 is the latest: what exists, known
gaps, must-haves before going public, direction), `docs/ROADMAP.md` (open gaps and options) and
`docs/AFTER_MERGE.md` (my open to-do items). Skim `README.md` for the history of each step and
`docs/TUTORIAL.md` for the user's view.

This is **DevQuest**, a free, fully client-side, gamified learning platform with simulated tools
(no backend, no runtime AI; the only runtime network call is the anonymous GoatCounter counter). Plan
steps 1–65 are done and merged into `main`. Keep following the working rules in CLAUDE.md: plan first,
work in numbered steps, run tests and typecheck after each step, commit and push after each step to the
session's branch, **no pull requests**, verify UI changes in a real browser, give me a recommended choice
rather than a survey, after each step summarize and wait for "start step N", and update
`docs/CHECKPOINT.md` when I say "update checkpoint" or a body of work ends.

Where things stand: launch-ready; one shared library of 82 lessons with one progress profile; five
roadmaps — DevOps Engineer (62 lessons), Site Reliability Engineer (26), Platform Engineer (33), Cloud
Engineer (22: 20 shared + IAM least privilege + VPC design, and a Terraform landing-zone capstone), ML
Engineer (14); 223 hands-on missions, 62 boss fights, 88 knowledge checks; 4 capstones, 6 practice exams,
3 exam simulators. The mock AWS account evaluates IAM and VPC reachability like AWS.

What I want now (edit this list before pasting):

1. About me (for the author page): <name>, <2–4 sentences>, <LinkedIn URL>, optional <why I built DevQuest>.
2. What the GoatCounter dashboard shows after launch: <visitors, top pages, roles picked, first-mission events>.
3. My playtest findings, if any: <commands that should have worked, with mission ids, or reports I received>.
4. Next body of work (choose): **Cloud part 2** — the application tier (load balancer + Auto Scaling, RDS
   on the PostgreSQL simulator, Lambda, CloudWatch alarms, then a three-tier-app capstone; recommended), or
   **optional accounts with cloud sync** (I've done sign-up + GDPR in my project WatchClock — reuse that
   approach).

Start with a short plan for this session (steps, what each builds, risks), then begin step 1 (number
the new steps from 66).
