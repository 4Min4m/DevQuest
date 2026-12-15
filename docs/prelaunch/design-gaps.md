# Design gaps: values with no matching token (step 118)

Step 118 imported `design/handoff/tokens.css` unchanged as `src/ui/design/tokens.css` (a test keeps the two
identical). It aliased the app's older variables to tokens and replaced the app shell's GitHub-dark colours
with tokens. This report lists what has **no exact token**: how each one is handled now, and the step that
settles it. No token value was changed (that would be checkpoint C3).

## The theme rule

The plan said to add one line so that `[data-theme="dark"]` beats `prefers-color-scheme`. **It was not
needed.** In the tokens file, the system rule only applies to `:root:not([data-theme])`, so any `data-theme`
value, `dark` included, already wins. `src/ui/design/design.test.ts` checks the selector, and
`e2e/design.e2e.ts` checks the result in Chromium. The tokens file stays byte-for-byte the design's.

## Colours mapped to the nearest token

| Old value (GitHub palette) | Used for | Now | Exact? | Settled in |
|---|---|---|---|---|
| `#238636` / `#2ea043` + `#fff` | primary buttons | `--dq-primary` + `--dq-on-primary` | yes (role) | 127, button component with press shadow |
| `#3fb950`, `#0ca30c` | success, done | `--dq-success` | yes | none |
| `#f85149`, `#ffa198`, `#ec5b5b` | errors, hearts | `--dq-danger` | hearts: no "heart" token | 129, HUD |
| `#d29922`, `#fab219`, `#f0b72f`, `#d9a441` | warnings, XP and streak gold | `--dq-warning` | XP and streak have no token of their own | 129, HUD |
| `#58a6ff` (+ alpha) | accent: links, active tab, focus glow | `--accent` → `--dq-primary` | links: the design has no link colour | 127 |
| `#1f6feb` (alpha) | active mission, info panels | `--dq-info` (`color-mix`) | yes (role) | none |
| `#8957e5`, `#a371f7` | boss fights, level-up pill | `--dq-island-ml` | **no**: no boss or level token | 129, boss HUD |
| `#8b949e`, `#9da7b3`, `#6e7681` | muted text | `--dq-text-muted` | yes | none |
| `#161b22`, `#21262d` | chips, inner panels | `--dq-surface-2` | yes | none |
| alpha variants (`…66`, `…14`, `rgba(…)`) | tinted backgrounds and borders | `color-mix(in srgb, var(--token) N%, transparent)` | no tint tokens | 127 |
| `#fff` behind notebook plots | Matplotlib figures | kept white | plots are white images | none (correct in both themes) |

## Not converted in this step (on purpose)

- **Simulated consoles** keep their own palettes: Grafana `--g-*`, AWS `--a-*`, Argo CD `--ac-*`,
  Headlamp, Vault and Forge. Decision D10 gives consoles a light theme of their own, and the brief asks that
  they not look like the real products. That restyle is step 127 (127b–127d). They look the same in both app
  themes. *Done in 127a:* the views (Cluster, Containers, Cloud Network, Chart), the browser frame and the
  Metrics page (simulated Prometheus), see below.
- **Terminal ANSI colours:** xterm's 16-colour palette (the green prompt, the cyan titles) has no tokens. The
  tokens define `--dq-terminal-prompt/ok/err/sys` but not a mapping of the 16 ANSI colours. For now the
  terminal takes background, text, cursor and selection from the tokens (`src/ui/design/theme.ts`), and the
  ANSI colours stay xterm's defaults. Proposal for step 126 (terminal restyle): green → `ok`, red → `err`,
  bright black → `sys`, yellow → `warning`, cyan → `info`.
- **Font sizes:** the shell uses 12, 12.5, 13, 14, 15, 16, 18, 22, 26 and 40 px. The type scale has 12 (caption),
  13 (label), 14 (body-s), 15 (terminal), 16 (body-m), 17 (title-s), 20 (body-l), 22 (title-m) and 30
  (title-l). The values not on the scale are 12.5, 18, 26 and 40. Components move to the scale as they are
  restyled (126–129).
