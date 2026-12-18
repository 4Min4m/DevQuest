# Runbook

Routine operations. Disaster scenarios are in `BCP.md`. Hosting setup is in `cloudflare-pages-setup.md`. Checks
are in `monitoring.md`.

## Deploy

Merging into `main` deploys. Cloudflare Pages (primary, https://opsipelago.pages.dev) and Netlify (mirror,
https://opsipelago.netlify.app) both build the same commit with `npm run fetch:python && npm run build`. CI runs on the same push; a red CI means **roll back**, see below.
After a deploy:

1. Run the monitor by hand (*Actions*, *Monitor*, *Run workflow*), or run `npm run monitor` locally.
2. Open the site. Visitors with the app open get "A new version of the app is available" (service worker).

## Primary and mirror: how visitors are served

| | Normal (from launch) | The primary is down |
|---|---|---|
| https://opsipelago.pages.dev (primary) | serves the app | down |
| https://opsipelago.netlify.app (mirror) | answers every path with a 301 to the same path on the primary | serves the app itself |
| Canonical tag on every page | the primary | the primary (unchanged) |

Both hosts build every push to `main`, so the mirror always holds the same build as the primary, ready to serve. The
301 lives in `netlify.toml` (the commented block above the app rewrite): it is switched on at launch by uncommenting
it, and it is the only thing to change in an outage.

### The primary is down

1. Confirm it: the monitor or the uptime monitor fails for the primary, cloudflarestatus.com shows an incident, or
   `curl -sI https://opsipelago.pages.dev/` fails. Give a Cloudflare incident up to 30 minutes (`BCP.md` scenario 2).
2. Turn the mirror's redirect off: in `netlify.toml`, comment out the five lines of the 301 again, commit to `main`
   and push. Netlify rebuilds (a few minutes; *Deploys* shows it). The mirror now serves the app.
3. Check it: `curl -sI https://opsipelago.netlify.app/` answers `200`, not `301`; open it in a browser.
4. Tell people: post the `BCP.md` scenario 2 message with the mirror address. Progress is stored per address, so a
   learner moving to the mirror brings it with *Profile → Backup & restore* (a file or a move link).
5. When the primary is back: uncomment the 301 again, push, and check that `https://opsipelago.netlify.app/` answers
   `301` to the primary. Note the outage in the drill log (`BCP.md`).

The Cloudflare build of that push may fail while Cloudflare is down; it builds the next push once it is back.

GitHub Pages is not a third copy (it is off, `cloudflare-pages-setup.md`): it is only one of the places a release can
be restored to if both hosts are down for long (below).

## Release (the backup, RPO)

Tag every deploy you would want to restore, at least at the end of each body of work. **In the web UI** (no clone
needed): *Releases → Draft a new release*, a new tag such as `v1.0.0` (*Create new tag on publish*), target `main`,
*Publish release*; if no *Release* run starts, run it by hand (below). **From a clone:**

```bash
git tag -a v1.0.0 -m "Launch"
```

```bash
git push origin v1.0.0
```

`.github/workflows/release.yml` builds that tag, Python included, runs the unit tests, and attaches
`opsipelago-v1.0.0.zip` and its `.sha256` to a GitHub Release. To rebuild an existing tag, go to *Actions*,
*Release*, *Run workflow*, and enter the tag.

## Roll back a bad deploy (minutes)

The fastest way is on the hosts, without touching git:

- **Cloudflare Pages:** open the project, then *Deployments*. On the last good deployment, choose *…*,
  *Rollback to this deployment*.
- **Netlify:** open *Deploys*, pick the last good deploy, and choose *Publish deploy*. To stop the next push
  from replacing it before the fix is ready, lock auto publishing on the *Deploys* page.

Then fix it in git, so the next deploy is good:

```bash
git revert <bad commit>
```

```bash
git push origin main
```

If you locked Netlify's auto publishing, unlock it once the fix is pushed.

## Restore from a release (no working build on either host)

1. Download `opsipelago-<tag>.zip` from the GitHub Release and check it against the `.sha256` file:

```bash
sha256sum -c opsipelago-<tag>.zip.sha256
```

2. Unzip it. The folder is the whole site, including `_headers`, `sw.js` and Python. Any static host must answer unknown paths with `index.html` (SPA fallback), or deep links such as `/lessons/x/2` give the host's own 404.
3. Upload it:
   - **Netlify:** *Deploys*, then drag the folder onto the deploy area (a manual deploy). Or use Netlify Drop
     for a new site.
   - **Cloudflare Pages:** a project connected to git does not take uploads. Create a second project with
     *Direct Upload* and upload the folder, or use the command line:

```bash
npx wrangler pages deploy <folder> --project-name <project>
```

4. Point people to that address (`BCP.md` message templates). Run the monitor against it with `MONITOR_URL`.

## Turn offline support off

- **One browser:** open `/sw-off` on the site.
- **Everyone:** set `OFFLINE_SUPPORT = false` in `src/config/site.ts`, then deploy. Each open copy removes its
  worker and caches the next time it checks for an update: when its tab becomes visible again, or within the
  hour.

## Purge a host's cache

Pages are `no-cache` and assets change names on each build, so this is rarely needed. On Cloudflare, use
*Caching*, *Configuration*, *Purge Everything* for a custom domain. A `*.pages.dev` address is purged on each
deploy. On Netlify, use *Deploys*, *Trigger deploy*, *Clear cache and deploy site*.

## Codeberg mirror (D9)

`.github/workflows/mirror.yml` pushes `main` and every tag to Codeberg once it is set up:

1. On codeberg.org, create an empty repository (no README), for example `<you>/opsipelago`.
2. Create a token: *Settings*, *Applications*, *Generate new token*, with the repository read-and-write scope.
3. On GitHub, open the repository's *Settings*, *Secrets and variables*, *Actions*:
   - Under *Secrets*, add `CODEBERG_TOKEN` (the token).
   - Under *Variables*, add `CODEBERG_REPO` (`<you>/opsipelago`).
4. Go to *Actions*, *Mirror*, *Run workflow*. The Codeberg repository now has `main` and the tags.

Without the secret and the variable, the workflow does nothing and passes. If the token expires, the workflow
fails: make a new token and replace the secret.

## Change the site address

See `BCP.md` scenario 4. Then put the address in `.env` and run `npm run og`: the share images show it (step 133c).

## Analytics down or changed (GoatCounter)

Nothing in the app waits for the counter: a failed hit is dropped silently. If GoatCounter is down, wait. If its
`/count` parameters change (they are documented as stable; a change would come with a new endpoint), update
`hitUrl` in `src/counter.ts` and `docs/ops/analytics.md`. To stop counting everywhere at once, set `COUNTER_URL` to
`''` in `src/config/site.ts` and deploy: the Content-Security-Policy then allows no other host at all.

## Routine checks (monthly, 5 minutes)

- `outage` issues: closed? How long were they open?
- Releases: is the latest tag recent?
- Codeberg: does it match GitHub (`main` and the latest tag)?
- Uptime monitor: are both monitors green, and is the status page up?
- The hosts' usage pages: is Netlify far from its credit limit?
- GoatCounter: are page views and `mission-completed` events still arriving (`docs/ops/analytics.md`)?
