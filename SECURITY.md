# Security policy

## What Opsipelago is

Opsipelago is a static site. Everything runs in your browser: there is no backend, no account and no database. Your
progress is stored only in your browser (localStorage and IndexedDB), and the only request the app makes is an
anonymous visit counter, which you can turn off. Every "server", "cluster" and "cloud account" in the app is a
simulation; no real system is reached.

So the issues that matter most are ones that could reach a visitor's browser:

- script injection (XSS) through lesson content, a progress backup file, a move link or a shared achievement link;
- a way around the Content-Security-Policy, or a request to a host other than the site and the counter;
- a progress import that can corrupt or delete a visitor's saved progress;
- a secret committed to the repository, or a mission placeholder that looks like a real key;
- a problem in the hosting configuration (headers, redirects, the service worker).

Out of scope: anything that "attacks" the simulated machines inside a mission (that is the game), and reports
that need a modified browser or a visitor who pastes code into their own developer tools.

## Supported versions

Only the version currently published on the site is supported. Fixes are released there; older builds on GitHub
Releases are not patched.

## Reporting a vulnerability

Please report privately, not in a public issue:

- on GitHub, with **Report a vulnerability** under the repository's **Security** tab (private vulnerability
  reporting), or
- by email to m.a.amini2011@gmail.com, with "Opsipelago security" in the subject.

Include what you found, the steps or a link that shows it, and the browser you used. The author aims to reply within
7 days. This is a one-person, unpaid project, so there is no bug bounty, but you'll be credited in the release notes
if you want to be.