- **Radii:** 2, 3, 4, 6 and 8 px are used, and the smallest token is 6 px (`xs`). The rest get moved to the
  scale with their components.
- **Spacing:** padding and gaps such as 2, 6, 10 and 14 px are off the 4 px scale. Same plan.
- **Shadows and motion:** only the update prompt uses tokens so far (`--dq-shadow-popover`, `--dq-z-toast`,
  `--dq-dur-quick`, `--dq-ease-out`).

## Fonts

Archivo 2.001 (variable, weight 400–800, width 100–125) and Red Hat Mono 1.030 (variable, weight 400–600) come
from the upstream repositories. They are subset to Latin plus punctuation, arrows and box drawing by
`scripts/subset-fonts.sh`, and the files are 89 kB and 20 kB. Both are preloaded with `font-display: swap`. The
terminal starts with the system monospace font and switches to Red Hat Mono once it has loaded, so xterm
measures the right glyphs. Characters outside the subset fall back to the system font. Emoji are not in
either font.

## Simulated consoles (step 127)

| Console | Value with no token | Used | Why |
|---|---|---|---|
| all | `--dq-c-console-bg` (`#1a1611` dark, `--dq-surface-2` light; from step 122) | console panels, web page heads | components.md §5 gives the literal |
| all | 36 px control height from 1024 px (44 px below) | console tabs, browser bar, chart controls | consoles are dense; touch sizes kept on tablets and phones |
| Chart | series = `island-cloud`, `island-devops`, `island-ml`, `island-sre`, then dashed | line chart, legend | no chart palette token; success/warning (= basecamp/platform) are status colours |
| Cluster | box radius 12 px (`--dq-radius-md` value in an SVG `rx`) | topology boxes | SVG attributes can't read CSS variables |
| Browser | `#fff` page behind simulator-written HTML | `.browser-html` iframe | the visitor's own page, shown as a browser shows it |
| Cloud, Dashboards | tints `color-mix(<status token> 10–18 %, transparent)` | alerts, row hover and selection, label browser | no tint tokens; mixing keeps both themes right |
| Cloud | modal scrim `rgba(15, 13, 9, 0.7)` | console dialogs | same value as the app's own scrim |
| Dashboards | log levels: critical `island-ml`, trace `text-2`, unknown `text-muted` | Explore logs volume, row borders, log details | Loki's level palette has seven levels; status tokens cover four |
| GitOps, Cluster Explorer | card ring `0 0 0 1px var(--dq-border)` in place of the products' drop shadows | tiles, cards, tables | flat cards read in both themes; no ring token |
| GitOps, Cluster Explorer | primary hover `color-mix(primary 85 %, text)` | primary buttons | no hover token for primary |
| Code Hosting | "Merged" = `--dq-island-ml` | pull request pill and icon | no purple status token; the ML island's purple reads as a fourth state |
| Code Hosting | avatar colour `hsl(<hash of the name> 45% 55%)` | user avatars | an identity colour per user, set inline; initials are decorative (`aria-hidden`) |

## Exam simulator (step 128a)

| Value with no token | Used | Why |
|---|---|---|
| tints `color-mix(warning 12 % / 14 %, bg)` | exam notice, Flagged button, current task | no tint tokens; text on them is `--dq-text` (sand text is 4.0:1 in light) |
| timer 24 px (22 px below 640 px), weight 800, display width, tabular figures | *Time left* | design 05 sets 24 px Archivo; no token between title-m and title-l |
| results score 72 px, 88 px from 768 px | the big percentage | design 05's results size; display-m is smaller |
| task sidebar 260 px from 1024 px | task list | design 05 |
| results area bar 10 px high | score by area | design 05 |

## Exams, projects, knowledge checks (step 128b)

