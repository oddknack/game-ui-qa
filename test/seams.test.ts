import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scan } from '../src/comparison/scan.js'
import { feedback } from '../src/reports/report.js'
import type { Raster } from '../src/shared/types.js'

const seams = { minLength: 40, contrast: 5 }
function step(axis: 'horizontal' | 'vertical', intensity: number, alpha = 255): Raster {
  const data = new Uint8Array(64 * 64 * 4)
  for (let i = 0; i < 64 * 64; i++) {
    const v = (axis === 'horizontal' ? i >= 32 * 64 : i % 64 >= 32) ? intensity : 0
    data.set([v, v, v, alpha], 4 * i)
  }
  return { width: 64, height: 64, data }
}

test('low-contrast seams fail independently of the mean and peak gates', () => {
  const a = step('horizontal', 0)
  const b = step('horizontal', 6)
  assert.equal(scan(a, b).status, 'pass')
  const report = scan(a, b, { seams })
  assert.equal(report.status, 'fail')
  assert.equal(report.seams?.count, 1)
  assert.deepEqual(report.seams?.findings[0], {
    axis: 'horizontal',
    box: [0, 31, 64, 2],
    length: 64,
    meanExcess: 6,
  })
  assert.match(feedback(report), /horizontal \[0,31,64,2\]/)
  assert.deepEqual(
    scan(a, step('vertical', 6), { seams, roi: [10, 8, 40, 40] }).seams?.findings[0].box,
    [31, 8, 2, 40],
  )
})

test('existing edges, masks on either neighbor, ROI boundaries and transparent RGB do not count', () => {
  const a = step('horizontal', 0)
  const b = step('horizontal', 6)
  assert.equal(scan(step('horizontal', 3), b, { seams }).seams?.count, 0)
  assert.equal(scan(b, b, { seams }).status, 'pass')
  for (const y of [31, 32])
    assert.equal(scan(a, b, { seams, ignore: [[31, y, 1, 1]] }).seams?.count, 0)
  assert.equal(scan(a, b, { seams, roi: [0, 32, 64, 32] }).seams?.count, 0)
  assert.equal(scan(step('horizontal', 0, 0), step('horizontal', 255, 0), { seams }).status, 'pass')
})

test('seams reject conflicting sizes and invalid thresholds, and cap evidence', () => {
  const a = step('horizontal', 0)
  const b = step('horizontal', 0)
  for (let y = 1; y < 64; y += 2) b.data.fill(255, y * 256, (y + 1) * 256)
  const report = scan(a, b, { seams })
  assert.equal(report.seams?.count, 63)
  assert.equal(report.seams?.findings.length, 12)
  for (const contrast of [0, NaN, 256])
    assert.throws(() => scan(a, b, { seams: { ...seams, contrast } }), /contrast/)
  assert.throws(() => scan(a, b, { seams: { ...seams, minLength: 1.5 } }), /minLength/)
  assert.throws(() => scan(a, { ...b, height: 63 }, { seams }), /equal image/)
})
