# CLI and measurement reference

The examples assume a built checkout. Prefix commands with `bun run qa` or `bun dist/cli/index.js`. Paths with spaces must be quoted in the shell. The CLI handles static PNG, JPEG and WebP up to 16 million pixels per image. Use sRGB PNG for reproducible comparisons. Keep both inputs in the same decoder pipeline when strict equality matters.

## Single runs

- `scan TARGET ACTUAL DIR [--strict | OPTIONS.json] [--rules PLAN.json] [--roi x,y,w,h] [--ignore x,y,w,h ...] [--ignore-selectors s1,s2] [--ignore-pad px] [--check-selectors s1,s2] [--component-limit pct] [--shift 0..2] [--align-search 0..64] [--dom DOM.json] [--overwrite]` writes `report.json`, `feedback.md`, `heatmap.png`, `triptych.png`, and `circles-overlay.png` (when circle or concentric rules are configured). Without `--overwrite`, the output directory must not already exist. `--check-selectors` scores each matched DOM element independently (`mean`, Sobel `edgeIou`, and `chroma`) so wrong small icons or mismatched button borders cannot hide inside a low full-frame average.
- `check PLAN.json ACTUAL [TARGET] [--dom DOM.json] [--overlay OUT.png]` prints a JSON array. Pixel and reference detail rules need a target. Selector rules need a DOM snapshot unless their render boxes are explicit. Passing `--dom` resolves rules with `selector` / `pseudo` (`::before` or `::after`) directly from captured DOM rects. Passing `--overlay` writes an annotated PNG showing search boxes and fitted ellipses.
- `capture LOCAL_URL WIDTH HEIGHT OUT.png [READY_SELECTOR] [--storage JSON_OR_FILE] [--click SEL ...] [--wait-ms MS] [--timeout-ms MS] [--dpr 1..3] [--dom-out FILE.json] [--selectors S1,S2] [--min-target PX] [--audit] [--overwrite]` (or batch mode `capture LOCAL_URL --viewports 390x852,375x667 --out-dir DIR [--ready SEL] ...`) uses a fresh Chromium context with reduced motion, blocked service workers and disabled screenshot animations. `READY_SELECTOR` is waited for after `--click` steps, and visible `<img>` elements are decoded before screenshotting. It automatically falls back to a local Chrome/Chromium/Edge installation or cached Playwright browser when `CHROMIUM_PATH` is unset. `--dom-out` / `--audit` exports bounding boxes (including `::before`/`::after`), skips `[inert]` / hidden ancestors, records `pageerror` / `console.error`, and checks touch targets (`>= 44px`), text overflow, viewport clipping and broken images.
- `suite MANIFEST.json OUT_DIR [--only id1,id2] [--overwrite]` runs an array of screens (`url`, `viewport`/`viewports`, `clicks`, `ready`, `storage`, `reference`, `roi`, `ignore`, `ignoreSelectors`, `shift`, `alignSearch`, `limits`, `rules`) in one shared Chromium browser and writes `summary.json` and `summary.md`.
- `loop JOB.json` executes a trusted job. See [the agent guide](../AGENTS.md).
- `--version` / `-v` prints the CLI version.

Capture tracks in-flight image, font and stylesheet requests, including CSS backgrounds requested after navigation. After the ready selector and requested delay it waits up to the capture timeout for visual requests to drain and two animation frames to paint, then applies the timeout to font and image readiness. Timeouts abort before saving a PNG. Completed HTTP failures still require DOM audit. Application timers and future requests need an explicit readiness signal.

## Scan options

```json
{
  "tile": 32,
  "exactSize": true,
  "roi": [0, 1080, 640, 271],
  "ignore": [[180, 1095, 380, 60]],
  "shift": 1,
  "alignSearch": 32,
  "limits": { "mean": 2, "peak": 12, "aspect": 0.5 }
}
```

All limits are percentages. Equality with a limit passes. `roi` restricts scoring to a reference sub-rectangle, while `ignore` excludes up to 64 dynamic boxes (such as live timers, text or canvas playfields) from `mean`, `peak`, `changed` and tile denominators; masked regions are hatched on `heatmap.png`. With `--dom` and `--ignore-selectors`, dynamic DOM elements are automatically projected into reference coordinates with `--ignore-pad` padding (default `2` px). `shift` (`0..2` px, default `0`) searches a local neighborhood for the minimum pixel difference to tolerate 1–2 px anti-aliasing or compression ringing without hiding real layout shifts. `alignSearch` (`0..64` px, default `0`) runs a coarse-to-fine translation offset search when `mean` fails and reports an `alignmentHint` (`dx`, `dy`, `actualDx`, `actualDy`, `alignedMean`, `improvement`) whenever shifting the render significantly reduces error. The default tile side is the larger of 12 px and the shorter active edge divided by 12, rounded up. At most 200,000 tiles are allowed. Edge tiles use their actual area. The default exactSize is false. Strict mode sets exactSize and all limits to zero error. To add component checks, put an entire plan object in the optional `rules` field.

