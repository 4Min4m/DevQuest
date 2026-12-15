# Launch readiness

The brief's checklist (BRIEF §Phase 6, item 3), each line with its evidence. **Done** means the evidence is in the
repository and checked by tests or a report. **Owner** means only the owner can do it, because it needs the live
site, a GitHub or host setting, a decision, or real people. Launch when every line is ticked.

Status on 2026-12-15, after step 141 (branch `claude/practical-ritchie-bom7vx`, not yet merged).

| # | Brief's line | Status | Evidence / what is left |
|---|---|---|---|
| 1 | Phase 1 audit: no open items (or each one accepted by me in writing) | **Done** | [01-legal-report.md](prelaunch/01-legal-report.md) "C2 answers": every recommendation accepted on 2026-12-14; [accuracy-review.md](prelaunch/accuracy-review.md) (C2, accepted); [similarity-report.md](prelaunch/similarity-report.md): 0 passages over the threshold. One action left from that phase: push the `last-mit-release` tag (launch day, step 2). |
| 2 | Legal pages live and linked | **Done in the build; live = Owner** | About, Privacy, Terms, Sources, License: `src/content/pages/`, linked from the footer and the Menu, prerendered (`e2e/pages.e2e.ts`, `e2e/prerender.e2e.ts`). "Live" once the site is deployed from `main`. Read the About page once: it says "all content was reviewed by the author" in your name. |
| 3 | Landing page, meta tags, OG images and sitemap live; link preview checked with LinkedIn Post Inspector | **Done in the build; live + Post Inspector = Owner** | Landing `src/ui/landing/` (`e2e/landing.e2e.ts`); head tags `src/ui/meta.ts`; 41 prerendered pages + `sitemap.xml` + `robots.txt` (`scripts/prerender.tsx`, `e2e/prerender.e2e.ts`); share images `public/og/` (`og.test.ts`). After the final address is in `.env` and `npm run og` is rerun: paste the home page, a path page and an achievement page into linkedin.com/post-inspector. |
| 4 | Cloudflare Pages live; Netlify mirror redirect enabled | **Owner** | Steps in [ops/cloudflare-pages-setup.md](ops/cloudflare-pages-setup.md). The mirror's 301 is in `netlify.toml`, commented out (brief §2.3: disabled by default, the owner enables it when the primary is live). |
| 5 | Monitoring tested with a deliberate failure; one runbook drill done | **Owner** | Monitor workflow and the external uptime monitor: [ops/monitoring.md](ops/monitoring.md). Deliberate failure, no code change: set the repository variable `MIRROR_URL` to an address that does not exist (for example `https://devquest-no-such-site.pages.dev`), run *Actions → Monitor*: an `outage` issue opens. Restore the variable and run it again: the issue is commented and closed. Drill: [ops/BCP.md](ops/BCP.md) scenarios 2 + 3 (restore the latest release to a new static site); write it in the drill log at the end of BCP.md. |
| 6 | Export, import and transfer tested | **Done** | `src/storage/roundtrip.test.ts`, `src/storage/*.test.ts`, `src/game/backupFile.test.ts` (backup files and move links); in a browser: `e2e/backup.e2e.ts`, `e2e/journeys.e2e.ts` (a backup file and a move link arrive whole in another browser context), `e2e/storage.e2e.ts`. On real devices: the friend test's Part 3 (line 10). |
| 7 | Achievement cards tiers 2–4 working | **Done** | `e2e/achievements.e2e.ts` (tier 2 toast after the tenth hands-on mission, tier 3 stage and project cards, tier 4 path results step); cards in three sizes: `e2e/journeys.e2e.ts`; public achievement pages: `e2e/achievement-pages.e2e.ts`. |
| 8 | Design implemented; `design-gaps.md` and `design-qa.md` reviewed by me | **Implemented; review = Owner** | Steps 118–133 in [prelaunch/PLAN.md](prelaunch/PLAN.md); [design-qa.md](prelaunch/design-qa.md) (screens at 320–1440 px, both themes; `e2e/design-qa.e2e.ts`; side-by-side screenshots: `npm run design:qa`); [design-gaps.md](prelaunch/design-gaps.md). Two behaviour changes to accept: the compact header up to 1279 px, and the footer's links in the Menu on phones ([05-quality-report.md](prelaunch/05-quality-report.md), decision 1). |
| 9 | Contrast and Lighthouse budgets met | **Done** | [contrast-report.md](prelaunch/contrast-report.md): 365/365 WCAG pairs pass; [lighthouse-report.md](prelaunch/lighthouse-report.md): Performance 93–98 on the landing page (budget 90), Accessibility, Best Practices and SEO 100 on 11 pages (budget 95), measured on the production build locally. Run `npm run lighthouse` once more against the live site. |
| 10 | Friend test with 5 people done; blocking issues fixed | **Owner** | Script and record sheet: [qa/FRIEND-TEST.md](qa/FRIEND-TEST.md). Send the blocking issues back; each is fixed in a new session. |

## Launch day, in order

1. **Merge** `claude/practical-ritchie-bom7vx` into `main` ([AFTER_MERGE.md](AFTER_MERGE.md) §1). CI must be green.
2. **Push the tag** `last-mit-release` (commands in [01-legal-report.md](prelaunch/01-legal-report.md), step 113).
3. **Pick the final address** (decision D3) and put it in `.env` (`VITE_SITE_URL`). Then run:

   ```bash
   npm run og
   ```

   Commit the images, the hash and `.github/social-preview.png`.
4. **Cloudflare Pages**: create the project ([ops/cloudflare-pages-setup.md](ops/cloudflare-pages-setup.md)) and run
   the checks after a deploy. **Netlify**: set its `VITE_SITE_URL` to the primary address; uncomment the 301 in
   `netlify.toml` when you want the mirror to redirect (line 4).
5. **Monitoring**: the uptime monitor and `MIRROR_URL`, the deliberate failure, one drill (line 5). Optional:
   the Codeberg mirror (`CODEBERG_TOKEN`, `CODEBERG_REPO`).
6. **Checks on the live site**: LinkedIn Post Inspector (line 3), `npm run lighthouse` against it (line 9), and
   the GoatCounter dashboard shows your own visit ([ops/analytics.md](ops/analytics.md)).
7. **Friend test** with 5 people (line 10), then fix what blocks.
8. **Repository public** with its settings ([ops/repository-settings.md](ops/repository-settings.md)), then
   `REPO_PUBLIC = true` in `src/config/site.ts`.
9. **First release**: set `"version": "1.0.0"` in `package.json` (the app shows it as `APP_VERSION`), commit, and tag
   `v1.0.0` on `main`; `release.yml` attaches the zipped build to a GitHub Release (the
   backup the BCP restores from).
