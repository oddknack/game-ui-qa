import { readFile, mkdir, writeFile } from 'node:fs/promises'

const [viewer, cli, template, css] = await Promise.all([
  Bun.build({ entrypoints: ['src/browser/app.ts'], target: 'browser', format: 'iife' }),
  Bun.build({ entrypoints: ['src/cli/index.ts'], target: 'bun', packages: 'external' }),
  readFile('src/browser/page.html', 'utf8'),
  readFile('src/browser/style.css', 'utf8'),
])
const script = await viewer.outputs[0].text()
const html = template.replace('/*STYLE*/', () => css).replace('/*SCRIPT*/', () => script)
await mkdir('dist/cli', { recursive: true })
await writeFile('dist/cli/index.js', await cli.outputs[0].text(), { mode: 0o755 })
await writeFile('dist/game-ui-qa.html', html)
