import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scan } from '../src/comparison/scan.js'
import type { Raster, ScreenLayout } from '../src/shared/types.js'
const layout: ScreenLayout = {
  id: 'sample',
  designSize: [8, 4],
  elements: [
    { id: 'button', selector: '#button', box: [2, 0, 2, 2] },
    { id: 'panel', selector: '#panel', box: [0, 0, 6, 4] },
    { id: 'below', selector: '#below', box: [2, 6, 6, 1] },
  ],
}
const raster = (values: number[]): Raster => ({
  width: 4,
  height: 2,
  data: Uint8Array.from(values.flatMap((n) => [n, n, n, 255])),
})
const black = raster(Array(8).fill(0))
const shot = raster([0, 255, 0, 255, 0, 0, 0, 255])
test('error contributions are additive across overlapping boxes and uncovered canvas', () => {
  const r = scan(black, shot, {}, undefined, layout)
  const { contributions, ...plain } = r
  assert.deepEqual(plain, scan(black, shot))
  assert.deepEqual(
    contributions!.map((x) => [x.id, x.pixels]),
    [
      [null, 2],
      ['button', 1],
      ['panel', 5],
    ],
  )
  assert.equal(contributions![0].framePoints, 25)
  assert.equal(contributions![1].mean, 100)
  assert.equal(
    contributions!.reduce((s, x) => s + x.framePoints, 0),
    r.mean,
  )
})
test('attribution follows masks, selection, shift and zero-error frames', () => {
  const r = scan(black, shot, { roi: [0, 0, 4, 1], ignore: [[1, 0, 1, 1]] }, undefined, layout)
  assert.deepEqual(
    r.contributions!.map((x) => x.pixels),
    [1, 2],
  )
  assert.equal(r.contributions![0].sharePct, 100)
  const aligned = scan(black, shot, { shift: 1 }, undefined, layout)
  assert.ok(aligned.contributions!.every((x) => x.mean === 0 && x.sharePct === 0))
})

test('optional alignment diagnoses independent corrections without altering the score', () => {
  const image = (dx: number): Raster => {
    const data = new Uint8Array(100 * 60 * 4)
    for (let y = 15; y < 45; y++)
      for (let x = 18; x < 32; x++) {
        data.fill(255, (100 * y + x + dx) * 4, (100 * y + x + dx + 1) * 4)
        data.fill(255, (100 * y + x + 50 - dx) * 4, (100 * y + x + 51 - dx) * 4)
      }
    return { width: 100, height: 60, data }
  }
  const buttons: ScreenLayout = {
    id: 'toolbar',
    designSize: [100, 60],
    elements: [
      { id: 'a', selector: '#a', box: [5, 10, 40, 40] },
      { id: 'b', selector: '#b', box: [55, 10, 40, 40] },
    ],
  }
  const a = image(0),
    b = image(3)
  const options = { alignSearch: 6 }
  const result = scan(a, b, options, undefined, buttons)
  assert.equal(result.mean, scan(a, b).mean)
  assert.deepEqual(
    result.contributions!.filter((x) => x.id).map((x) => x.alignmentHint?.actualDx),
    [-3, 3],
  )
  const partial = scan(a, b, { ...options, ignore: [[0, 0, 2, 2]] }, undefined, buttons)
  assert.ok(partial.contributions!.every((x) => !x.alignmentHint))
})
