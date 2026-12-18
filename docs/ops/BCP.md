# Business continuity plan

Opsipelago is a static site. There is no server, no database and no accounts, and each learner's progress lives in
their own browser. Continuity therefore means one thing: **the files are served from somewhere, and people know
where.** Progress is never lost by an outage. It stays in the browser, and the service worker keeps the app
working offline for anyone who has visited before.

## Targets

- **RTO (time to restore): 1 hour.** The site is served again from some host within an hour of detection.
- **RPO (data that may be lost): the last tagged release.** Every tag `v*` has a complete build on a GitHub
  Release (`release.yml`), and the repository is mirrored on Codeberg (`mirror.yml`). Learners' progress is not
  on our side, so it cannot be lost by us.

## What exists

| Copy | Where | Kept by |
|---|---|---|
| Primary site | Cloudflare Pages | builds `main` |
| Mirror site | Netlify | builds `main` |
| Source | GitHub, and Codeberg once set up | `mirror.yml` |
| Built site per tag | GitHub Releases | `release.yml` |
| Learner progress | each learner's browser, plus their own exported JSON | the learner |

Detection: the smoke check every 30 minutes (`monitor.yml` opens an `outage` issue) and the external uptime
monitor (`monitoring.md`).

## Contacts and channels

- **Owner:** the address in `REPORT_EMAIL` (`src/config/site.ts`).
- **Status page:** *add the link when it is set up* (`monitoring.md` §2).
- **Where to tell users:** the status page, a pinned GitHub issue (once the repository is public), and the
  author's LinkedIn (`AUTHOR` in `src/config/site.ts`). There are no accounts and no email list.

---

## Scenario 1: Netlify paused (including free-plan credit pauses)

Netlify's credit-based free plan pauses a site when the month's credits run out. Netlify is the mirror, so the
primary keeps serving.

- **Detection:** the monitor fails for the mirror only (if `MIRROR_URL` is set), or the uptime monitor shows the
  mirror down. Netlify also emails as credits run low.
- **Steps:**
  1. Confirm on Netlify, under *Usage* or *Billing*, that the cause is credits rather than an incident
     (netlifystatus.com).
  2. Do nothing urgent: the primary serves everyone. Note the date in the drill log.
  3. To lower usage, stop deploy previews and branch deploys ([LAUNCH-READINESS.md](../LAUNCH-READINESS.md) "Also open"). Builds use the most credits;
     Netlify skips builds for docs-only changes (`netlify.toml` `ignore`).
  4. If the primary is also down, go to scenario 2.
- **Verification:** the mirror answers again after the credit reset, and the monitor's next run is green.
- **User message:** usually none is needed. If people use the mirror address:

> The {APP_NAME} mirror at {mirror address} is paused until {date}. The main site at {SITE_URL} works as usual, and
> your progress is safe in your browser.

## Scenario 2: Cloudflare Pages down

