import { build } from 'esbuild'
import { readFile, mkdir, writeFile } from 'node:fs/promises'

const { outputFiles } = await build({
  entryPoints: ['src/browser/app.ts'],
  bundle: true,
  write: false,
  platform: 'browser',
  target: 'es2022',
})
const [template, css] = await Promise.all(
  ['page.html', 'style.css'].map((file) => readFile('src/browser/' + file, 'utf8')),
)
const html = template
  .replace('/*STYLE*/', () => css)
  .replace('/*SCRIPT*/', () => outputFiles[0].text)
await mkdir('dist', { recursive: true })
await writeFile('dist/game-ui-qa.html', html)
