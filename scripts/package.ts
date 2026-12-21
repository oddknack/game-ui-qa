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
const temp = await mkdtemp(join(tmpdir(), 'game-ui-qa-'))
const digest = async (file: string) =>
  createHash('sha256')
    .update(await readFile(file))
    .digest('hex')
try {
  // Keep all tracked sources while adding only the CLI from dist.
  const archive = join(temp, zip)
  execFileSync('git', [
    'archive',
    'HEAD',
    '--format=zip',
    '--prefix=' + name + '/',
    '--output=' + archive,
  ])
  const cli = name + '/dist/cli/index.js'
  await mkdir(join(temp, name, 'dist', 'cli'), { recursive: true })
  await copyFile('dist/cli/index.js', join(temp, cli))
  execFileSync('zip', ['-q', archive, cli], { cwd: temp })
  execFileSync('unzip', ['-tq', archive])
  const entries = execFileSync('unzip', ['-Z1', archive], { encoding: 'utf8' }).split('\n')
  if (!entries.includes(cli) || entries.some((file) => file.endsWith('.html')))
    throw Error('Expected CLI-only archive')
  await mkdir('artifacts', { recursive: true })
  const dest = join('artifacts', zip)
  const expected = await digest(archive)
  await copyFile(archive, dest)
  if ((await digest(dest)) !== expected) throw Error('Checksum mismatch: ' + zip)
  await writeFile('artifacts/SHA256SUMS', expected + '  ' + zip + '\n')
  console.log('Verified', zip)
} finally {
  await rm(temp, { recursive: true, force: true })
}