The render is sampled at reference pixel centers by nearest neighbor, with independent x and y scales. Each RGB channel is composited on black and white, taking the larger absolute difference for that channel. Fully transparent hidden colors are ignored. Mean is the average visible channel difference divided by 255. Peak is the largest tile mean. Aspect error is the larger width-to-height ratio divided by the smaller one, minus one. The report contains up to 12 highest-error boxes and the total number of threshold violations. This metric is sensitive to small shifts, anti-aliasing and compression. It does not align features automatically or measure usability.

## Layout contributions

A scan with a layout reports `contributions`, sorted by descending `framePoints`. Coordinates use the reference plane. Each sampled pixel center belongs to the smallest covering design box, with the later declaration winning equal areas. Uncovered samples share one entry with null `id` and `selector`. Empty entries are omitted. These labels describe positions. They cannot identify the source layer.

`pixels` counts active samples and `mean` is the local percentage error. `framePoints` equals the local mean times the fraction of active pixels in the region. Entries sum to the scan mean before rounding. `sharePct` is the fraction of total error expressed as a percentage, or zero for a perfect match. The partition follows the scan's sampling and exclusions. It leaves scores, thresholds and exit codes unchanged.

### Local motion hints

With a layout, `--align-search N` also examines up to six high-contribution regions containing at least 100 samples and 0.5% local error. It searches at most 16 reference pixels per axis, keeps the box inside the frame and requires an improvement of at least 0.5 percentage points on the full region. Masked and shift-tolerant comparisons skip local hints. `contributions[].alignmentHint.actualDx` and `actualDy` suggest how to move rendered content in screenshot pixels. Positive values mean right and down. Convert to CSS pixels using the capture scale. Overlapping regions use the same disjoint ownership as attribution. Repeating patterns and changing text can produce ambiguous matches. Hints never modify the scan score.

### Content bounds

An optional layout property `noOverflow` accepts `x`, `y` or `both`. It checks scroll extent against client size with one CSS pixel of rounding tolerance per requested axis, including visible overflow. Missing evidence fails the expectation. Captures include `overflowPx` in horizontal, vertical order. Scrollers, positioned decorative children and pseudo-elements may intentionally extend their parent. Use the innermost fixed label where possible. This is a DOM size check. It cannot detect every painted shadow, transform or left-side overhang.

## Suite triage

`triage current/summary.json --goal-mean 5 [--baseline previous/summary.json] [--json]` is an offline command. It reads summary files only. Generate each run in a fresh directory. Keep the same selection for both runs. Review output is sorted by blocked comparisons, regressions, DOM failures, frames over goal and remaining failures. Each JSON row includes new and cleared failure labels and the top four active layout regions when available.

- Only complete reference scans count toward the goal. A crop, mask or nonzero shift makes a scan partial. Audits without a reference are unscored. Goal counts describe the current run even for added or changed cases. Deltas are percentage points and require a matching pair.
- A contract digest covers browser version, capture settings including storage, resolved route, viewport, layout, rules and reference bytes. Local preview ports may differ. Keep the same OS, installed fonts, dynamic state and time conditions. The digest cannot verify these. Object key order can cause a conservative mismatch. Store trusted summaries with the approved fixtures.
- Any increase in reported frame mean, newly failed named check or lost pass flags a regression. Inspect tiny fluctuations by repeating the capture. Do not silently ignore them. A stable set of failure names cannot prove a failed check has the same severity. Inspect per-screen evidence.
- Exit 0 requires complete, passing, in-goal frames and no regressions. Exit 1 requests review. Exit 2 indicates incompatible or missing rows, capture faults or invalid input. Older reports require recapture. Never compare only the intersection of two screen sets.

With `--baseline`, optionally supply up to eight `--repeat` summaries of the same unchanged baseline. All repeats must contain matching capture contracts for every case. Archive the build ID separately because the tool cannot verify which code ran. The interval is the observed minimum and maximum. It has no statistical coverage guarantee. Only mean increases inside the interval are exempt from the regression flag. The original delta remains visible. Crossing the goal from a passing baseline, losing a pass or introducing a new failure always flags a regression. A repeated run never overrides the current goal or strict verdict.

## Detail checks

