import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { fixture, samplePlan } from '../src/examples/fixture.js'
import { saveImage } from '../src/shared/images.js'
import { loop, type Job } from '../src/automation/loop.js'

// This local test adapter never calls a model or edits a real project.
const [mode, file] = process.argv.slice(2)
if (mode === 'capture') {
  const state = await fs.readFile('layout.txt', 'utf8')
  await saveImage(file, fixture(state === 'stretched'))
} else if (mode === 'repair') {
  const report: Pick<import('../src/shared/types.js').Report, 'status'> = JSON.parse(
    await fs.readFile(file, 'utf8'),
  )
  if (report.status !== 'fail') throw Error('Unexpected repair')
  await fs.writeFile('layout.txt', 'round')
} else {
  await fs.mkdir('runs', { recursive: true })
  const dir = await fs.mkdtemp(path.resolve('runs/demo-'))
  const script = fileURLToPath(import.meta.url)
  await saveImage(path.join(dir, 'goal.png'), fixture(false))
  await saveImage(path.join(dir, 'distorted.png'), fixture(true))
  await fs.writeFile(path.join(dir, 'rules.json'), JSON.stringify(samplePlan(), null, 2))
  await fs.writeFile(path.join(dir, 'layout.txt'), 'stretched')
  const job: Job = {
    target: 'goal.png',
    scope: 'Change only layout.txt',
    maxFixes: 1,
    capture: [process.execPath, script, 'capture', '{actual}'],
    fix: [process.execPath, script, 'repair', '{report}'],
    options: { exactSize: true, limits: { mean: 0, peak: 0, aspect: 0 } },
  }
  const config = path.join(dir, 'job.json')
  await fs.writeFile(config, JSON.stringify(job, null, 2))
  const result = await loop(config)
  console.log(JSON.stringify(result, null, 2))
  if (result.status !== 'pass' || result.history.length !== 2) process.exitCode = 1
}
