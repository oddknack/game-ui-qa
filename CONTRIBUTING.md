# Contributing

Use Node 22.13+ and the pnpm version pinned in package.json. Start with a small synthetic reproduction. Keep source and comments in English and interface changes reflected in both [English](README.md) and [Chinese](README.zh-CN.md) documentation.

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

Use an explicit test for each bug. Check CLI and browser behavior for shared changes. Avoid user screenshots and machine-specific paths. To refresh the synthetic preview locally run `UPDATE_PREVIEW=1 pnpm test:browser` after building. Review the image before committing. Never include provider logs.

## Maintainer release procedure

1. Update package.json, CHANGELOG.md and docs/releases/vX.Y.Z.md. Review the diff, lockfile and local verification.
2. Push the reviewed commit to main. Wait for both CI jobs to pass.
3. With release authorization, create an annotated stable tag matching package.json at that exact commit. Push only that tag.
4. The workflow rechecks the package, builds a standalone HTML file and ZIP, and publishes a GitHub Release with SHA256SUMS. Verify the downloaded files. Never repoint a published tag.
