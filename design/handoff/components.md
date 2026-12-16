# Opsipelago · Expedition — component spec v1.0

All values reference `tokens.css`. "Dark" is default; light swaps colour tokens only.
Every interactive element: min 44×44px hit area, visible focus = `outline: 3px solid var(--dq-focus); outline-offset: 3px`.
Motion values collapse to 200ms opacity fades under `prefers-reduced-motion`.

---

## 1. Button

| Variant | Background | Text | Border | Extra |
|---|---|---|---|---|
| primary | `--dq-primary` | `--dq-on-primary` | none | `box-shadow: var(--dq-shadow-press)` |
| secondary | `--dq-surface` | `--dq-text` | 2px `--dq-border-strong` | — |
| ghost | transparent | `--dq-text` | 2px `--dq-border-strong` | — |
| text | transparent | `--dq-text-2` | none | underline |
| context (boss / exam / badge) | island or `--dq-warning` colour | `--dq-on-*` | none | press shadow uses darker shade |

Text inputs, selects and text areas: border `--dq-border-input` (3:1 on every surface, WCAG 1.4.11). Cards and buttons keep `--dq-border-strong`: their surface or label identifies them.

Sizes: **lg** h56 · px24–28 · radius xl · 700 17–18px · **md** h48 · px18–20 · radius lg · 600/700 15–16px · **sm** h40–44 · px12–14 · radius md · 600 13–14px.

States
- hover: background lightens 6% (mix with `#fff` 6%) — secondary/ghost: border → `--dq-primary`
- active (pressed): `transform: translateY(4px); box-shadow: var(--dq-shadow-press-active)` · 100ms
- focus-visible: focus ring (above), never removed
- disabled: opacity .45, no shadow, `cursor: not-allowed`, `aria-disabled="true"`
- loading: label kept, trailing 3-dot mono ellipsis; width locked; `aria-busy="true"`

## 2. Card

Surface `--dq-surface`, 2px `--dq-border-strong`, radius 2xl, padding 24–32.
States: default · hover (interactive only: border → `--dq-primary`) · selected (2px `--dq-primary` + halo) · disabled/locked (fog pattern, dashed `--dq-fog-border`).

## 3. Tabs (segmented)

Grid of equal buttons, gap 6, h44, radius md.
- selected: fill `--dq-primary` (console tab uses `--dq-info`), text on-colour, 700, `aria-selected="true"`
- unselected: `--dq-surface`, 2px `--dq-border`, 600
- has-update dot: 8px circle `--dq-info`, top-right 6px
Keyboard: arrow keys move, Home/End, `role="tablist"`.
Mobile mission: Lesson / Terminal / Console under 1024px.

## 4. Terminal

- Container: `--dq-terminal-bg`, radius xl (inside a 2px-bordered surface frame with 8px padding on landing).
- Header row: mono 600 12–13px, `--dq-terminal-header`, + **SIMULATED badge** (pill, 2px `--dq-terminal-badge`, text `--dq-terminal-badge-text`, 11–12px 600). Badge is mandatory on every terminal. These terminal tokens keep the dark values in both themes (the terminal stays dark; checkpoint C3, step 119).
- Body: mono `--dq-text-terminal` (15px desktop / 14px mobile, never smaller), lh 1.6, `white-space: pre-wrap`, padding 16–18.
- Line kinds: command (`$ ` + text, `--dq-terminal-prompt`), output (`--dq-terminal-text`), ok (`--dq-terminal-ok`, prefix ✓), error (`--dq-terminal-err`), system (`--dq-terminal-sys`).
- Coach note (below an error): surface card inside terminal, sans 14px, max-width 560px, "Close." lead in `--dq-warning`.
- Input row: prompt `~ $` in primary, input transparent, caret = 9×18px primary block.
- Mobile key bar: Tab ↑ Ctrl-C - | /, 44px min each, horizontal scroll.
- States: booting (type-on log, 80ms/line), ready, running (input disabled, spinner text "…"), success (input row replaced by success panel), error (line + coach note), crashed (see Error state).
- A11y: output region `role="log" aria-live="polite"`; input `aria-label="Simulated terminal input"`.

## 5. Console panel (simulated web consoles)

Own visual language — never mimics a vendor console. Background `#1a1611` (dark) / `--dq-surface-2` (light), left border 1px `--dq-terminal-divider`.
- Title: always "<Name> Console (simulated <thing>)", mono 600 12px `--dq-text-muted`.
- Sub-tabs: Cluster / Metrics / Cloud / GitOps (tabs component, sm).
- Resource card: radius 2xl, title-s wdth125, status chip right (`ready` success / `pending` warning).
- Pod tile: radius md, mono 600 12px. Running = filled success; Pending = 2px warning outline + warning text; Terminating = 2px danger outline; empty slot = 2px dashed border.
- Controls (e.g. replicas −/+) execute the equivalent command, echoed in the terminal.
- Events list: mono 12px, newest last, max 3 visible.
- Desktop ≥1280: fixed 400px column, toggle in top bar. 1024–1279: drawer. <1024: tab.

