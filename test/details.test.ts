import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Raster, Rule, RuleKind } from '../src/shared/types.js'
import { analyze, resolvePlanSelectors } from '../src/measurement/regions.js'
import { inspect } from '../src/reports/report.js'
import { saveImage } from '../src/shared/images.js'
import { handoff } from '../src/browser/handoff.js'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { tmpdir } from 'node:os'
import fs from 'node:fs/promises'

const size = 64
function raster(paint: (x: number, y: number) => number, alpha = false): Raster {
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const c = paint(x, y)
      data.set(alpha ? [255, 255, 255, c] : [c, c, c, 255], 4 * (y * size + x))
    }
  return { width: size, height: size, data }
}
const blank = raster(() => 0)
const mark = (x: number, y: number) => (x >= 10 && x < 20 && y >= 8 && y < 55 ? 255 : 0)
const reference = raster(mark)
const rule = (kind: RuleKind, props: Partial<Rule> = {}): Rule => ({
  name: 'badge',
  kind,
  limit: 5,
  box: [0, 0, size, size],
  ...props,
})
function check(
  kind: RuleKind,
  actual: Raster,
  props: Partial<Rule> = {},
  ref: Raster | null = reference,
) {
  return analyze(ref, actual, { size: [size, size], checks: [rule(kind, props)] })[0]
}
test('contour detects missing and extra edges, with a bounded reference-space tolerance', () => {
  const nudge = raster((x, y) => mark(x - 2, y))
  assert.equal(check('contour', nudge).value, 0)
  const shifted = check('contour', nudge)
  assert.ok(shifted.metrics?.kind === 'contour')
  assert.deepEqual(shifted.metrics.referenceBounds, [10, 8, 11, 48])
  assert.deepEqual(shifted.metrics.actualBounds, [12, 8, 11, 48])
  assert.match(shifted.note!, /Center drift \(2, 0\)/)
  const absent = check('contour', blank)
  assert.ok(absent.metrics?.kind === 'contour')
  assert.equal(absent.metrics.actualBounds, null)
  assert.equal(check('contour', nudge, { tolerancePx: 1 }).status, 'fail')
  const extra = raster((x, y) => mark(x, y) || mark(x - 30, y))
  const m = check('contour', extra).metrics
  assert.ok(m?.kind === 'contour')
  assert.equal(m.missingPct, 0)
  assert.equal(m.extraPct, 50)
  assert.equal(check('contour', blank).value, 100)
  assert.equal(
    check('contour', nudge, { box: [5, 2, 27, 60], actual: [7, 2, 27, 60], tolerancePx: 0 }).value,
    0,
  )
})
test('alpha silhouette ignores interior colors and invisible RGB', () => {
  const target = raster(mark, true)
  const actual = raster(mark, true)
  for (let i = 0; i < actual.data.length; i += 4) actual.data[i] = i % 11 === 0 ? 255 : 0
  assert.equal(check('contour', actual, { edgeSource: 'alpha', limit: 0 }, target).status, 'pass')
  assert.equal(
    check(
      'contour',
      raster((x, y) => mark(x - 12, y), true),
      { edgeSource: 'alpha' },
      target,
    ).status,
    'fail',
  )
  const hidden = raster(() => 0, true)
  for (let i = 0; i < hidden.data.length; i += 8) hidden.data[i] = 0
  assert.equal(check('contour', hidden, {}, hidden).status, 'review')
})
test('ink distinguishes lighter and heavier strokes from position changes in both polarities', () => {
  for (const inverted of [false, true]) {
    const glyph = (w: number, left = 10) =>
      raster((x, y) => ((x >= left && x < left + w && y > 6 && y < 52) !== inverted ? 255 : 0))
    const ref = glyph(6)
    assert.equal(check('font-weight', glyph(6, 18), {}, ref).value, 0)
    const thin = check('font-weight', glyph(3), {}, ref)
    assert.equal(thin.status, 'fail')
    assert.match(thin.note!, /lighter/)
    assert.match(check('font-weight', glyph(9), {}, ref).note!, /heavier/)
    assert.equal(check('font-weight', blank, {}, ref).status, 'fail')
  }
})
test('highlights measure changes in energy and position independently of the whole image mean', () => {
  const moved = check(
    'highlight',
    raster((x, y) => mark(x - 32, y)),
  )
  assert.ok(moved.metrics?.kind === 'highlight')
  assert.equal(moved.value, 100)
  assert.equal(moved.metrics.referenceEnergy, moved.metrics.actualEnergy)
  assert.deepEqual(moved.metrics.actualCenter, [47, 31.5])
  assert.equal(
    check(
      'highlight',
      raster((x, y) => (mark(x, y) ? 215 : 0)),
    ).status,
    'fail',
  )
  const color = raster((x, y) => 205 + ((x + y) % 35))
  color.data[8] = 245
  assert.equal(check('highlight', color, { limit: 0 }, color).status, 'pass')
  assert.equal(check('highlight', blank).status, 'fail')
})
test('weak references require review, and malformed checks fail closed', () => {
  for (const kind of ['highlight', 'contour', 'font-weight'] as const) {
    assert.equal(check(kind, blank, {}, blank).status, 'review')
    assert.throws(() => check(kind, blank, {}, null), /reference/)
    assert.throws(() => check(kind, blank, { threshold: 0 }), /threshold/)
  }
  assert.throws(() => check('highlight', blank, { threshold: 255 }), /threshold/)
  assert.throws(() => check('contour', blank, { tolerancePx: 9 }), /tolerancePx/)
  assert.throws(() => check('font-weight', blank, { ink: 'gray' as 'light' }), /polarity/)
  assert.throws(() => check('contour', blank, { box: [0, 0, 1, 8] }), /2x2/)
})
test('CLI and browser handoff include per-region findings even when frame limits pass', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'detail-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const ref = path.join(dir, 'reference.png'),
    actual = path.join(dir, 'actual.png')
  await saveImage(ref, reference)
  await saveImage(actual, blank)
  const plan = {
    size: [64, 64] as [number, number],
    checks: [rule('font-weight'), rule('highlight'), rule('contour')],
  }
  const report = await inspect(ref, actual, dir, { rules: plan, limits: { mean: 100, peak: 100 } })
  assert.equal(report.status, 'fail')
  assert.match(
    await fs.readFile(path.join(dir, 'feedback.md'), 'utf8'),
    /No separable rendered lettering/,
  )
  assert.match(handoff(blank, reference, plan, report.checks!, report), /Highlight energy/)
  assert.throws(
    () =>
      resolvePlanSelectors({ ...plan, checks: [rule('contour', { selector: '#gear' })] }, [64, 64]),
    /DOM snapshot/,
  )
  await assert.rejects(
    inspect(ref, actual, dir, { rules: JSON.parse('null') }),
    /Invalid rules plan/,
  )
  const file = path.join(dir, 'plan.json')
  await fs.writeFile(file, JSON.stringify(plan))
  const result = spawnSync(
    process.execPath,
    ['dist/cli/index.js', 'scan', ref, actual, path.join(dir, 'out'), '--rules', file],
    { encoding: 'utf8' },
  )
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stdout, /Missing 100%/)
})

test('diagnostics retain reference coordinates without mutating source pixels', async () => {
  const { renderDetailMap } = await import('../src/measurement/details.js')
  const moved = raster((x, y) => mark(x - 25, y))
  const before = reference.data.slice()
  const findings = [check('contour', moved)]
  const map = renderDetailMap(reference, moved, findings)
  const rgb = (x: number) => [...map.data.slice((x + 64 * 20) * 4, (x + 64 * 20) * 4 + 3)]
  assert.deepEqual(rgb(10), [26, 219, 255])
  assert.deepEqual(rgb(35), [255, 76, 68])
  assert.deepEqual(reference.data, before)
})
