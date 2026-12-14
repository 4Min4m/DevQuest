# Checkpoint C3: contrast (step 119)

`npm run contrast` checks 120 text/background pairs in both themes (`docs/prelaunch/contrast-report.md`).
**112 pass. 8 fail**, in three groups. No token was changed until the owner decided.

**Decided (2026-12-14): all three recommendations applied.** `tokens.css`/`tokens.json` gained `--dq-border-input`, `--dq-terminal-header`, `--dq-terminal-badge`, `--dq-terminal-badge-text`; dark `--dq-fog-border` is `#756652`; components.md follows. The report now checks 124 pairs and all pass; `contrast.test.ts` requires that.

Text, primary, status colours, SIMULATED on the page, every terminal line and every island pair pass.

## 1. Text input border (`--dq-border-strong`), both themes. Non-text, needs 3:1

| Theme | Now | On bg / surface / surface-2 | Proposed | On bg / surface / surface-2 |
|---|---|---|---|---|
| dark | `#4a4030` | 1.82 / 1.66 / — | `#756d61` | 3.63 / 3.32 / 3.01 |
| light | `#b9a98a` | 1.93 / 2.14 / — | `#8e826a` | 3.17 / 3.51 / 3.00 |

WCAG 1.4.11 asks 3:1 only where the border is what identifies the control. That covers a text input. It does
not cover a card, which has its own surface, or a button, which its label identifies.

**Recommended:** add one token, `--dq-border-input`, with the proposed values, and use it for inputs only.
`--dq-border-strong` keeps its value, so cards and buttons look as designed.
The alternative is to change `--dq-border-strong` itself, which makes every card border visibly lighter in
dark and darker in light.

## 2. Locked waypoint (`--dq-fog-border`), dark theme. Non-text, needs 3:1

`#6b5b45` gives 2.83:1 on bg. **Recommended:** `#756652`, which gives 3.33:1 on bg and 3.04:1 on surface.
A locked waypoint also has the fog hatch and a tooltip, so the dashed border is not its only cue. The nudge is
small and keeps "locked" readable.

## 3. Terminal header in the light theme. Text, needs 4.5:1; badge border needs 3:1

The terminal stays dark in both themes (`--dq-terminal-bg: #0f0d09`). components.md styles the header with
`--dq-text-2` and the SIMULATED badge with `--dq-simulated` / `--dq-simulated-text`. In the light theme those
are dark colours on a dark terminal:

| Pair (light) | Ratio |
|---|---|
| `--dq-text-2` `#4d4031` on terminal | 1.93 |
| `--dq-simulated-text` `#a8304f` on terminal | 2.96 |
| `--dq-simulated` `#a8304f` (border) on terminal | 2.96 |

**Recommended:** in both themes, the terminal frame uses the dark-theme values. That is no new colour: the
header uses `--dq-terminal-sys` (8.60:1), and the badge uses the dark `#f07f9a` / `#f7a6b9` (7.59 / 10.27:1).
This is done with three terminal tokens, which tokens.css would gain: `--dq-terminal-header`,
`--dq-terminal-badge` and `--dq-terminal-badge-text`. In dark they equal today's values, so the dark theme
does not change.

## What applying it means

The handoff `tokens.css` (and `tokens.json`) gets the new or changed values. The app copy follows, byte for byte
(`design.test.ts`). The report is regenerated, and the pinned exceptions in `scripts/lib/contrast.test.ts` are
removed so that every pair must pass.