- `scan --seams 70,3` corresponds to `"seams": {"minLength": 70, "contrast": 3}` in scan options, loop options or a suite screen with a reference. Both images must have equal dimensions. At each horizontal or vertical boundary subtract the reference's adjacent-pixel difference from the render's using the same alpha-aware metric. A consecutive run meeting the contrast threshold (greater than zero, at most 255) and minimum length (integer at least 2) fails independently of mean and peak. Both neighbors must be inside the ROI and unmasked. The check uses original coordinates even with shift tolerance. The report counts all runs and lists up to twelve longest two-pixel-wide boundary strips. A one-pixel line can produce two boundaries.
- `capture --selectors '#icon,#close' --min-visible 0.95 --audit` requires the first match of each selector to exist, be visible and retain at least the given fraction of its bounding rectangle (greater than zero, at most 1). The browser computes `intersectionRatio` for selected visible elements. A zero intersection sets `visible` to false. Hidden, missing and under-threshold elements fail with `clipped`. This does not test overlapping siblings, actual painted alpha or click handling. With `--dom-out` alone the audit is recorded without changing the exit code. A suite screen's `minVisible` applies to all collected selectors including layout, rule, component and ignore selectors. Only use it when all those elements should be present.

- `capture --audit-bands --audit` or suite screen `auditBands: true` examines a full-bleed screenshot without a reference. It flags matching horizontal or vertical margins between 2% and 25% of the image dimension (at least six image pixels). The outer area must stay nearly flat across the margin and at least 40% of sampled lines must show an abrupt edge. This heuristic intentionally skips asymmetric and textured margins. Use it only when paired margins are unexpected.

Contour metrics include `referenceBounds` and `actualBounds` as local [x, y, width, height] on the reference sampling grid, or null when no edges are present. Center drift is observed minus expected in that grid. Bounds describe all detected edges, including texture and extraneous objects. They are diagnostic and do not adjust acceptance.

## Region plan

See [examples/rules.json](../examples/rules.json) for the distorted calibration scene. A plan has `size: [width, height]` and one to 256 checks. Each check includes name, kind, box and limit. Boxes are `[x, y, width, height]` in reference pixels with a top-left origin. Without an explicit `actual` box, the tool maps the box proportionally into the render.

| Kind       | Meaning                                                                                                                                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| circle     | Fit an axis-aligned ellipse within a search window using signed luminance and color-vector gradients (`polarity`: `auto`, `same`, `any`). Measure ellipse distortion and `[N, E, S, W]` quadrant coverage. |
| concentric | Fit both `box` (outer) and `inner` circles and measure center offset as a percentage of outer diameter (plus `offsetPx`).                                                                                  |
| scale      | Compare the supplied box ratios. Explicitly remap the same component on each image for a component-level measurement.                                                                                      |
| pixels     | Resample the actual box onto the reference box and measure mean visible error.                                                                                                                             |

A circle box must be at least 24 px on each axis. Place it close to the selected edge. The search varies the center within 10% of the starting radii and each radius within 16%. It samples 120 directions. Less than 65% supporting edge coverage yields review, which blocks a pass. Coverage measures supporting samples, not the probability of correctness. Multiple rings, occlusion, rotations and artistic perspective may require a different box or a different check.

### Reserved space

Add `"avoidOverlapWith": ["action"]` on a layout element to forbid intersection with the layout element whose **id** is `action`. Declare both selectors in the layout and capture both. List a pair once. Even a small intersection within the geometry tolerance fails. Shared edges are allowed. A hidden element follows its own required/optional setting. The check uses viewport bounding rectangles in CSS pixels. Use it for controls that need separate touch areas. It does not test painted silhouettes, stacking order, shadows or pseudo-elements.

### Computed typography

Captures record `elements[selector].typography` for each selected element after the document fonts are ready. To require computed values, add e.g. `"typography": {"fontFamily": "Inter, sans-serif", "fontWeight": "700", "fontSize": "18px"}` to a layout element. Choose a selector for the actual text node's parent. Copy values from a trusted capture at the same viewport. Each provided string must match exactly, independently of geometry tolerance. Other supported fields are `lineHeight`, `letterSpacing` and `webkitTextStrokeWidth`. An old snapshot without requested evidence fails. The family stack describes CSS and cannot identify which fallback drew a particular glyph. Combine this with stroke measurements to test actual rendering.

### Reference detail rules

Use [a plan](../examples/details.json) with `scan --rules PLAN.json`, `check PLAN.json ACTUAL TARGET`, a suite screen's `rules` (object or relative filename) or a loop's `options.rules` (object). Supply only one plan. Each crop needs at least 2 × 2 reference samples. Render crops are sampled on the reference grid. An explicit render box isolates appearance from movement, so keep a separate layout check. Frame masks, shift and ROI do not alter these checks.

