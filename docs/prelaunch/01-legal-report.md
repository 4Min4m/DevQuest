# Phase 1 report — legal and content audit

Brief §Phase 1. Each step adds its section; the decisions for the owner are collected at the end (checkpoint C2).

## Step 107 · Third-party inventory (2026-12-14)

**What I did**

- `scripts/licenses.mjs` (`npm run licenses`) writes [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md)
  from what is **actually shipped**, not from `package.json`:
  1. the browser bundle: a production Vite build in memory lists the `node_modules` files it contains
     (8 packages: react, react-dom, scheduler, zustand, @xterm/xterm, @xterm/addon-fit, marked, yaml);
  2. the self-hosted Python runtime in `public/pyodide`: each wheel's `METADATA` and licence files (18 Python
     packages), plus Pyodide's own parts (core, CPython 3.12.7, the Emscripten runtime 3.1.58, OpenBLAS 0.3.26);
  3. `scripts/third-party.json`: what a scanner cannot see (a runtime service, assets, copied text);
  4. all of `node_modules`, summarised by licence (116 build/test packages, never shipped).
- Full licence texts for everything shipped are at the end of the notices file. Where the shipped artifact carries
  no licence file (Pyodide core, CPython, Emscripten, OpenBLAS: the Pyodide release has none), the upstream text at
  the **exact tag** was fetched into `scripts/licenses/` (no retyping). The versions come from `pyodide-lock.json`.
- CI (`ci.yml`, test job) runs `node scripts/licenses.mjs --check`: it fails when the notices file is stale or
  anything shipped has a licence outside the allowed list (MIT, ISC, Apache-2.0, BSD-2/3, 0BSD, MPL-2.0, PSF-2.0,
  Unlicense, CC0, OFL-1.1, MIT-or-NCSA; Python: the matching trove classifiers, plus HPND for Pillow).
- Searched `src/` for fonts, images, sounds, icon sets and inline vector art: none from third parties (the inline SVGs
  are charts drawn from data); emoji are text drawn by the visitor's system font.

**Result: nothing copyleft, unlicensed or of unknown origin is shipped.**

| Group | Licences found |
|---|---|
| Web bundle (8) | MIT ×7, ISC ×1 |
| Python runtime (4 parts + 18 wheels) | BSD (most), MIT, PSF (CPython, matplotlib), MPL-2.0 (Pyodide, matplotlib-pyodide), HPND (Pillow), Apache-2.0/BSD (packaging) |
| Build/test tools (116, not shipped) | MIT 99, Apache-2.0 8, ISC 6, BSD-3-Clause, CC-BY-4.0 (caniuse-lite data), Unlicense |

The only GPL mention in any shipped licence file is MPL-2.0's own definition of "Secondary License". numpy and scipy
wheels bundle no GPL libraries (no libgfortran in the Pyodide build).

**Findings**

| # | Item | Finding | Proposal |
|---|---|---|---|
| F107-1 | GoatCounter `count.js` | EUPL-1.2 (copyleft). Loaded from GoatCounter's host, never bundled, so no obligation today | **Already decided (D5):** replace it with our own small sender in step 134; until then never self-host it |
| F107-2 | Simulated Bitnami nginx chart (`src/sim/helm/repo.ts`) | The `Chart.yaml` the simulator shows for `helm show chart` reproduces the real chart's fields (description, maintainers, keywords, icon URL) | **Keep, attributed** (Apache-2.0 allows it; the notice and the licence text are in `THIRD_PARTY_NOTICES.md`). Alternative: rewrite the description in our own words |
| F107-3 | Tool output, help screens, error texts | Reproduced on purpose (fidelity rule); short functional strings written by hand | No action; the similarity check (109) covers lesson prose |
| F107-4 | Vendor look in the web UIs | Colour palettes and layouts that resemble AWS, Grafana, Argo CD and others are **trade dress**, not copied code: no CSS, icons or markup were taken from those products | Handled in step 108 (trademark and trade-dress scan) |

**Could not do / later**

- Fonts are not in the app yet: step 118 adds Archivo and Red Hat Mono (OFL) to `scripts/third-party.json` and the
  OFL text to the notices.
- The notices file is not yet linked from the site: the License/Sources pages (step 112) will link it.

## Decisions for the owner (C2)

- F107-2: keep the Bitnami chart text with attribution (recommended), or rewrite it?
