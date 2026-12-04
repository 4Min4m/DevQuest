## What this is

**{APP_NAME}** is a free place to learn DevOps, platform and ML engineering **by doing**. Every lesson
ends in a terminal where you fix, build and ship things on simulated machines, clusters and cloud
accounts, with Duolingo-style progression: XP, levels, streaks, hearts and badges.

It runs **entirely in your browser**. There is no account, no server and no cost; once loaded it works
offline.

## Everything is simulated

Linux, Docker, Git, Kubernetes, CI/CD, AWS, Terraform, Ansible, Prometheus, Vault, PostgreSQL, Kafka
and the other tools are **simulations written in TypeScript**, not the real programs. Outputs, error
messages and exit codes follow the real tools closely, but each one is a subset: a command or flag
that isn't simulated says so. Always check the official documentation (each lesson links it under
**Further reading**) before relying on a detail at work. Nothing you do here touches a real system or
a real cloud account, and nothing costs money.

## How the content was made

The lessons were written by the author with substantial help from AI (Claude, by Anthropic), at
authoring time. Every mission's reference solution and every worked example is played against the
simulator by an automated test suite of about 1,700 tests, so the exercises are known to work. The
explanations are not all reviewed yet and may contain mistakes. The app itself makes **no AI calls**
while you use it.

If something is wrong, unclear or doesn't work, please **report a problem** (the link is at the bottom
of every mission and on this page). It opens a pre-filled email in your mail app — where you were and
your last commands — that you can edit before sending.

## Practice exams are unofficial

The practice exams and exam simulators are **modelled on** the style of certification exams such as
LFCS, CKA, CKAD, CKS, Terraform Associate and AWS exams. They are unofficial practice drawn from this
app's own missions; they do not contain real exam questions and do not predict a result.

LFCS, CKA, CKAD and CKS are trademarks of The Linux Foundation. Kubernetes is a registered trademark of
The Linux Foundation. Docker is a trademark of Docker, Inc. AWS and Amazon Web Services are trademarks
of Amazon.com, Inc. Terraform, Vault and Packer are trademarks of HashiCorp. All other names are
trademarks of their owners. {APP_NAME} is **not affiliated with, sponsored or endorsed by** any of them.

## Privacy

- **No cookies, no accounts, no personal data.** To know whether anyone uses {APP_NAME}, a
  privacy-friendly counter (GoatCounter, goatcounter.com) counts **anonymous page views**
  (which page, not who) and **when a mission is completed** (not which one, nor anything you typed). It
  stores nothing on your device, respects your browser's *Do Not Track* setting, and you can switch it off
  below. Nothing else leaves your browser.
- **Your progress stays in this browser** (local storage and IndexedDB). Clearing site data deletes
  it, so use **Profile → Export** now and then; **Import** restores it on any device.
- Links to documentation open other websites in a new tab, and "Report a problem" opens your mail app;
  only then does anything leave your device.

## License

The source code is licensed under the **MIT License**. The lesson content is
licensed under **Creative Commons Attribution-NonCommercial-ShareAlike 4.0** (CC BY-NC-SA 4.0): share and
adapt it for non-commercial use with attribution.

Built with React, xterm.js, Pyodide, marked, yaml and Zustand — thank you to their authors.
