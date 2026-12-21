# Changelog

## [0.9.0](https://github.com/oddknack/game-ui-qa/releases/tag/v0.9.0) · 2026-12-21

- Suite runs no longer generate an interactive gallery or include `galleryFile` in the summary. Use `summary.json`, `summary.md` and per-screen evidence for automated triage.

## [0.8.0](https://github.com/oddknack/game-ui-qa/releases/tag/v0.8.0) · 2026-12-21

- Game UI QA now ships as an agent CLI. The standalone image viewer has been removed. Automated Chromium capture, JSON results, repair feedback and suite reports remain available.

## [0.7.0](https://github.com/oddknack/game-ui-qa/releases/tag/v0.7.0) · 2026-12-21

- Move builds, tests and packaging to Bun 1.5.0+.
- Group capture, pixel comparison, geometry checks, reports and automation by feature. Keep the offline viewer and CLI entry points stable.

## [0.6.0](https://github.com/oddknack/game-ui-qa/releases/tag/v0.6.0) · 2026-12-19

- Capture live suites with UTC clocks, seeded randomness, timed input and frame receipts. Account for scaled padding and subpixel separators during DOM audits.
- Identify likely right-edge elements in viewport overflow reports, including inert layers.
- Pin suite references by SHA-256, enforce exact dimensions and report changed-pixel percentages separately from color error.
- Surface failure labels, movement hints and unscored screens in the mobile suite gallery. Support nested scan output paths.
- Compare frame deltas with measured repeat-baseline ranges while preserving new failures and goal crossings.
- Report contour bounds and center drift in reference crop coordinates.
- Wait for pending scene assets after clicks and stop before saving screenshots when resources stall.
- Suggest separate control offsets within disjoint regions and enforce optional per-axis overflow contracts.
- Add offline suite triage with capture contracts, separate frame goals, missing-screen detection, named regressions and JSON repair queues.
- Rank disjoint layout regions by contribution to the frame mean in reports and agent feedback.
- Check reserved space between specified layout elements with `avoidOverlapWith`.
- Record computed typography for selected DOM elements and enforce optional layout expectations independently of box drift.
- Compare visible or alpha contours, apparent stroke width and highlight distribution in reference regions. Pass a plan via `scan --rules`, the viewer, a suite or a repair loop. Include diagnostics in reports and expose `{details}` to fixers.
- Recognize compact nested rating rows during duplicate icon checks. Validate selector evidence and run reference-free rules alongside layout checks.
- Flag unexpected paired margins in full-bleed screens with `--audit-bands` without requiring a reference.
- Detect new straight edges on aligned images with `scan --seams`, per-screen suite settings and loop options.
- Measure actual viewport and ancestor clipping with `capture --min-visible`. Avoid diagnosing full mixed grids or explicitly placed rows as orphaned rows.
- Allow repair loops to require a DOM audit and protected layout file alongside the raster check. Include failed selectors and edge locations in the repair brief.

## [0.5.0](https://github.com/oddknack/game-ui-qa/releases/tag/v0.5.0) · 2026-12-18

- Add **`init-layout`** (`init-layout <ref> <dom.json> <out.layout.json> [--overlay out.png]`) and **`--layout <screen.layout.json>`** (in `scan` and `suite`) to generate and enforce design-space element coordinate contracts with visual pass/fail box overlays (`layout-overlay.png`).
- Add **baked-text-leak detection** (`--audit-backdrop` / `auditBackdrop` in `suite`, enabled automatically for reference-compared suite screens): hides live DOM text ink temporarily and scans text bounding boxes for residual high-contrast strokes and horizontal crossings, catching un-erased reference text baked into layered backgrounds or ribbons.
- Add **interactive press & keyframe motion shift detection** (`--check-press`, `--press-selectors`, `--max-press-shift`, enabled automatically in `suite`): temporarily emulates `reducedMotion: 'no-preference'`, tests `.is-pressed` and pauses referenced `@keyframes` animations mid-cycle (including buttons that start disabled, recursing through `@import` and CSS nesting rules) to catch `transform`-clobbering button teleports.
- Add **safe-box `text-bleed` detection**: inspects real `Range.getClientRects()` bounds of visible text inside framed pills, badges, tabs, and buttons against their padded/framed inner content box, catching unclipped text colliding with decorative borders.
- Add **`duplicate-icon` detection** for control buttons rendering multiple icons on the same side of text (e.g. `::before` `background-image` + visible `<img>`/`<svg>`), **`unexpected-wrap` detection** for orphan-wrapped CSS Grid action bars and `--single-row-selectors`, and **`broken-asset` network detection** for HTTP `>= 400` CSS/font/image assets.
- Render detailed `auditSummary` issue lists directly inside generated `gallery.html` suite cards.