No design of their own; they follow design 05 (eyebrow, display title, facts, sand timer, results bars).

| Value with no token | Used | Why |
|---|---|---|
| tints `color-mix(success / danger / info 8–12 %, surface or bg)` | knowledge check options and feedback | no tint tokens; text on them is `--dq-text` (success text on its tint is checked) |
| task chips 40 px square | practice exam task list | design 05's list rows are 40 px; touch-min is kept by the Prev / Flag / Next bar |
| stage marks 24 px circles | project stage lists | no size token for list markers |
| option and chip borders `--dq-border-input` | knowledge check options, move buttons, task chips | `border-strong` is under 3:1 on `bg`; controls need 3:1 |

## Progress safety (step 129a, design 08)

| Value with no token | Used | Why |
|---|---|---|
| notice width 420 px, tile 40 px | first-visit notice | design 08's toast size; no size tokens for toasts |
| rise 16 px | notice entrance | design 08; motion tokens give duration and easing only |
| tints `color-mix(success / danger / warning 12 %, bg)`, `primary 10 %, surface` | backup messages, the too-large-link warning, drop zone while dragging | no tint tokens; text on them is `--dq-text` / `--dq-text-2` (checked) |
| step numbers 28 px circles | move panel | no size token for list markers |
| notice outline `--dq-border-input` | first-visit notice | `border-strong` is under 3:1 on `surface` |

## Report a mistake (step 129b)

No design of its own beyond design 10's "Report a mistake" ghost button; the dialog uses `Modal`.

| Value with no token | Used | Why |
|---|---|---|
| checkbox 20 px, `accent-color: --dq-primary` | "Include my last commands" | native checkbox; the label row keeps `--dq-touch-min` |
| commands box max-height 180 px | the commands that will be included | ten lines at most; scrolls beyond |

## Share sheet (step 130a)

| Value with no token | Used | Why |
|---|---|---|
| target grid `minmax(124px, 1fr)` | platform buttons | nine targets: three columns on desktop, two on a phone |

## Share triggers (step 130b)

| Value with no token | Used | Why |
|---|---|---|
| counts 44 px, `--dq-warning` | path complete step | the moments' display numbers, smaller (three side by side) |
| toasts as a bottom sheet on phones | lesson / milestone toasts over the win card | components.md §7; the lesson toast leaves after 6 s, a milestone toast has ×  |

## States (step 131)

| Value with no token | Used | Why |
|---|---|---|
| empty island 260 × 84 px, 3 px dashed, organic radius `52% 48% 60% 40% / 45% 55% 45% 55%` | empty state | design 10's values |
| 404 ring 260 × 110 px, 3 px dashed `--dq-info`, 404 at 44 px | 404 page | design 10's values |
| loading appears after 300 ms, one line per 80 ms | boot log | design 10's timing; no delay tokens |
| boot log in-progress line `--dq-terminal-text` | loading | the design's `#e8c46a` is the dark warning; the light theme's warning is unreadable on the always-dark terminal |
| offline strip: detail hidden below 768 px | offline banner | the pill alone fits a phone header |

## Header, phone menu, settings (step 132a)

The mobile menu and the settings page have no design (brief: build simple versions from tokens and components).

