import type { Plan } from '../shared/types.js'
// Synthetic calibration data with concentric features and an independent control.
export function fixture(stretched = true) {
  const width = 720,
    height = 420
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const dx = x - 476,
        dy = y - 210
      const seat = Math.hypot(dx / 116, dy / (stretched ? 162 : 116))
      const key = Math.hypot(dx, dy)
      let rgb = x % 30 === 0 || y % 30 === 0 ? [30, 49, 61] : [21, 35, 45]
      if (seat < 1) rgb = [237, 175, 84]
      if (seat < 0.93) rgb = [13, 24, 30]
      if (key < 82) rgb = [40, 194, 173]
      if (key < 68) rgb = [19, 54, 58]
      if (Math.abs(dy) < 29 && Math.abs(dx) < 22) rgb = [242, 246, 231]
      for (const offset of [0, 1, 2]) {
        const d = Math.hypot(x - 90 - 90 * offset, y - 210)
        if (d < 32) rgb = [112, 143, 172]
        if (d < 28) rgb = [29, 48, 66]
      }
      data.set(rgb, (y * width + x) * 4)
      data[(y * width + x) * 4 + 3] = 255
    }
  return { width, height, data }
}
export function samplePlan(): Plan {
  return {
    size: [720, 420],
    checks: [
      { name: 'Outer ring', kind: 'circle', box: [360, 48, 232, 324], limit: 5 },
      { name: 'Inner button', kind: 'circle', box: [394, 128, 164, 164], limit: 5 },
    ],
  }
}
