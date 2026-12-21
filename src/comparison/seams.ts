import { pixelDifference } from './difference.js'
import type { Box, Raster, SeamFinding, SeamOptions, SeamReport } from '../shared/types.js'

// Compare adjacent pixels in each image at the same coordinates. A step that
// already exists in the reference is not evidence of a new compositing seam.
export function detectSeams(
  reference: Raster,
  actual: Raster,
  [x, y, width, height]: Box,
  ignored: Uint8Array | null,
  options: SeamOptions,
): SeamReport {
  if (reference.width !== actual.width || reference.height !== actual.height)
    throw Error('Seam detection requires equal image dimensions')
  if (
    !Number.isSafeInteger(options?.minLength) ||
    options.minLength < 2 ||
    !Number.isFinite(options.contrast) ||
    options.contrast <= 0 ||
    options.contrast > 255 ||
    Object.keys(options).some((k) => k !== 'minLength' && k !== 'contrast')
  )
    throw Error('Invalid seams: expected integer minLength >= 2 and contrast in (0, 255]')
  const { minLength, contrast } = options
  const findings: SeamFinding[] = []
  let count = 0
  const stride = reference.width
  for (const axis of ['horizontal', 'vertical'] as const) {
    const horizontal = axis === 'horizontal'
    const [across, along, step, delta] = horizontal
      ? [height, width, stride, 1]
      : [width, height, 1, stride]
    if (minLength > along) continue
    for (let line = 1; line < across; line++) {
      let length = 0,
        total = 0
      let i = y * stride + x + line * step
      for (let offset = 0; offset <= along; offset++, i += delta) {
        if (offset < along && !ignored?.[i] && !ignored?.[i - step]) {
          const a = 4 * i,
            b = 4 * (i - step)
          const excess =
            pixelDifference(actual.data, a, actual.data, b) -
            pixelDifference(reference.data, a, reference.data, b)
          if (excess >= contrast) {
            length++
            total += excess
            continue
          }
        }
        if (length >= minLength) {
          count++
          // Keep only the longest runs, even on adversarial striped images.
          if (findings.length < 12 || length > findings[11].length) {
            const start = offset - length
            const box: Box = horizontal
              ? [x + start, y + line - 1, length, 2]
              : [x + line - 1, y + start, 2, length]
            findings.push({ axis, box, length, meanExcess: +(total / length).toPrecision(5) })
            findings.sort((a, b) => b.length - a.length)
            if (findings.length > 12) findings.pop()
          }
        }
        length = total = 0
      }
    }
  }
  return { minLength, contrast, count, findings }
}