- `contour` marks differences from the left or upper neighbor. The default `edgeSource` is `visible` with alpha-aware color difference. Choose `alpha` for transparent sprite outlines. The default `threshold` is 24 on a 0–255 scale. Count unmatched edges in each direction within a square of radius `tolerancePx` (integer 0–8, default 2). The score is the larger of the missing reference and extra render percentages. Dense texture can conceal shifts. Fewer than eight reference edges requires review.
- `font-weight` estimates stroke width in pixels as twice ink area divided by exposed four-neighbor perimeter. Score the absolute change relative to reference width, which can exceed 100%. Luma uses Rec. 709 coefficients on gray. The default cutoff is halfway between the 2nd and 98th reference percentiles, with minority polarity. Override with `ink` (`light` or `dark`) and `threshold` when needed. Keep words and size fixed, with a small margin and a uniform background. The measurement cannot recover CSS weight, identify fonts or verify text. Too little contrast for automatic separation, fewer than eight ink samples or over 85% ink coverage requires review.
- `highlight` sums excess luma over `threshold` (default 200, maximum 254) on black in an 8 × 8 grid. Error is 100 times one minus the sum of cellwise minimum energies divided by the larger total. Centers are energy-weighted crop-local reference pixels. The result measures brightness distribution and can include unrelated bright objects. Fewer than four bright reference pixels requires review.

Explicit thresholds are integers from 1 through 255 unless limited above. A review blocks a pass. Inspect `report.json` for `checks[].metrics`. Scan reports include `details.png` in reference coordinates. Cyan marks missing signal, red extra and gray shared. Contours honor the tolerance. Ink and highlights show pixel differences before aggregation, so a visible change can have zero aggregate error. The last rule paints overlapping pixels. The loop token `{details}` points to this map only when detail checks are present.

## Trusted job fields

All paths except command arguments resolve from the directory of the job. Command arguments run relative to cwd. Commands are arrays of strings, with no shell expansion. The runner uses the local environment and inherits credentials.

| Field           | Behavior                                                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| target, capture | Required reference path and command. Capture must include `{actual}` and write a fresh file.                                                   |
| cwd, out        | Default to the job directory and its runs subdirectory. Each run uses a unique folder.                                                         |
| options         | Scan options object, including optional rules.                                                                                                 |
| layout          | Optional path to an immutable layout JSON. Capture must write `{dom}`.                                                                         |
| requireAudit    | Optional boolean. When true, capture must write a consistent audit to `{dom}`. Audit findings are sent to the fixer.                           |
| fix, scope      | Optional editor command and required edit scope when enabled. Reads task.md on stdin.                                                          |
| verify          | Optional functional command after visual success. A nonzero exit blocks acceptance.                                                            |
| protect         | Additional immutable file paths. SHA-256 also checks the job, target and copied reference after each command.                                  |
| maxFixes        | Default 4, from 0 to 30. The initial capture is separate.                                                                                      |
| timeoutMs       | Per-command timeout in milliseconds. Default 300000. The runner kills the direct child on timeout. Adapters must manage their own descendants. |

Substitutions include `{root}` (job directory), `{round}` (round directory), `{actual}`, `{target}` (copied reference), `{report}`, `{feedback}` and `{heatmap}`. The capture runs before the report exists. Use a separate trusted renderer. File checks do not sandbox a process.

## Stop conditions

A successful run returns 0. Status awaiting-agent, unchanged, stalled or limit returns 1. Unchanged means a repeated failed screenshot digest, together with the DOM digest when layout or audit checks are required. Stalled means two successive attempts did not improve the best maximum normalized error. A zero limit uses a small denominator for scoring only. A size mismatch under exactSize contributes a score of 2. A low-confidence shape contributes 100. A nonzero command exit, timeout, missing capture, invalid configuration or protected-file change returns 2. Inspect the logs in the reported directory. Early configuration errors may precede directory creation. No automatic rollback is performed.

## Suite frame capture

Each screen may supply a [frame object](../README.md#reproducible-game-frames). Set epochMs to a UTC timestamp in integer milliseconds (at least 60000), seed to an unsigned 32-bit integer and advanceMs to an integer from 0 to 30000. Optional stepMs uses the same range and defaults to zero. Optional boot is a selector that must attach before timed clicks. The simulated time advances by stepMs per click plus advanceMs. The host enforces real-time resource deadlines. Check items[].frame in summary.json before comparing runs. Worker clocks and remote content require independent fixtures.
