# Hosting: Cloudflare Pages (primary) + Netlify (mirror)

Step 115, names from step 144. The same commit of `main` builds on two hosts:

| Role | Host | Address | Name in the dashboard |
|------|------|---------|-----------------------|
| Primary | Cloudflare Pages | https://opsipelago.pages.dev | project `opsipelago` |
| Mirror | Netlify | https://opsipelago.netlify.app | site `opsipelago` (renamed from `devopsquest`, never shared) |

Every copy says the primary is canonical (`SITE_URL`, from `.env`). From launch, the mirror answers every request
with a 301 to the same path on the primary (`netlify.toml`), and keeps a full build ready: if the primary is down, the
owner turns the 301 off and the mirror serves the app (`RUNBOOK.md`, "The primary is down"). There is no third copy:
GitHub Pages is off (see the end of this file). Nothing about the hosting needs a paid plan. Opsipelago
uses no server code, no Workers or Functions, and no Cloudflare analytics.

## What the repository already provides

| File | What it does | Read by |
|------|--------------|---------|
| `dist/_headers` | Written by the build from `scripts/lib/headers.ts`. Sets cache rules (assets immutable for a year, Python runtime a week, pages `no-cache`), the Content-Security-Policy (own origin plus the GoatCounter counter only), `X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Permissions-Policy`. | Cloudflare Pages and Netlify |
| (no `404.html`) | Deliberately absent: without a top-level `404.html`, Cloudflare Pages treats the site as a single-page app and answers every unknown path with `index.html` (status 200). The app's router then shows the page, or its own "Off the map." screen. | Cloudflare Pages |
| `.nvmrc` | Node 22 for the build. | Cloudflare Pages (Netlify reads `netlify.toml`) |
| `netlify.toml` | The mirror's build, the SPA rewrite `/* → /index.html 200` (files that exist are served first), plus a commented-out 301 to the primary address. | Netlify |
| `VITE_HOSTING_PROVIDER` | Set by `vite.config.ts` from the host's own build variables (`CF_PAGES`, `NETLIFY`). Each copy names its own host on the Privacy page. | the build |

The app uses path URLs (`/lessons/linux-basics/2`, step 121) with Vite's `base` at `/`. Old hash links
(`/#/lesson/...`) are rewritten to their path when the page loads. No `_redirects` file is needed on Cloudflare.

Cloudflare limits: 25 MiB per file and 20 000 files per deploy. The largest file, the SciPy wheel, is about
13 MiB, and there are 26 Python files in all. `scripts/lib/headers.test.ts` fails if a file reaches the limit.

## One-time setup on Cloudflare (owner)

0. **Pages, not Workers.** *Workers & Pages → Create* opens the **Workers** flow first: it asks for a *Deploy command*
   (`npx wrangler deploy`) and a *Path*, and would give a `workers.dev` address. That is the wrong product here. Cancel
   it (if a Worker was created, delete it: the Worker → *Settings* → *Delete*), then on the *Create* page use the
   **Pages** option (the *Pages* tab, or the link "Looking to deploy Pages? Get started" near the bottom) and choose
   *Import an existing Git repository*. The Pages form has *Framework preset* and *Build output directory*.
1. Go to the Cloudflare dashboard, then *Workers & Pages*, *Create*, *Pages*, *Connect to Git*. Pick the
   repository and the production branch `main`. Name the project **`opsipelago`**: the name becomes the address
   `opsipelago.pages.dev`.
2. Set the build settings:
   - Framework preset: *None*.
   - Build command: `npm run fetch:python && npm run build`.
   - Build output directory: `dist`.
   - Root directory: empty.
3. Leave `VITE_SITE_URL` unset: the committed `.env` already holds `https://opsipelago.pages.dev`. Set it here (and in
   `.env`) only when the address changes, for example to a custom domain.
4. Turn off *Web Analytics* for the project. The Privacy page promises GoatCounter only.
5. Decide on branch previews. *Settings*, *Builds & deployments*, *Preview branches*: "None" is the
   recommended choice, because Netlify already builds previews.
6. Deploy, then run the checks below.

## Netlify (mirror)

