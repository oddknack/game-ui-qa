import { pixelDifference } from '../comparison/difference.js'
import type { Raster } from '../shared/types.js'

// For screens expected to fill the viewport. Look for quiet margins on both
// sides of an image that lead to a sudden transition at matching distances.
// Sampling across the margin tolerates a gradient running along its length.
export function detectBands({ width, height, data }: Raster) {
  const findings: { axis: 'horizontal' | 'vertical'; thickness: number }[] = []
  for (const axis of ['horizontal', 'vertical'] as const) {
    const [depth, span, step, stride] =
      axis === 'vertical' ? [width, height, 1, width] : [height, width, width, 1]
    const min = Math.max(6, Math.ceil(depth * 0.02))
    const max = Math.floor(depth * 0.25)
    const interval = Math.max(1, Math.ceil(span / 512))
    const samples = Math.ceil(span / interval)
    function boundary(origin: number, direction: number) {
      for (let d = 1; d <= max; d++) {
        let total = 0,
          changed = 0
        const offset = (origin + direction * d) * step
        for (let j = 0; j < span; j += interval) {
          const i = (offset + j * stride) * 4
          const diff = pixelDifference(data, i, data, i - 4 * direction * step)
          total += diff
          // A subpixel edge can be split across adjacent columns.
          if (
            diff >= 8 ||
            pixelDifference(data, i + 4 * direction * step, data, i - 4 * direction * step) >= 10
          )
            changed++
        }
        if (total / samples <= 1.5) continue
        // Stop at the first non-quiet column or row. This avoids treating
        // borders inside a textured scene as viewport padding.
        return d >= min && changed >= samples * 0.4 ? d : 0
      }
      return 0
    }
    const first = boundary(0, 1)
    if (!first) continue
    const last = boundary(depth - 1, -1)
    if (last && Math.abs(first - last) <= Math.max(2, depth * 0.005))
      findings.push({ axis, thickness: Math.round((first + last) / 2) })
  }
  return findings
}