| Value with no token | Used | Why |
|---|---|---|
| header breakpoint 768 px: below it, logo + streak/level/XP (mono 13 px, no XP bar) + Menu. **Step 136: 1280 px** (the full header wrapped onto 2–3 rows from 768 to 1279; `design-qa.md` #8) | header | seven places, the roadmap and the theme need about 1200 px on one row |
| logo = mark + uppercase wordmark, the wordmark hidden (still read) below 420 px (step 136) | header | the design's header lockup; below 420 px the wordmark pushed the stats onto two lines |
| XP number hidden below 380 px | header | logo, streak, level and Menu still fit a 360 px phone |
| Menu = `Modal` (bottom sheet below 768 px), places in a 2-column grid of 48 px tiles, current place in `--dq-primary` | phone menu | components.md §8; 48 px touch targets |
| theme picker: a segmented pill of three radios, the chosen one `--dq-primary` on `--dq-on-primary` | phone menu, Profile settings | the same shape as the Tabs' pill; a radio group so the choice is announced |
| settings fields max 520 px, labels mono `--dq-text-label` | Profile settings | the form labels of the share sheet and report dialog |
| places as a plain row under the header when the menu's chunk can't be fetched | phone menu offline | the menu chunk is fetched when the page is idle; this only shows offline before that |
| "About this site" in the menu: the footer's links, mono label heading, links wrap with 44 px rows; the footer itself hidden below 768 px except on reading pages (step 136) | phone menu | a pinned footer cost a phone ~100 px under every app page (`design-qa.md` #9) |

## Start here, Interview, Sandbox, Learn, notebooks (step 132b)

None of these screens has a design; they follow design 05's lists (eyebrow, display title, section titles, cards).

| Value with no token | Used | Why |
|---|---|---|
| path picker: cards `minmax(220px, 1fr)` (2 columns below 768 px), the chosen one `is-selected` | Start here | a choice among 3–6 goals reads better as cards than tabs with long names |
| path steps: 48 px rows, a 26 px status ring (done = success fill, next = primary, locked = dashed) | Start here | the map's waypoint trail, as a list |
| progress bar 160 × 8 px in `--dq-success` | Start here | the map's island progress |
| reading cards `minmax(300px, 1fr)` | Start here | two or three per row on a desktop |
| interview eyebrow `--dq-info`, clock `--dq-text-title-m` mono, urgent under 60 s in `--dq-danger` | Interview | design 05's timer; the exam simulator's sand accent is kept for exams |
| sandbox bar: eyebrow + preset + summary + Reset (secondary sm); eyebrow hidden below 768 px | Sandbox | keeps the terminal as tall as possible |
| Learn worked example and notebook code cells on `--dq-terminal-*` | Learn, notebooks | commands and code read like the terminal in both themes |
| Learn mistakes as `--dq-surface-2` blocks, ✗ `--dq-danger`, ✓ `--dq-success` | Learn | |
| notebook figures on white | notebooks | matplotlib draws on a white page |
| Python start-up: the terminal boot log with Pyodide's own status line; failure = the error state card | notebooks | design 10's loading and error states |

## Lesson index and achievement pages (step 133a)

| Value with no token | Used | Why |
|---|---|---|
| achievement icon disc 112 px, rings 4 px primary + 2 px border-strong | achievement page | echoes the share card's medal without the card's fixed palette |
| lesson lists in columns `minmax(300px, 1fr)`, stage boxes on `--dq-surface` | lesson index | a long list that stays scannable; one column on a phone |
| path jump links as 40 px pills | lesson index | |

## Prerendered pages (step 133b)

| Value with no token | Used | Why |
|---|---|---|
| `<noscript>` note: `--dq-surface-2` band, body-s text, bottom border | every page without JavaScript | says why the terminal and progress need it; the page text stays readable |
| prerendered pages paint in the system theme first | prerendered pages, stored theme ≠ system | the stored theme is applied by the app's script; reading it earlier would need storage outside `src/storage/` |

## Share images (step 133c)

| Value with no token | Used | Why |
|---|---|---|
| `--mu` #dcd0bb (footer text), grain `#ffffff06` dots every 5 px | share images | the OG template's own values; the rest comes from the dark tokens |
| headline below 76 px (in 4 px steps, at least 52 px) when it would take a third line | 4 of 41 images (home 60, SRE path 56, exam simulator 52, …) | the template's 648 px text column holds about 11 capitals per line at 76 px |
| host on its own footer line | share images | a long address wrapped mid-line after the last "·" |
| dark only | share images | the template's default; no page sets the light theme for visitors |