1. Rename the site: Netlify → the site → *Site configuration* → *Site details* → *Change site name* →
   `opsipelago`. The address becomes `https://opsipelago.netlify.app`; the old `devopsquest.netlify.app` stops
   answering (it was never shared).
2. Its build already uses `netlify.toml`. Under *Site configuration* → *Environment variables*, make sure
   `VITE_SITE_URL` is **not** set (or is set to the primary address): the mirror's canonical URLs and share links
   must point to the primary.
3. In the repository, set the variable `MIRROR_URL` to `https://opsipelago.netlify.app` (*Settings* → *Secrets and
   variables* → *Actions* → *Variables*), so the monitor checks the mirror too.
4. At launch, uncomment the 301 at the top of `netlify.toml`'s redirects and push. From then on, a visit to the
   mirror lands on the primary; the monitor's mirror check follows the redirect, so it then checks that the redirect
   works and the primary answers.

## Checks after a deploy

Run these against each host:

```bash
curl -sI https://<address>/ | grep -iE 'content-security-policy|cache-control|x-content-type'
```

```bash
curl -sI https://<address>/assets/<any file in dist/assets> | grep -i cache-control
```

```bash
curl -s -o /dev/null -w '%{http_code}\n' https://<address>/no-such-page
```

You should see:
- The policy, and `no-cache` on `/`.
- `immutable` on the asset.
- `200` for the unknown page (the app answers it, and shows its "Off the map." screen).

Then open the site and the Privacy page. Check that *Hosting* names the right host. Open the ML lesson
"Python basics" and run a cell; Python must load. The browser's console must show no Content Security Policy
errors.

## Offline support (service worker, step 116)

The build writes `sw.js` (from `scripts/lib/sw.ts`), plus `sw-off.html` and `sw-off.js`. The page side is
`src/sw.ts`, which registers only in production builds.

- **Caches:** they are versioned. `dq-shell-<build>` holds the page and its start files. `dq-assets` holds
  hashed files as they are used, pruned to the current build. `dq-pyodide-<version>` holds Python. A new build
  deletes the old caches when it takes over.
- **Pages:** they are network-first. Whatever the host answers wins, a 404 or a redirect included. The saved
  copy is used only when the network fails or takes more than 4 s.
- **New build:** visitors with the app open see "A new version of the app is available" with *Reload* and
  *Later*.
- **Host move or removal:** each visit first fetches `sw.js` without the cache. If it is redirected, missing,
  or answered with a page instead of a script, the page removes every worker and cache. A 301 from the old
  host to a new one therefore never traps anyone on an old copy.
- **Kill switches:**
  - **One visitor:** open `/sw-off`. The worker answers it, or `sw-off.html` does when there is no worker.
  - **Everyone (owner):** set `OFFLINE_SUPPORT = false` in `src/config/site.ts` and deploy. The new `sw.js`
    clears its caches, unregisters and reloads open pages.

`e2e/offline.e2e.ts` tests the offline reload, the update prompt, `/sw-off` and the removed `sw.js`.

## GitHub Pages: off, an emergency option only

The repository had a GitHub Pages workflow until step 45 (`deploy.yml`, removed then); there is none now, and the
GitHub API reports no Pages site for the repository (checked 16 December 2026). Keep it that way: a third public copy
would compete with the primary in search results, and GitHub Pages cannot send our headers (`_headers`: the
Content-Security-Policy, cache rules), so it would be the weakest copy.

Only if both hosts are down for long (`BCP.md` scenario 2, step 4), GitHub Pages is one of the static hosts a release
can be restored to (`RUNBOOK.md`, "Restore from a release"). Turn it off again afterwards (*Settings* → *Pages* →
*Unpublish site*).

## When something goes wrong

- **A page is blank and the console shows "Refused to …":** the policy blocks something the app needs. Change
  `scripts/lib/headers.ts`, not the generated `_headers`. The e2e suite runs under the same policy (`vite
  preview` sends it), and any violation fails a test, so reproduce the problem there first.
- **An old version keeps loading:** pages are `no-cache` and assets have new names on each build. Purge the
  host's cache once (Cloudflare: *Caching*, *Purge Everything*). For a single browser, open `/sw-off`. If the
  service worker itself misbehaves, use the owner's kill switch (`OFFLINE_SUPPORT = false`).