## [0.4.0](https://github.com/oddknack/game-ui-qa/releases/tag/v0.4.0) · 2026-12-18

- Fix `analyzeComponents` crashing with `Invalid typed array length` when a DOM component lies outside the captured viewport; clamp intersection bounds safely and report structured `out-of-bounds` component failures in `report.json` and `feedback.md`.
- Fix `capture --audit` false-positive `clipped` issues for interactive elements scrolled below the fold inside `overflow-y: auto|scroll` (and `overflow-x: auto|scroll`) containers while keeping true off-viewport clipping checks active.
- Auto-generate a self-contained offline visual comparison gallery (`gallery.html`) on every `suite` run with status filters (`All` / `Failed` / `Passed`), component/audit metric chips, and clickable triptych/render previews.

## [0.3.0](https://github.com/oddknack/game-ui-qa/releases/tag/v0.3.0) · 2026-12-18

- Add `suite <manifest.json> <out-dir> [--only id1,id2] [--overwrite]` to run multi-screen capture, DOM audit, masked comparison, alignment hints, and geometry checks in one shared Chromium browser with unified `summary.json` and `summary.md` scorecards.
- Add `--align-search 0..64` coarse-to-fine translation offset detection to `scan` (reported as `alignmentHint` in `report.json` and `feedback.md`).
- Add `--ignore-selectors s1,s2` and `--ignore-pad px` to `scan` so dynamic DOM regions can be masked directly from `--dom` snapshots.
- Add `--check-selectors s1,s2` and `--component-limit pct` to `scan` (and `componentSelectors` / `componentLimit` in `suite`) for per-component pixel error, Sobel edge-shape IoU, and chroma checking so wrong small icons or mismatched button borders are never diluted by whole-screen averages.
- Harden `capture`: add `--timeout-ms`, wait for visible `<img>` decoding, ignore `[inert]` / `opacity: 0` ancestors during `--audit`, flag broken visible images (`naturalWidth === 0`), record `pageerror` / `console.error` diagnostics, and emit actionable click-vs-ready hints on timeout.
- Add `--version` / `-v` CLI support.

## [0.2.0](https://github.com/oddknack/game-ui-qa/releases/tag/v0.2.0) · 2026-12-18

- Add `--roi`, repeatable `--ignore` dynamic-region masks, `--shift` 1–2 px tolerance, and `--overwrite` to `scan`.
- Upgrade circle edge fitting with color-vector gradients, edge polarity options, `[N, E, S, W]` quadrant coverage, and new `concentric` alignment checks.
- Add automatic local Chromium/Chrome/Edge fallback, `--storage`, `--click`, `--wait-ms`, `--dpr`, multi-viewport `--viewports` batching, `--dom-out` (including `::before`/`::after` boxes), and `--audit` mobile UI checks to `capture`.
- Support `--dom` CSS selector binding and `--overlay` annotated circle output in `check`, plus automatic `triptych.png`, `circles-overlay.png`, and round-to-round delta summaries in `scan` and `loop`.

## [0.1.1](https://github.com/oddknack/game-ui-qa/releases/tag/v0.1.1) · 2026-12-18

- Type-check the build, packaging, demo and test code alongside the application.
- Publish the verified Node 24 artifact after both CI jobs pass and verify its SHA-256 checksums before release.
- Include merged pull requests, contributor credits and a full changelog in release notes.
- Update TypeScript to 7.0.2 and refresh Node.js type definitions.

## [0.1.0](https://github.com/oddknack/game-ui-qa/releases/tag/v0.1.0) · 2026-12-18

Initial public release. Adds an offline HTML inspector, shared TypeScript image metrics, CLI reporting, local Chromium capture and a bounded repair loop with optional model and verification commands.
