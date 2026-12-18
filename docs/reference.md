# CLI and measurement reference

The examples assume a built checkout. Prefix commands with `pnpm qa` or `node dist/cli/index.js`. Paths with spaces must be quoted in the shell. The CLI handles static PNG, JPEG and WebP up to 16 million pixels per image. Use sRGB PNG for reproducible comparisons. Keep both inputs in the same decoder pipeline when strict equality matters.

## Single runs

- `scan TARGET ACTUAL NEW_DIR [--strict | OPTIONS.json]` creates a new directory containing report.json, feedback.md and heatmap.png. Its parent must exist. The output directory must not already exist.
- `check PLAN.json ACTUAL [TARGET]` prints a JSON array. A pixel rule needs a target. Without one the render must match the plan size.
- `capture LOCAL_URL WIDTH HEIGHT NEW.png [READY_SELECTOR]` uses a fresh Chromium context at DPR 1 with reduced motion, blocked service workers and disabled screenshot animations. It waits for load, an optional visible locator and fonts. URLs must be HTTP or HTTPS on localhost, 127.0.0.1 or [::1]. Only capture trusted previews. They can load external resources. For custom interactions or different rendering assumptions supply a capture adapter. Set CHROMIUM_PATH to use a compatible local executable.
- `loop JOB.json` executes a trusted job. See [the agent guide](../AGENTS.md).

## Scan options

```json
{
  "tile": 32,
  "exactSize": true,
  "limits": { "mean": 2, "peak": 12, "aspect": 0.5 }
}
```

All limits are percentages. Equality with a limit passes. The default tile side is the larger of 12 px and the shorter reference edge divided by 12, rounded up. At most 200,000 tiles are allowed. Edge tiles use their actual area. The default exactSize is false. Strict mode sets exactSize and all limits to zero error. To add component checks, put an entire plan object in the optional `rules` field.

The render is sampled at reference pixel centers by nearest neighbor, with independent x and y scales. Each RGB channel is composited on black and white, taking the larger absolute difference for that channel. Fully transparent hidden colors are ignored. Mean is the average visible channel difference divided by 255. Peak is the largest tile mean. Aspect error is the larger width-to-height ratio divided by the smaller one, minus one. The report contains up to 12 highest-error boxes and the total number of threshold violations. This metric is sensitive to small shifts, anti-aliasing and compression. It does not align features automatically or measure usability.

## Region plan

See [examples/rules.json](../examples/rules.json) for the distorted calibration scene. A plan has `size: [width, height]` and one to 256 checks. Each check includes name, kind, box and limit. Boxes are `[x, y, width, height]` in reference pixels with a top-left origin. Without an explicit `actual` box, the tool maps the box proportionally into the render.

| Kind   | Meaning                                                                                                                      |
| ------ | ---------------------------------------------------------------------------------------------------------------------------- |
| circle | Fit an axis-aligned ellipse within a search window. Measure the percentage by which the longer diameter exceeds the shorter. |
| scale  | Compare the supplied box ratios. Explicitly remap the same component on each image for a component-level measurement.        |
| pixels | Resample the actual box onto the reference box and measure mean visible error.                                               |

A circle box must be at least 24 px on each axis. Place it close to the selected edge. The search varies the center within 10% of the starting radii and each radius within 16%. It samples 120 directions. Less than 65% supporting edge coverage yields review, which blocks a pass. Coverage measures supporting samples, not the probability of correctness. Multiple rings, occlusion, rotations and artistic perspective may require a different box or a different check.

## Trusted job fields

All paths except command arguments resolve from the directory of the job. Command arguments run relative to cwd. Commands are arrays of strings, with no shell expansion. The runner uses the local environment and inherits credentials.

| Field           | Behavior                                                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| target, capture | Required reference path and command. Capture must include `{actual}` and write a fresh file.                                                   |
| cwd, out        | Default to the job directory and its runs subdirectory. Each run uses a unique folder.                                                         |
| options         | Scan options object, including optional rules.                                                                                                 |
| fix, scope      | Optional editor command and required edit scope when enabled. Reads task.md on stdin.                                                          |
| verify          | Optional functional command after visual success. A nonzero exit blocks acceptance.                                                            |
| protect         | Additional immutable file paths. SHA-256 also checks the job, target and copied reference after each command.                                  |
| maxFixes        | Default 4, from 0 to 30. The initial capture is separate.                                                                                      |
| timeoutMs       | Per-command timeout in milliseconds. Default 300000. The runner kills the direct child on timeout. Adapters must manage their own descendants. |

Substitutions include `{root}` (job directory), `{round}` (round directory), `{actual}`, `{target}` (copied reference), `{report}`, `{feedback}` and `{heatmap}`. The capture runs before the report exists. Use a separate trusted renderer. File checks do not sandbox a process.

## Stop conditions

A successful run returns 0. Status awaiting-agent, unchanged, stalled or limit returns 1. Unchanged means a repeated failed screenshot file digest. Stalled means two successive attempts did not improve the best maximum normalized error. A zero limit uses a small denominator for scoring only. A size mismatch under exactSize contributes a score of 2. A low-confidence shape contributes 100. A nonzero command exit, timeout, missing capture, invalid configuration or protected-file change returns 2. Inspect the logs in the reported directory. Early configuration errors may precede directory creation. No automatic rollback is performed.