## 6. Map node (waypoint) & island

Waypoint: circle 24–32px (mobile 28px inside a 44px hit area).
- locked: 2px dashed `--dq-fog-border`, empty; tooltip "Opens after <lesson>"
- available: 2px solid `--dq-text`, fill bg
- in-progress: 3px `--dq-primary` + `--dq-halo`; flag marker (pole + pennant) sits on it
- done: fill island stroke colour, ✓ in `--dq-bg`, mono 700
- focus: focus ring
- hover: scale 1.08, 100ms
Island: organic radius (`--dq-island-shape-*`), 3px stroke, fill `*-fill`, contour rings `inset 0 0 0 12px <stroke>1a, inset 0 0 0 26px <stroke>12`.
Island states: fog (hatch + dashed border) · available · exploring (rings) · summit (solid stroke fill + flag).
Fog lift: 600ms opacity dissolve + hatch fade, ease-out; reduced = instant.
Popover: light surface on dark map (`--dq-bg` light), radius lg, `--dq-shadow-popover`, `role="dialog"`, Esc closes.
Keyboard: arrows move between waypoints in lesson order, Enter opens popover.

## 7. Toast

Radius lg–2xl, surface, 2px border; light theme uses `--dq-shadow-card-hard`. Icon tile 44px (radius md, island colour).
Placement: bottom-left desktop (24px inset), bottom sheet mobile. Enter: 16px rise + fade 200ms out; exit 150ms in.
Variants: info (progress saved), success (+XP), share prompt (tier 2), offline (sea).
Auto-dismiss 6s unless it contains an action; pause on hover/focus. `role="status"`.

## 8. Modal / sheet

Desktop: radius 3xl, padding 28, `--dq-shadow-dialog`, scrim `rgba(15,13,9,.7)`. Mobile: bottom sheet radius 3xl top only, grab handle 40×5.
Enter: scale .98→1 + fade 200ms out-cubic (sheet: translateY 100%→0 300ms). Esc / scrim click closes. Focus trapped; returns to trigger.
Moments (level-up, streak, badge) are modals with `role="alertdialog"`, any key/tap skips, auto-dismiss 4s, z `--dq-z-moment`.

## 9. Achievement card (generated image)

Formats: 1200×627 (landscape, emblem right), 1080×1080 (stacked), 1080×1920 (stacked, 250px top/bottom safe area).
Layout tokens per format (padding / emblem Ø / title / stat value):
- 1200×627 — 64 / 320 / 76 / 44
- 1080×1080 — 80 / 360 / 92 / 52
- 1080×1920 — 260·90 / 520 / 112 / 64
Required content: optional name (≤32 chars) · kicker (achievement type) · title · sub · 3 stats · "OPSIPELAGO · {SITE_HOST}" · date · fixed line **"Practice achievement on Opsipelago. Not an official certification."** (never removable, min 17px at 1200 wide).
Tiers: **2** light paper card, rust emblem · **3** island-colour card (fill = island dark fill, accent = island stroke) · **4** dark card, sand emblem with two contour rings.
Render via canvas/SVG → PNG at 1×. Fonts must be loaded before render (`document.fonts.ready`).

## 10. Share sheet

Preview (format switch: radio group), name field (local only, never uploaded), Download PNG (primary), post text + Copy, platform buttons as **text only** (LinkedIn, X, Copy link, More… → `navigator.share`). No third-party logos.

## 11. HUD (boss fight)

Bar in island fill colour: boss name (title-s wdth125), hearts (♥ glyphs, lost = 35% mix with bg; `aria-label="2 of 3 hearts left"`), objective/severity bar (h10 pill), optional timer (mono 700, `role="timer"`).
Heart loss: heart scales 1→1.25→0.9 and desaturates, 300ms; reduced = colour swap only. Hearts only drop on harmful actions.

## 12. Assets

- `logo-mark.svg` (dark), `logo-mark-light.svg`, `logo-mark-mono.svg` (currentColor, single path), `logo-lockup.svg` (outline text before shipping).
- Favicon: mark at 32/16 — at 16px drop the pennant to 2 px min stroke or use mono mark.
- OG image template 1200×630: `handoff/og-template.html` (dark + light). Visual token reference: `screens/11-handoff-overview.html`.
- Illustrations (bosses, badges): hand-inked, max 3 flat colours from the island palette, no characters resembling known brands. Placeholders mark their slots in the designs.
