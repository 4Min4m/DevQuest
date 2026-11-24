# Prompt for the next session

Copy everything below the line into a new chat with this repository attached. Edit the list at the
end first.

---

Read `CLAUDE.md` fully, then `docs/ROADMAP.md` (where the project stands, what is done, the open gaps
and the options for what comes next) and `docs/AFTER_MERGE.md` (my to-do list after the last merge).
Skim `README.md` for the history of each step and `docs/TUTORIAL.md` for the user's view.

This is **DevOps Quest**, a free, fully client-side, gamified learning platform with simulated tools
(no backend, no runtime network calls, no runtime AI). Plan steps 1–42 are done; steps 34–42 were
built on the branch `claude/zen-keller-7xq3yy` (merge it into `main` first if that has not happened
yet). Keep following the working rules in CLAUDE.md: plan first, work in numbered steps, run tests and
typecheck after each step, commit and push after each step to the session's branch, **no pull
requests**, verify UI changes in a real browser, give me a recommended choice rather than a survey,
and after each step summarize and wait for "start step N".

Where things stand: 62 DevOps lessons (199 hands-on missions, 56 boss fights, 72 knowledge checks), 4
sample ML Engineer lessons, 3 capstones, 6 practice exams and 3 exam simulators (CKA, CKAD, CKS). A
"Start here" page with learning paths; every hands-on lesson has a Learn section whose worked example
is real simulator output (`npm run learn:output`, replayed by `learn.test.ts`); stuck learners get a
walkthrough in missions, notebooks and capstone stages.

What I want now (edit this list before pasting):

1. My playtest findings: <paste commands that should have worked, with the mission ids, and anything
   in the Learn sections or the learning paths that felt wrong>.
2. <The next job, for example the ML Engineer roadmap from my notes (attach or paste them), or the
   cloud capstone from `docs/ROADMAP.md` §5 if my notes aren't ready.>

Start with a short plan for this session (steps, what each builds, risks), then begin step 1 (number
the new steps from 43).
