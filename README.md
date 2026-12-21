# Game UI QA

[简体中文](README.zh-CN.md) · [Download the offline viewer](https://github.com/oddknack/game-ui-qa/releases/latest/download/game-ui-qa.html) · [Agent guide](AGENTS.md) · [CLI and job reference](docs/reference.md)

[v0.7.0](docs/releases/v0.7.0.md) · For live screens, use [reproducible frames](#reproducible-game-frames) with the CLI. [Game UI Compiler v0.3.0](https://github.com/oddknack/game-ui-compiler/releases/tag/v0.3.0) can drive the suite, mount generated layers through a project adapter and rerun failed checks.

[![CI and release](https://github.com/oddknack/game-ui-qa/actions/workflows/ci.yml/badge.svg)](https://github.com/oddknack/game-ui-qa/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/oddknack/game-ui-qa)](https://github.com/oddknack/game-ui-qa/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Compare a reference image with a real render, locate the largest differences, and give a coding agent a measurable repair task. Works with game HUDs, websites, native screenshots, and other static renders.

A circular button can sit inside a distorted background. Checking only the button's CSS width and height misses that bug. The included calibration scene measures both edges independently.

![The offline viewer measures a 232 by 324 outer ring and a circular 164 by 164 button.](docs/preview.png)

This checkout uses Bun. For a tagged archive follow the setup instructions shipped with that version.

## Try it without installing anything

1. Download [game-ui-qa.html](https://github.com/oddknack/game-ui-qa/releases/latest/download/game-ui-qa.html) and open it in a modern desktop browser. The standalone file processes images locally.
2. Choose **Compare two images**. Check which file is the reference. Swap them if needed.
3. Inspect the heatmap and overlay. Export **Report** for automation or **Handoff** for a reviewer.
4. Optionally, draw a box around a full circular edge, name it, and save the rules. For an aspect check, use **Remap** to mark the corresponding component in the render.

With only one screenshot, circle checks can still find distortion. A second image is needed to measure visual differences against a target. The viewer never executes commands or calls a model.

## Use the CLI

Use Bun 1.5.0+. The CLI decodes still PNG, JPEG and WebP files with Sharp. Only web capture and browser tests require Chromium.

```sh
git clone https://github.com/oddknack/game-ui-qa.git
cd game-ui-qa
bun install --frozen-lockfile
bun run build
bun run demo
```

The demo creates a temporary project under `runs/`. A deterministic fixture adapter corrects a stretched ring and the next capture passes. No AI account is needed. Try a real comparison with a new output directory.

```sh
bun run qa scan reference.png render.png report-001
bun run qa check rules.json render.png
```

| Command   | Result                                                                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `scan`    | Whole-frame or masked (`--roi`/`--ignore`/`--ignore-selectors`/`--shift`/`--align-search`) error, heatmap, triptych, JSON & Markdown                         |
| `check`   | Saved circle, concentric, region pixel or aspect checks with optional DOM selector binding and overlay PNG                                                   |
| `capture` | Isolated Chromium screenshot(s) (`--storage`, `--click`, `--timeout-ms`, `--dpr`, `--viewports`, `--audit` + broken-image detection)                         |
| `suite`   | Single-browser multi-screen QA runner driven by a JSON manifest, outputting `summary.json`, `summary.md`, interactive `gallery.html`, triptychs and overlays |
| `loop`    | Fresh render, independent scoring, round-to-round delta, optional repair command and final verification                                                      |

Exit codes are **0** for success, **1** for a mismatch or unresolved review, and **2** for an operational error. Add `--strict` to `scan` to require equal dimensions and zero visible pixel differences. See [measurement details](docs/reference.md) for defaults and limitations.

After clicks, capture waits for visual requests including CSS backgrounds, then checks fonts and visible image readiness. A stalled asset times out before a screenshot is written. Choose a ready selector that uniquely identifies the final screen. Use `--wait-ms` for delayed state changes.

## Catch thin seams and clipped controls

```sh
bun run qa capture http://127.0.0.1:5173/ 390 844 screen.png '#dialog' \
  --selectors '#icon,#close' --min-visible 0.95 --audit
bun run qa scan reference.png screen.png details --roi 40,60,300,100 --seams 70,3
```

Replace the example selectors and crop with your own. The capture requires at least 95% of each selected box to survive viewport and ancestor clipping. This geometric check cannot detect an opaque layer covering a button. The scan looks for a new straight edge at least 70 pixels long with at least 3/255 more contrast than the same edge in the reference. Use equal-size images and a stable region such as a sky or panel. A shifted border can also trigger it. Review the coordinates in `feedback.md`.

For screens designed to fill the viewport, add `--audit-bands` to the capture command. It flags matching blank margins with abrupt edges even without a reference. Leave it off for intentionally framed layouts.

For automatic retries, set `requireAudit: true` and optionally provide a `layout` file in the job. Use `--dom-out {dom}` in the capture command and omit `--audit` so the loop can turn mismatches into repair instructions. See the [agent guide](AGENTS.md).

## Check icons, lettering and highlights

Copy [the example plan](examples/details.json). Set its size to the exact reference dimensions and draw boxes around an icon, a single text run and a reflective edge. The offline viewer also lets you draw these regions.

```sh
bun run qa scan reference.png actual.png report-detail --rules examples/details.json
```

To protect a button from a tutorial overlay, use [reserved space](docs/reference.md#reserved-space) in the layout. For web views, lock the expected computed CSS with `"typography": {"fontWeight": "700"}` on a layout element. See [typography](docs/reference.md#computed-typography).

Open `details.png` to locate missing signal in cyan and extra signal in red. Inspect `report.json` for edge mismatch, estimated stroke widths and the center and energy of highlights. Compare the same text, size and state. Low reference signal requires review. Each rule can block a pass even when the mean error is small. See [measurement details](docs/reference.md#reference-detail-rules).

Contour feedback includes detected edge bounds and center drift within the crop. Use an isolated icon crop to distinguish a size mismatch from a placement error.

Open the suite gallery to filter for screens without a full score. Expand a card to inspect failed checks, error contributions and available movement hints.

## Find the most costly differences

Supply a layout. In `report.json`, `contributions` ranks regions by percentage points of the frame mean. A small icon with a high local error can contribute less than a shifted panel. Start with `feedback.md` and inspect the overlay. Uncovered pixels appear under a null ID. The [reference](docs/reference.md) explains overlapping boxes.

Use `--align-search 12` with a layout to estimate independent corrections for individual controls. Inspect each proposed move in a fresh capture. For a fixed title or button, add `"noOverflow":"both"` to its layout entry to catch content exceeding the box even when the browser lets it paint outside.

## Compare two suite runs

```sh
game-ui-qa suite screens.json runs/before
# Repair the game, keeping the approved fixtures unchanged.
game-ui-qa suite screens.json runs/after
game-ui-qa triage runs/after/summary.json --baseline runs/before/summary.json --goal-mean 5
```

Add `--json` for an agent queue. Omit `--baseline` to prioritize a single run. Use summaries captured by this version. Keep reports even when a suite returns 1. A goal never relaxes strict checks. The [comparison rules](docs/reference.md#suite-triage) explain how to handle missing screens, changed inputs, partial scans and captures without references.

For scenes with timing noise, add `--repeat runs/before2/summary.json` alongside `--baseline`. Capture repeats from the same unchanged build. The observed range helps agents prioritize real changes. Absolute goals and newly failed checks still apply.

## Connect an agent

```sh
bun --bun playwright install chromium
bun run qa capture http://127.0.0.1:5173/ 390 844 actual.png '[data-qa-ready]'
bun run qa loop examples/job.json
```

For this example, put the target at `examples/reference.png`. Start your own preview and make the selector visible only when the requested screen is ready. Adapt the viewport and selector to your app. For other engines use any trusted render command that writes a fresh PNG.

The example writes a repair brief and stops on failure. To enable automatic editing, configure a trusted `fix` command and an explicit scope. The process receives the brief on stdin. Each attempt produces a new render, comparison and evidence directory. Repeated output, stalled progress and the attempt limit stop the loop. **Job files execute local programs.** Review them and use an isolated checkout. A model adapter may transmit images and incur charges.

Read the [agent guide](AGENTS.md) for a complete adapter example, failure handling and acceptance criteria. The tool cannot infer missing layers, fonts, intent, or correct interactive behavior from a bitmap. Freeze animation, locale, fixtures and viewport before comparing. Verify controls separately.

## Develop

```sh
bun --bun playwright install chromium
bun run verify
bun run demo
```

Application code, build scripts, packaging and tests use strict TypeScript. Run `bun run package:release` from a clean Git checkout after building to create the ZIP, HTML and SHA256SUMS locally. Packaging uses Git, zip and unzip.

The TypeScript core is shared by the viewer and CLI. A single-file HTML build is written to `dist/game-ui-qa.html`. See [Contributing](CONTRIBUTING.md), [Security](SECURITY.md) and [MIT license](LICENSE).

### Freeze game captures

Set `exactSize: true` on a suite or screen to reject different pixel dimensions even at the same aspect ratio. A screen can pin `referenceSha256` to the lowercase SHA-256 of the original PNG. A mismatch is a capture error. Keep the manifest outside the implementation workspace. The compiler's `game-suite.json` includes both settings per viewport.

`changedPct` is the percentage of compared pixels with any visible difference. It counts a one-channel rounding error and a missing sprite pixel equally. Use it alongside `mean` (magnitude), `peak` (worst tile) and the DOM audit. For strict reproduction, omit masks, crops and shifts.

Set `limits.changedPct` from 0 to 100 to enforce an independent changed-pixel budget in scans, suites or loops. For example, `{"exactSize":true,"limits":{"mean":1,"changedPct":1}}` requires both measures at or below 1%. Layout checks include painted decorative layers with `aria-hidden`. Interaction audits still skip inert elements.

On horizontal document overflow, inspect the right-edge candidates in the DOM issue. Inert layers can expand the document even when a screenshot matches. These are diagnostic hints, not proof of causality.

### Reproducible game frames

Add a `frame` object to a suite screen for timers, replay and other live state.

```json
{
  "id": "round",
  "url": "http://127.0.0.1:4173/play",
  "viewport": [390, 845],
  "frame": {
    "epochMs": 1780000000000,
    "seed": 42,
    "stepMs": 48,
    "advanceMs": 736,
    "boot": "#start"
  },
  "clicks": ["#start"],
  "ready": "#board",
  "reference": "approved/round.png",
  "exactSize": true,
  "limits": { "changedPct": 1, "mean": 1 }
}
```

The UTC page clock starts paused. Optional boot must attach without waiting for a timer. The runner advances stepMs (default 0) before each click, clears hover, settles assets in real time, then advances advanceMs. Both intervals accept 0–30000 ms. CSS and Web Animations are paused at advanceMs. The final selector must be visible at that point. Summary items record frame settings. DOM snapshots include computed paint properties for diagnosis.

Use the same unsigned 32-bit Math.random seed, save, timezone, viewport, browser and fonts on both sides. Network responses, workers, video and GPU timing can still vary. Repeat the capture before trusting a new baseline. A passing frame says nothing about untested timestamps or input latency.

## Source layout

Group capture, pixel comparison, geometry checks, reports and automation by feature. Keep the offline viewer and CLI entry points stable.
