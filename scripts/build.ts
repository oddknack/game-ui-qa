import { mkdir, writeFile } from 'node:fs/promises'

const cli = await Bun.build({
  entrypoints: ['src/cli/index.ts'],
  target: 'bun',
  packages: 'external',
})
await mkdir('dist/cli', { recursive: true })
await writeFile('dist/cli/index.js', await cli.outputs[0].text(), { mode: 0o755 })
