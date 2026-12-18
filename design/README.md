# Opsipelago · "Expedition" design handoff

Visual direction **Expedition**: an illustrated field-guide adventure. Each career path is an island, Base Camp holds the shared lessons, locked content sits in fog. Dark theme is the default; a light theme is included.

`{SITE_HOST}` is a placeholder for the production domain. Replace it everywhere (screens, cards, OG template, components.md) before shipping.

## How to view

Open any file in `screens/` in a browser. Each one stamps the same screen into **12 frames: 320, 375, 768, 1024, 1280 and 1440 px, in dark and light**. A small inline script does the stamping, so JavaScript must be enabled. The layout inside each frame responds to the frame width through CSS container queries (`@container s (min-width: …)`). In production, use the same breakpoints as media queries.

Each file is self-contained: inline CSS, inline script, no external scripts and no images. The only external request is the Google Fonts stylesheet (Archivo, Red Hat Mono). If it fails to load, the system font fallbacks apply. For production, self-host both fonts (they are open source, SIL OFL).

Interactive bits that work in every frame:
- 01: the landing mini-sandbox (try `help`, `kubectl get pods`, `kubectl scale deploy web --replicas=4`, `kubectl delete pod <name>`)
- 03: the Lesson / Terminal / Console tabs below 1024 px
- 06: the name field updates every card, and the format buttons switch the preview
- 07: Replay buttons for the moments
- every header with ◐: switches that frame's theme

Reduced motion: every screen includes `@media (prefers-reduced-motion: reduce)`, which turns off all animation and transition. The motion notes at the top of each file give the full-motion spec and the reduced alternative.

## Files

### handoff/
- `handoff/tokens.css`: design tokens as CSS custom properties. Dark is the default; light applies via `[data-theme="light"]` or `prefers-color-scheme: light`. Also covers type, spacing, radii, shadows, motion, the reduced-motion override, breakpoints and z-index.
- `handoff/tokens.json`: the same tokens in W3C Design Tokens format, for Style Dictionary and similar tools.
- `handoff/components.md`: component list with exact values and states: button, card, tabs, terminal, console panel, map node and island, toast, modal and sheet, achievement card, share sheet, boss HUD, assets.
- `handoff/logo-mark.svg`: logo mark for dark backgrounds.
- `handoff/logo-mark-light.svg`: logo mark for light backgrounds.
- `handoff/logo-mark-mono.svg`: single-path mark in `currentColor`, for favicons, 16 px and one-colour use.
- `handoff/logo-lockup.svg`: mark plus "OPSIPELAGO" wordmark. The wordmark is live text (Archivo 800, 125% width), so outline it before shipping.
- `handoff/og-template.html`: 1200×630 social preview template in dark and light, with `{PAGE_KICKER}`, `{HEADLINE}` and `{SITE_HOST}` slots.

### screens/

The screens are the designer's mock-ups as delivered, kept unchanged: they still show the product's earlier name,
DevQuest (renamed to Opsipelago in December 2026). The live app takes its name from `src/config/site.ts`.

- `screens/01-landing.html`: final landing page. Hero with live sandbox, 3 CTAs, numbers row, "Your first 30 minutes", How it works, 4 feature sections, honesty strip, footer.
- `screens/02-archipelago-map.html`: quest map. Island list on small screens, scalable archipelago from 768 px up, all four waypoint states, keyboard focus, lesson popover, side panel.
- `screens/03-mission.html`: mission screen with lesson, terminal and console panels. Tabs below 1024 px, console drawer at 1024–1279 px, plus the hint, success, error and stuck states.
- `screens/04-boss-fight.html`: boss intro, in-fight HUD (hearts, objectives, optional timer, simulated metrics), win and lose screens.
- `screens/05-exam-simulator.html`: practice notice, in-progress view (countdown, task list, flag-for-review) and results.
- `screens/06-achievement-cards-and-share-sheet.html`: tiers 2, 3 and 4 in 1200×627, 1080×1080 and 1080×1920, plus the share sheet (preview, name, format, download, copy text, platform buttons).
- `screens/07-moments.html`: level-up, streak milestone and badge unlock, with timing, easing and reduced-motion notes.
- `screens/08-progress-safety.html`: first-visit "saved in this browser" notice, backup and restore, and "Move my progress to a new address".
- `screens/09-optional-account-invite.html`: the optional, non-blocking account invitation (design only), in context, with its display rules.
- `screens/10-states-empty-loading-offline-error-404.html`: empty, loading, offline, error and 404 states.
- `screens/11-handoff-overview.html`: visual reference for colours (both themes), type scale, spacing, radii, shadows, motion, breakpoints, component states and logo.

### Root
- `README.md`: this file.

## Not designed (out of scope or still open)

- **Final artwork**: boss illustrations, badge patches and per-boss landmarks. These are dashed placeholders with style notes. The rule is hand-inked, max 3 flat colours, no characters resembling known brands.
- **Full simulated consoles**: only the Cluster console (pods, replicas, events) and one Metrics board panel are designed. The Cloud console, the full Metrics/Prometheus-like explorer, dashboards and the GitOps/Argo-like view exist only as tabs and a summary card. Each needs its own original design.
- **Knowledge checks, multi-stage projects, the practice-exam catalogue, and the exam "review all tasks" screen.**
- **Boss walkthrough page** (linked from the lose screen) and **path/lesson detail pages** (linked from "Details" on the map popover).
- **Mobile menu (open state)**, settings page beyond backup and restore, and theme picker UI beyond the ◐ toggle.
- **Content pages**: About & disclaimers, Privacy, License, and the "Report a mistake" form.
- **Account flows** beyond the invitation: sign-in, sync, public profile page.
- **Favicon/app-icon PNG set, outlined wordmark, and per-page OG variants** (the template exists).
- **Sound design** (sound is off by default; none is specified).
- **Localisation, RTL and long-string stress tests.**
- **Review status of 768, 1024 and 1440 px layouts**: these were derived for this package from the reviewed 375 / 1280 / 1440 designs and the breakpoint rules. They have not had a separate design review.
- **Achievement cards are fixed-palette images**, so there is no dark/light variant per card by design. The light frames show the same cards.
