# GitHub repository settings (by hand, at launch)

Step 139 prepared the repository files; these settings live on GitHub and only the owner can change them. Do them
on launch day, when the repository goes public (decision D1).

## 1. Make the repository public and switch the app over

1. GitHub → the repository → **Settings → General → Danger Zone → Change visibility → Public**.
2. In `src/config/site.ts`, set `REPO_PUBLIC = true`. This turns on the About page's source and licence links,
   and "Report a mistake" / "Suggest a lesson" open the GitHub issue forms instead of an email (the email stays as
   the fallback). Commit to `main`; both hosts rebuild.

Do step 2 only after step 1: while the repository is private, the issue links would show GitHub's 404 page.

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
gh api repos/4Min4m/DevQuest/labels -f name=content -f color=0e8a16 -f description="A mistake in a lesson, mission, hint, quiz or simulated tool"
```

```bash
gh api repos/4Min4m/DevQuest/labels -f name=lesson-request -f color=1d76db -f description="A lesson, tool or topic someone wants to practise"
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
