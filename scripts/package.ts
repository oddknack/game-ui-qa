import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const { version }: { version: string } = JSON.parse(await readFile('package.json', 'utf8'))
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Expected a stable package version')
const tag = 'v' + version
if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== tag)
  throw Error('Tag must match ' + tag)
const name = 'game-ui-qa-' + tag
const zip = name + '.zip'
const viewer = 'game-ui-qa.html'
const temp = await mkdtemp(join(tmpdir(), 'game-ui-qa-'))
const digest = async (file: string) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex')
try {
  // Keep all tracked sources while adding only the public entry points from dist.
  const archive = join(temp, zip)
  execFileSync('git', [
    'archive',
    'HEAD',
    '--format=zip',
    '--prefix=' + name + '/',
    '--output=' + archive,
  ])
  const entries = [viewer, 'cli/index.js']
  await mkdir(join(temp, name, 'dist', 'cli'), { recursive: true })
  for (const file of entries) await copyFile(join('dist', file), join(temp, name, 'dist', file))
  execFileSync('zip', ['-q', archive, ...entries.map((f) => name + '/dist/' + f)], { cwd: temp })
  execFileSync('unzip', ['-tq', archive])
  const files = [viewer, zip]
  await copyFile(join('dist', viewer), join(temp, viewer))
  await mkdir('artifacts', { recursive: true })
  const sums: string[] = []
  for (const file of files) {
    const source = join(temp, file),
      dest = join('artifacts', file)
    const expected = await digest(source)
    await copyFile(source, dest)
    if ((await digest(dest)) !== expected) throw Error('Checksum mismatch: ' + file)
    sums.push(expected + '  ' + file)
  }
  await writeFile('artifacts/SHA256SUMS', sums.join('\n') + '\n')
  console.log('Verified', ...files)
} finally {
  await rm(temp, { recursive: true, force: true })
}