- **Detection:** the monitor and the uptime monitor fail for the primary. Check cloudflarestatus.com.
- **Steps:**
  1. If Cloudflare reports an incident, wait up to 30 minutes, since most incidents clear in that time. Post
     the message below.
  2. Otherwise, or after 30 minutes, turn off the mirror's 301 to the primary so the mirror serves the app
     (`RUNBOOK.md`, "The primary is down"), check it, and point people to it: update the status page and post the
     message.
  3. If the outage lasts beyond the day and there is a custom domain, point the domain at the mirror. Add the
     domain on Netlify, then change the DNS record at the registrar. With a `*.pages.dev` address nothing can be
     repointed, so the mirror address is the way.
  4. If both hosts are down, restore the latest release on any static host (`RUNBOOK.md` "Restore from a
     release"). This is the 1-hour path.
- **Verification:** run `MONITOR_URL=<address> npm run monitor` against the address people now use, and check
  that the uptime monitor is green.
- **User message:**

> {APP_NAME} is unreachable at {SITE_URL} because of a problem at our host. Use {mirror address} until it is
> fixed. Your progress is stored in your browser, so it is safe; export it from Profile if you switch
> addresses, then import it there.

Progress is per address. Browsers keep data per origin, so the same learner on the mirror starts empty. They can
use Profile → Export, then Import, as the message says.

## Scenario 3: bad deploy, and how to roll back

- **Detection:** the smoke check fails while the uptime monitor is up, CI on `main` is red, or a visitor
  reports a broken page right after a merge.
- **Steps:**
  1. Roll back on both hosts to the last good deployment (`RUNBOOK.md` "Roll back"). This takes minutes, with
     no build.
  2. Revert or fix in git, let CI pass, and push.
  3. Visitors with the bad build open get "A new version of the app is available" once the fixed build is live.
     If the service worker itself is the problem, use the kill switch (`RUNBOOK.md` "Turn offline support
     off").
- **Verification:** run the monitor by hand. Open the site in a private window and play the first mission.
- **User message (only if people noticed):**

> A broken update of {APP_NAME} was live from {time} to {time} and has been rolled back. Reload the page (or choose
> Reload when the app offers a new version). Progress was not affected.

## Scenario 4: moving to a custom domain later

- **Steps:**
  1. Add the domain to the Cloudflare Pages project (*Custom domains*) and wait for its certificate.
  2. Set `VITE_SITE_URL` to the new address in `.env`, in Cloudflare's and Netlify's build environments, and in
     the monitor (it reads `.env`). Redeploy both hosts.
  3. Redirect the old address to the new one with a 301. For `*.pages.dev`, use a Cloudflare Bulk Redirect.
     The service worker cannot trap anyone on the old address: when `sw.js` is redirected, the page removes
     it (step 116).
  4. Learners' progress stays at the old origin. Before the move, tell people to export their progress, and
     after it to import (message below). The redirect alone does not carry localStorage across.
  5. Update the status page, the uptime monitor, `MIRROR_URL`, and the Netlify 301 target (`netlify.toml`) if
     it is in use.
- **Verification:** the new address passes the monitor, the old one answers 301, and canonical and share links
  show the new address.
- **User message (a week before, and on the day):**

> {APP_NAME} is moving to {new address} on {date}. Your progress is stored in your browser for the current address,
> so before the move open Profile → Export and save the file; after the move, open the new address and use
> Import. The old address will forward you automatically.

## Scenario 5: analytics down

GoatCounter is only a visitor count. The app never waits for it, because the counter fails silently.

- **Detection:** the GoatCounter dashboard shows no visits for hours while the site monitor is green, or
  goatcounter.com is unreachable.
- **Steps:**
  1. Check GoatCounter's status page or repository for an incident.
  2. Nothing to fix in the app: no user is affected. Note the gap in the drill log, because counts for that
     time are lost.
  3. If it stays down for good, set `COUNTER_URL = ''` in `src/config/site.ts`, which switches the counter off,
     and update the Privacy page. Pick any replacement under the brief's rule: no new tracking, cookies or
     third parties without the owner's decision.
- **Verification:** visits appear again on the dashboard. A production page sends its count; check this in the
  browser's network tab with the opt-out cleared.
- **User message:** none. Users are not affected.

## Scenario 6: a content error reported publicly

For example, a wrong command, a wrong explanation, or a mission that cannot be solved, reported in an issue, on
social media or by email.

- **Detection:** the "Report a problem" email or issue, a public post, or a mention.
- **Steps:**
  1. Thank the reporter publicly where they posted, within a day. Say it is being checked.
  2. Reproduce: open the lesson. For a simulator command, use `npm run sim -- '<command>'`. Compare with the
     real tool's documentation.
  3. Fix it in the lesson's YAML (`src/content/`). If it is the simulator, fix that and add a test. Run
     `npm test`. Every reference solution runs there, and `npm run learn:output` refreshes Learn outputs.
  4. Deploy and tag a patch release.
  5. Reply with the fix and credit the reporter if they agree.
- **Verification:** the reported steps now behave as the real tool does, and the tests pass.
- **User message (a public reply):**

> Thank you for reporting this. You were right: {what was wrong}. It is fixed in {lesson} as of today ({link to the
> change}). Your progress in that lesson is kept.

---

## Drill log (quarterly)

Each quarter, rehearse one scenario for real on a copy. Restoring the latest release to a new Netlify Drop site
and running the monitor against it covers scenarios 2 and 3. Record how long it took against the RTO.

| Date | Scenario | What was done | Time to restore | Findings / follow-ups |
|---|---|---|---|---|
| *(first drill after launch)* | 2 + 3: restore the latest release to a new static site | | | |
