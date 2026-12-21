import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { loop, type Job } from '../src/automation/loop.js'
import { saveImage } from '../src/shared/images.js'
import { fixture, samplePlan } from '../src/examples/fixture.js'

async function setup(t: TestContext) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'game-ui-qa-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  await saveImage(path.join(dir, 'target.png'), fixture(false))
  await saveImage(path.join(dir, 'render.png'), fixture())
  const file = path.join(dir, 'job.json')
  const job: Job = {
    target: 'target.png',
    scope: 'Edit the layout fixture only',
    capture: [
      process.execPath,
      '-e',
      "require('node:fs').copyFileSync('render.png',process.argv[1])",
      '{actual}',
    ],
  }
  const run = async (overrides: Partial<Job> = {}) => {
    await fs.writeFile(file, JSON.stringify({ ...job, ...overrides }))
    return loop(file)
  }
  return { dir, run }
}
const noop = [process.execPath, '-e', 'process.exit(0)']
test('default is report only, with localized feedback', async (t) => {
  const { run } = await setup(t)
  const result = await run()
  assert.equal(result.status, 'awaiting-agent')
  assert.match(await fs.readFile(path.join(result.dir, 'round-0/task.md'), 'utf8'), /Reference \[/)
})
test('bounded repair stops on identical output or exhausted budget', async (t) => {
  const { run } = await setup(t)
  assert.equal((await run({ fix: noop })).status, 'unchanged')
  assert.equal((await run({ fix: noop, maxFixes: 0 })).status, 'limit')
})
test('missing render, invalid job and tampered goal stop the loop', async (t) => {
  const { run } = await setup(t)
  await assert.rejects(run({ capture: [...noop, '{actual}'] }), /fresh screenshot/)
  await assert.rejects(run({ maxFixes: -1 }), /maxFixes/)
  await assert.rejects(
    run({ fix: [process.execPath, '-e', "require('node:fs').writeFileSync('target.png','bad')"] }),
    /Protected/,
  )
})
test('a failed functional check overrides a visual pass', async (t) => {
  const { run } = await setup(t)
  await assert.rejects(
    run({ target: 'render.png', verify: [process.execPath, '-e', 'process.exit(1)'] }),
    /verify failed/,
  )
})
test('CLI distinguishes pass, visual failure and operational error', async (t) => {
  const { dir } = await setup(t)
  const cli = (...args: string[]) =>
    spawnSync(process.execPath, [path.resolve('dist/cli/index.js'), ...args], {
      cwd: dir,
      encoding: 'utf8',
    })
  assert.equal(cli('scan', 'target.png', 'target.png', 'ok', '--strict').status, 0)
  assert.equal(cli('scan', 'target.png', 'render.png', 'changed').status, 1)
  assert.equal(cli('scan', 'target.png', 'render.png', 'changed').status, 2)
  assert.equal(cli('scan', 'target.png', 'render.png', 'changed', '--overwrite').status, 1)
  assert.equal(cli('scan', 'target.png', 'target.png', 'seams', '--seams', '8,3').status, 0)
  assert.equal(cli('scan', 'target.png', 'target.png', 'bad', '--seams', '8').status, 2)
  // Verify triptych.png is produced alongside heatmap.png
  const tripStat = await fs.stat(path.join(dir, 'changed/triptych.png'))
  assert.ok(tripStat.size > 0)
  // Mask out the distorted right side via --roi so the untouched left band passes
  assert.equal(cli('scan', 'target.png', 'render.png', 'masked', '--roi', '0,0,300,420').status, 0)
  await fs.writeFile(path.join(dir, 'rules.json'), JSON.stringify(samplePlan()))
  assert.equal(cli('check', 'rules.json', 'render.png', '--overlay', 'circles.png').status, 1)
  const ovStat = await fs.stat(path.join(dir, 'circles.png'))
  assert.ok(ovStat.size > 0)
})

test('a matching raster still needs a passing DOM audit and the protected layout', async (t) => {
  const { dir, run } = await setup(t)
  const layout = 'expected.json'
  await fs.writeFile(
    path.join(dir, layout),
    JSON.stringify({
      id: 'dialog',
      designSize: [100, 100],
      elements: [{ id: 'icon', selector: '#icon', box: [10, 10, 30, 30] }],
    }),
  )
  const snapshot = {
    viewport: [100, 100],
    dpr: 1,
    elements: { '#icon': { visible: true, box: [30, 10, 30, 30] } },
    audit: {
      status: 'fail',
      issues: [{ selector: '#icon', kind: 'clipped', detail: 'visible area 50%' }],
    },
  }
  const capture = [
    process.execPath,
    '-e',
    `const fs = require('node:fs');fs.copyFileSync('render.png',process.argv[1]);fs.copyFileSync('state.json',process.argv[2])`,
    '{actual}',
    '{dom}',
  ]
  const job = { target: 'render.png', requireAudit: true, capture, layout }
  await fs.writeFile(path.join(dir, 'state.json'), JSON.stringify(snapshot))
  const result = await run(job)
  assert.equal(result.status, 'awaiting-agent')
  const prompt = await fs.readFile(path.join(result.dir, 'round-0/task.md'), 'utf8')
  assert.match(prompt, /clipped at #icon/)
  assert.match(prompt, /Layout icon/)
  const fix = [
    process.execPath,
    '-e',
    `const s=require('./state.json');s.audit={status:'pass',issues:[]};s.elements['#icon'].box[0]=10;require('node:fs').writeFileSync('state.json',JSON.stringify(s))`,
  ]
  const repaired = await run({ ...job, fix })
  assert.equal(repaired.status, 'pass')
  assert.deepEqual(
    repaired.history.map((r) => r.status),
    ['fail', 'pass'],
  )
  await assert.rejects(run({ requireAudit: true }), /write to \{dom\}/)
  await fs.writeFile(path.join(dir, 'state.json'), '{}')
  await assert.rejects(run(job), /consistent DOM audit/)
})
