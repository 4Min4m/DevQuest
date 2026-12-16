# Hosting: Cloudflare Pages (primary) + Netlify (mirror)

Step 115. The same `main` builds on two hosts. Cloudflare Pages is the primary address. Netlify keeps serving
a full copy, so the site stays up if one host is down. Nothing about the hosting needs a paid plan. Opsipelago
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

1. Go to the Cloudflare dashboard, then *Workers & Pages*, *Create*, *Pages*, *Connect to Git*. Pick the
   repository and the production branch `main`.
2. Set the build settings:
   - Framework preset: *None*.
   - Build command: `npm run fetch:python && npm run build`.
   - Build output directory: `dist`.
   - Root directory: empty.
3. Set the environment variable `VITE_SITE_URL` to the Pages address (for example `https://<project>.pages.dev`,
   or the custom domain once there is one). The committed `.env` holds the same address for local builds.
   Update both when the site's name is decided (D3).
4. Turn off *Web Analytics* for the project. The Privacy page promises GoatCounter only.
5. Decide on branch previews. *Settings*, *Builds & deployments*, *Preview branches*: "None" is the
   recommended choice, because Netlify already builds previews.
6. Deploy, then run the checks below.

## Netlify (mirror)

Nothing changes on Netlify's side. Its build already uses `netlify.toml`. Set its `VITE_SITE_URL` to the
**primary** address, so canonical URLs and share links on the mirror point to Cloudflare. To retire the mirror
later, uncomment the 301 in `netlify.toml`.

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

## When something goes wrong

- **A page is blank and the console shows "Refused to …":** the policy blocks something the app needs. Change
  `scripts/lib/headers.ts`, not the generated `_headers`. The e2e suite runs under the same policy (`vite
  preview` sends it), and any violation fails a test, so reproduce the problem there first.
- **An old version keeps loading:** pages are `no-cache` and assets have new names on each build. Purge the
  host's cache once (Cloudflare: *Caching*, *Purge Everything*). For a single browser, open `/sw-off`. If the
  service worker itself misbehaves, use the owner's kill switch (`OFFLINE_SUPPORT = false`).
