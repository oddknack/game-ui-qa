import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectBands } from '../src/capture/bands.js'

function frame(left: number, right: number, top = 0, bottom = 0) {
  const width = 375,
    height = 667
  const data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      data[i] =
        x < left || x >= width - right || y < top || y >= height - bottom ? Math.floor(y / 8) : 200
      data[i + 3] = 255
    }
  return { width, height, data }
}

test('full-bleed checks find paired margins in both orientations without a reference', () => {
  assert.deepEqual(detectBands(frame(33, 34)), [{ axis: 'vertical', thickness: 34 }])
  assert.deepEqual(detectBands(frame(0, 0, 60, 60)), [{ axis: 'horizontal', thickness: 60 }])
})
test('one-sided borders, thin frames and smooth backgrounds are not bands', () => {
  for (const img of [frame(0, 0), frame(3, 3), frame(33, 0), frame(20, 60), frame(375, 0)])
    assert.deepEqual(detectBands(img), [])
})
