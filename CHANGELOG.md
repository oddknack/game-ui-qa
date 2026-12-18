# Changelog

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
