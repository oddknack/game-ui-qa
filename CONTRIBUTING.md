# Contributing

Use strict TypeScript for application code, tests and scripts. Use Node 22.13+ and the pnpm version pinned in package.json. Start with a small synthetic reproduction. Keep source and comments in English and interface changes reflected in both [English](README.md) and [Chinese](README.zh-CN.md) documentation.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm format
pnpm verify
pnpm demo
```

- src/core contains deterministic pixel operations and shared types. No DOM or Node imports.
- src/browser implements the offline viewer. Edit the template and source, then rebuild.
- src/cli handles decoding, capture, reports and trusted job execution.
- test covers numeric behavior, exit codes, stop conditions, screenshots and offline rendering.
- scripts contains the builder, checks, deterministic demo and release packager.

TypeScript compiles src, scripts and test into the ignored .build directory. Run pnpm build before standalone tests, demos or packaging. The public CLI remains at dist/cli/index.js. To test the release archive on a clean checkout with git, zip and unzip installed, run pnpm package:release after building. The ZIP contains tracked files at HEAD and the two public build outputs.

Use an explicit test for each bug. Check CLI and browser behavior for shared changes. Avoid user screenshots and machine-specific paths. To refresh the synthetic preview locally run `UPDATE_PREVIEW=1 pnpm test:browser` after building. Review the image before committing. Never include provider logs.

## Maintainer release procedure

1. Update package.json and CHANGELOG.md. Optionally add docs/releases/vX.Y.Z.md for setup or migration notes. Review the diff, lockfile and local verification.
2. Open a pull request against main. Keep it up to date, resolve review threads and pass both required CI jobs. Merge through GitHub and wait for the main checks.
3. With release authorization, create an annotated stable tag matching package.json at that exact commit. Push only that tag.
4. Both Node jobs verify the package. The release job downloads the Node 24 artifact, verifies SHA256SUMS, and publishes the HTML, ZIP and checksum file without rebuilding. GitHub generates the merged PR list, contributor credits and full changelog. Optional notes appear above the generated section. Verify the downloaded files. Never repoint a published tag.
