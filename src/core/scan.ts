import type { Raster, Options, Report, Box } from '../core/types.js'
import { pixelDifference } from './difference.js'
export const STRICT = { exactSize: true, limits: { mean: 0, peak: 0, aspect: 0 } } as const
export function scan(
  a: Raster,
  b: Raster,
  options: Options = {},
  paint?: Uint8ClampedArray,
): Report {
  if (options.exactSize !== undefined && typeof options.exactSize !== 'boolean')
    throw Error('exactSize must be boolean')
  for (const key of Object.keys(options))
    if (!['limits', 'exactSize', 'tile', 'rules'].includes(key))
      throw Error('Unknown scan option: ' + key)
  for (const key of Object.keys(options.limits ?? {}))
    if (!['mean', 'peak', 'aspect'].includes(key)) throw Error('Unknown limit: ' + key)
  const W = a.width,
    H = a.height
  const tile = options.tile ?? Math.max(12, Math.ceil(Math.min(W, H) / 12))
  const limits = { mean: 2, peak: 12, aspect: 0.5, ...options.limits }
  if (!Number.isInteger(tile) || tile < 1 || Math.ceil(W / tile) * Math.ceil(H / tile) > 200000)
    throw Error('Invalid tile size')
  for (const key of ['mean', 'peak', 'aspect'] as const)
    if (!Number.isFinite(limits[key]) || limits[key] < 0) throw Error('Invalid error limit')
  const cols = Math.ceil(W / tile),
    rows = Math.ceil(H / tile)
  const parts = Array.from({ length: cols * rows }, (_, i) => {
    const x = (i % cols) * tile,
      y = Math.floor(i / cols) * tile
    return { box: [x, y, Math.min(tile, W - x), Math.min(tile, H - y)] as Box, total: 0, error: 0 }
  })
  let sum = 0,
    changed = 0,
    peak = 0
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = 4 * (y * W + x),
        j =
          4 *
          (Math.floor(((y + 0.5) * b.height) / H) * b.width + Math.floor(((x + 0.5) * b.width) / W))
      const d = pixelDifference(a.data, i, b.data, j)
      if (d > 0) changed++
      sum += d
      parts[Math.floor(y / tile) * cols + Math.floor(x / tile)].total += d
      if (paint) {
        paint[i] = Math.min(255, 12 + d * 4)
        paint[i + 1] = Math.min(255, 20 + Math.max(0, d - 48) * 2)
        paint[i + 2] = Math.min(255, 29 + Math.max(0, d - 135) * 2)
        paint[i + 3] = 255
      }
    }
  const ratio = W / H / (b.width / b.height)
  const aspect = (Math.max(ratio, 1 / ratio) - 1) * 100
  const mean = sum / (W * H * 2.55)
  for (const r of parts) {
    r.error = r.total / (r.box[2] * r.box[3] * 2.55)
    peak = Math.max(peak, r.error)
  }
  const hot = parts.filter((r) => r.error > limits.peak)
  const round = (n: number) => +n.toPrecision(6)
  const regions = (hot.length ? hot : parts.filter((r) => r.error > 0))
    .sort((a, b) => b.error - a.error)
    .slice(0, 12)
    .map((r) => ({
      box: r.box,
      error: round(r.error),
      actual: r.box.map((n, i) => Math.round(n * (i % 2 ? b.height / H : b.width / W))) as Box,
    }))
  const dimensionsMatch = W === b.width && H === b.height
  const pass =
    (!options.exactSize || dimensionsMatch) &&
    mean <= limits.mean &&
    peak <= limits.peak &&
    aspect <= limits.aspect
  return {
    status: pass ? 'pass' : 'fail',
    exactSize: !!options.exactSize,
    dimensionsMatch,
    target: [W, H],
    actual: [b.width, b.height],
    mean: round(mean),
    peak: round(peak),
    aspect: round(aspect),
    changed,
    tile,
    hotCount: hot.length,
    limits,
    regions,
  }
}
