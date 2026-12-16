# GitHub repository settings (by hand, at launch)

Step 139 prepared the repository files; these settings live on GitHub and only the owner can change them. Do them
on launch day, when the repository goes public (decision D1).

## 0. Rename the repository to `opsipelago` (step 143)

The code already points at `https://github.com/4Min4m/opsipelago` (`REPO_URL` in `src/config/site.ts`): the
README, "Report a mistake", "Suggest a lesson", the About page and the footer. In this order:

1. **Merge** the branch with the rename into `main`. Both hosts rebuild. Until step 2, the new issue and source links
   show GitHub's 404 page, so do step 2 right after.
2. **Rename:** GitHub → the repository → **Settings → General → Repository name** → `opsipelago` → **Rename**.
3. **Your clone:** in each local copy,

   ```bash
   git remote set-url origin https://github.com/4Min4m/opsipelago.git
   ```

   (`git remote -v` shows the result).
4. **Deploys still trigger:** push a small change (for example a line in `docs/HISTORY.md`, which neither host
   builds for) or use each dashboard's "retry deploy", then check that a new deploy appears in Cloudflare Pages
   (project → Deployments) and Netlify (site → Deploys). If one does not, reconnect the repository in that
   dashboard: Cloudflare Pages → Settings → Builds → Git repository; Netlify → Site configuration → Build & deploy →
   Link repository.
5. **Old address redirects:** open `https://github.com/4Min4m/DevQuest`; GitHub should forward you to
   `https://github.com/4Min4m/opsipelago`. Never create a new repository called `DevQuest` in your account: that
   would end the redirect.

What else the rename touches:

- **Nothing in the workflows** names the repository; `mirror.yml` reads `CODEBERG_REPO`, and the monitor reads
  `.env` and `vars.MIRROR_URL`. Variables and secrets stay with the repository.
- **Claude Code sessions** are tied to the repository name: after the rename, start a new session with
  `4Min4m/opsipelago` attached.
- **Links already shared** to the old repository (issues, files) keep working through GitHub's redirect.

## 1. The repository is public; the app knows it

Done (December 2026): the repository is public and `REPO_PUBLIC = true` in `src/config/site.ts`, so the About page
shows the source and licence links, and "Report a mistake" / "Suggest a lesson" open the GitHub issue forms (the
email stays as the fallback, under "Email instead").

## 2. About box

**Settings → General** (or the ⚙ next to "About" on the repository page):

- **Description:** Learn DevOps, SRE, platform and ML engineering by doing, in a simulated terminal. Free,
  no account, runs in your browser.

  (The app's tagline, `APP_TAGLINE` in `src/config/site.ts`, plus the brief's promises.)
- **Website:** the site address in `.env` (`VITE_SITE_URL`).
- **Topics** (suggested, up to 20): `devops`, `learning`, `education`, `linux`, `docker`, `kubernetes`, `terraform`,
  `aws`, `sre`, `platform-engineering`, `gitops`, `ci-cd`, `observability`, `simulator`, `terminal`,
  `gamification`, `typescript`, `react`, `browser`, `hands-on-labs`.
- Untick **Releases**, **Packages** and **Deployments** in the About box only if you want a cleaner page; leaving
  them is harmless.

## 3. Social preview

**Settings → General → Social preview → Edit → Upload an image**: `.github/social-preview.png` (1280×640, made by
`npm run og` from the share-image template). Rerun `npm run og` and upload it again after the final site address is
in `.env`: the image shows the address.

## 4. Issue labels

The issue forms put the labels `bug`, `content` and `lesson-request` on new issues, and the monitor workflow creates
`outage` itself. GitHub has `bug` by default; create the other two once (GitHub → **Issues → Labels → New label**),
or with the GitHub CLI:

```bash
gh api repos/4Min4m/opsipelago/labels -f name=content -f color=0e8a16 -f description="A mistake in a lesson, mission, hint, quiz or simulated tool"
```

```bash
gh api repos/4Min4m/opsipelago/labels -f name=lesson-request -f color=1d76db -f description="A lesson, tool or topic someone wants to practise"
```

## 5. Security

**Settings → Security → Code security**:

- **Private vulnerability reporting: Enable.** `SECURITY.md` points reporters to it.
- **Secret scanning** and **push protection: Enable** (free for public repositories). Mission secrets are
  assembled from placeholders (`FAKE_SECRETS` in `src/content/index.ts`), so they don't trigger it.
- **Dependabot alerts: Enable.**

## 6. Features and branches

- **Settings → General → Features:** keep **Issues** on. Turn **Wiki** off (the docs live in `docs/`). Turn on
  **Discussions** only if you want to answer questions there.
- **Settings → Branches:** a protection rule on `main` that requires the `ci` workflow to pass before merging.
