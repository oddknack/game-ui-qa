import { partition } from './contributions.js'
import type { ScreenLayout, AlignmentHint, Raster, Options, Report, Box } from '../core/types.js'
import { pixelDifference } from './difference.js'
import { detectSeams } from './seams.js'
export const STRICT = { exactSize: true, limits: { mean: 0, peak: 0, aspect: 0 } } as const

function findAlignmentHint(
  a: Raster,
  b: Raster,
  rx0: number,
  ry0: number,
  rw: number,
  rh: number,
  ignored: Uint8Array | null,
  maxShift: number,
  baselineMean: number,
): AlignmentHint | undefined {
  const W = a.width,
    H = a.height
  const sx = b.width / W,
    sy = b.height / H
  const stride = Math.max(1, Math.floor(Math.sqrt((rw * rh) / 3600)))
  const samples: number[] = []
  for (let y = ry0; y < ry0 + rh; y += stride) {
    for (let x = rx0; x < rx0 + rw; x += stride) {
      const idx = y * W + x
      if (ignored && ignored[idx] === 1) continue
      samples.push(x, y)
    }
  }
  if (samples.length < 20) return undefined
  const evalOffset = (dx: number, dy: number, useAll: boolean) => {
    let sum = 0,
      count = 0
    if (useAll) {
      for (let y = ry0; y < ry0 + rh; y++) {
        const by = Math.floor(((y + dy + 0.5) * b.height) / H)
        if (by < 0 || by >= b.height) continue
        for (let x = rx0; x < rx0 + rw; x++) {
          const idx = y * W + x
          if (ignored && ignored[idx] === 1) continue
          const bx = Math.floor(((x + dx + 0.5) * b.width) / W)
          if (bx < 0 || bx >= b.width) continue
          sum += pixelDifference(a.data, 4 * idx, b.data, 4 * (by * b.width + bx))
          count++
        }
      }
    } else {
      for (let s = 0; s < samples.length; s += 2) {
        const x = samples[s],
          y = samples[s + 1]
        const bx = Math.floor(((x + dx + 0.5) * b.width) / W)
        const by = Math.floor(((y + dy + 0.5) * b.height) / H)
        if (bx < 0 || bx >= b.width || by < 0 || by >= b.height) continue
        sum += pixelDifference(a.data, 4 * (y * W + x), b.data, 4 * (by * b.width + bx))
        count++
      }
    }
    if (count < (useAll ? 100 : 10)) return Infinity
    return sum / (count * 2.55)
  }
  let bestDx = 0,
    bestDy = 0,
    bestScore = evalOffset(0, 0, false)
  const coarseStep = maxShift >= 12 ? 4 : 2
  for (let dy = -maxShift; dy <= maxShift; dy += coarseStep) {
    for (let dx = -maxShift; dx <= maxShift; dx += coarseStep) {
      const s = evalOffset(dx, dy, false)
      if (s < bestScore) {
        bestScore = s
        bestDx = dx
        bestDy = dy
      }
    }
  }
  const cDx = bestDx,
    cDy = bestDy
  const fineRadius = Math.max(coarseStep, stride)
  const fineStep = Math.max(1, Math.floor(stride / 2))
  for (
    let dy = Math.max(-maxShift, cDy - fineRadius);
    dy <= Math.min(maxShift, cDy + fineRadius);
    dy++
  ) {
    for (
      let dx = Math.max(-maxShift, cDx - fineRadius);
      dx <= Math.min(maxShift, cDx + fineRadius);
      dx++
    ) {
      let sum = 0,
        count = 0
      for (let y = ry0; y < ry0 + rh; y += fineStep) {
        const by = Math.floor(((y + dy + 0.5) * b.height) / H)
        if (by < 0 || by >= b.height) continue
        for (let x = rx0; x < rx0 + rw; x += fineStep) {
          const idx = y * W + x
          if (ignored && ignored[idx] === 1) continue
          const bx = Math.floor(((x + dx + 0.5) * b.width) / W)
          if (bx < 0 || bx >= b.width) continue
          sum += pixelDifference(a.data, 4 * idx, b.data, 4 * (by * b.width + bx))
          count++
        }
      }
      const s = count >= 10 ? sum / (count * 2.55) : Infinity
      if (s < bestScore) {
        bestScore = s
        bestDx = dx
        bestDy = dy
      }
    }
  }
  if (bestDx === 0 && bestDy === 0) return undefined
  const exactAligned = evalOffset(bestDx, bestDy, true)
  const improvement = baselineMean - exactAligned
  if (!Number.isFinite(exactAligned) || improvement < 0.5) return undefined
  const round = (n: number) => +n.toPrecision(4)
  const shiftDx = -bestDx
  const shiftDy = -bestDy
  return {
    dx: shiftDx === 0 ? 0 : shiftDx,
    dy: shiftDy === 0 ? 0 : shiftDy,
    actualDx: Math.round(shiftDx * sx) || 0,
    actualDy: Math.round(shiftDy * sy) || 0,
    alignedMean: round(exactAligned),
    improvement: round(improvement),
  }
}
function validBox(w: number, h: number, b: Box, label: string) {
  if (
    !Array.isArray(b) ||
    b.length !== 4 ||
    !b.every(Number.isFinite) ||
    b[0] < 0 ||
    b[1] < 0 ||
    b[2] < 1 ||
    b[3] < 1 ||
    b[0] + b[2] > w + 0.01 ||
    b[1] + b[3] > h + 0.01
  )
    throw Error('Invalid ' + label + ' box: ' + JSON.stringify(b))
}
export function scan(
  a: Raster,
  b: Raster,
  options: Options = {},
  paint?: Uint8ClampedArray,
  layout?: ScreenLayout,
): Report {
  if (options.exactSize !== undefined && typeof options.exactSize !== 'boolean')
    throw Error('exactSize must be boolean')
  for (const key of Object.keys(options))
    if (
      ![
        'limits',
        'exactSize',
        'tile',
        'rules',
        'roi',
        'ignore',
        'shift',
        'alignSearch',
        'seams',
      ].includes(key)
    )
      throw Error('Unknown scan option: ' + key)
  for (const key of Object.keys(options.limits ?? {}))
    if (!['mean', 'peak', 'aspect'].includes(key)) throw Error('Unknown limit: ' + key)
  const W = a.width,
    H = a.height
  if (options.roi !== undefined) validBox(W, H, options.roi, 'roi')
  if (options.ignore !== undefined) {
    if (!Array.isArray(options.ignore) || options.ignore.length > 64)
      throw Error('ignore must be an array of at most 64 boxes')
    for (const box of options.ignore) validBox(W, H, box, 'ignore')
  }
  const shift = options.shift ?? 0
  if (!Number.isInteger(shift) || shift < 0 || shift > 2)
    throw Error('shift must be an integer between 0 and 2')
  const alignSearch = options.alignSearch ?? 0
  if (!Number.isInteger(alignSearch) || alignSearch < 0 || alignSearch > 64)
    throw Error('alignSearch must be an integer between 0 and 64')
  const rx0 = options.roi ? Math.floor(options.roi[0]) : 0,
    ry0 = options.roi ? Math.floor(options.roi[1]) : 0,
    rw = options.roi ? Math.min(W - rx0, Math.ceil(options.roi[2])) : W,
    rh = options.roi ? Math.min(H - ry0, Math.ceil(options.roi[3])) : H
  const tile = options.tile ?? Math.max(12, Math.ceil(Math.min(rw, rh) / 12))
  const limits = { mean: 2, peak: 12, aspect: 0.5, ...options.limits }
  if (!Number.isInteger(tile) || tile < 1 || Math.ceil(rw / tile) * Math.ceil(rh / tile) > 200000)
    throw Error('Invalid tile size')
  for (const key of ['mean', 'peak', 'aspect'] as const)
    if (!Number.isFinite(limits[key]) || limits[key] < 0) throw Error('Invalid error limit')
  const ignored = options.ignore?.length ? new Uint8Array(W * H) : null
  if (ignored && options.ignore) {
    for (const [ix, iy, iw, ih] of options.ignore) {
      const x1 = Math.max(0, Math.floor(ix)),
        y1 = Math.max(0, Math.floor(iy)),
        x2 = Math.min(W, Math.ceil(ix + iw)),
        y2 = Math.min(H, Math.ceil(iy + ih))
      for (let y = y1; y < y2; y++) ignored.fill(1, y * W + x1, y * W + x2)
    }
  }
  const attribution = layout ? partition(layout, [W, H]) : undefined
  const cols = Math.ceil(rw / tile),
    rows = Math.ceil(rh / tile)
  const parts = Array.from({ length: cols * rows }, (_, i) => {
    const x = rx0 + (i % cols) * tile,
      y = ry0 + Math.floor(i / cols) * tile
    return {
      box: [x, y, Math.min(tile, rx0 + rw - x), Math.min(tile, ry0 + rh - y)] as Box,
      total: 0,
      count: 0,
      error: 0,
    }
  })
  let sum = 0,
    changed = 0,
    active = 0,
    masked = 0,
    peak = 0
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const idx = y * W + x,
        i = 4 * idx
      const inRoi = x >= rx0 && x < rx0 + rw && y >= ry0 && y < ry0 + rh
      const isIgnored = ignored ? ignored[idx] === 1 : false
      if (!inRoi || isIgnored) {
        masked++
        if (paint) {
          if (isIgnored && inRoi) {
            const stripe = ((x + y) & 7) < 2
            paint[i] = stripe ? 52 : 24
            paint[i + 1] = stripe ? 62 : 30
            paint[i + 2] = stripe ? 78 : 42
          } else {
            paint[i] = 8
            paint[i + 1] = 12
            paint[i + 2] = 18
          }
          paint[i + 3] = 255
        }
        continue
      }
      const bx = Math.floor(((x + 0.5) * b.width) / W),
        by = Math.floor(((y + 0.5) * b.height) / H)
      let d = pixelDifference(a.data, i, b.data, 4 * (by * b.width + bx))
      if (shift > 0 && d > 0) {
        for (let dy = -shift; dy <= shift && d > 0; dy++) {
          const ny = by + dy
          if (ny < 0 || ny >= b.height) continue
          for (let dx = -shift; dx <= shift && d > 0; dx++) {
            if (dx === 0 && dy === 0) continue
            const nx = bx + dx
            if (nx < 0 || nx >= b.width) continue
            const cand = pixelDifference(a.data, i, b.data, 4 * (ny * b.width + nx))
            if (cand < d) d = cand
          }
        }
      }
      active++
      if (d > 0) changed++
      sum += d
      attribution?.add(idx, d)
      const part = parts[Math.floor((y - ry0) / tile) * cols + Math.floor((x - rx0) / tile)]
      part.total += d
      part.count++
      if (paint) {
        paint[i] = Math.min(255, 12 + d * 4)
        paint[i + 1] = Math.min(255, 20 + Math.max(0, d - 48) * 2)
        paint[i + 2] = Math.min(255, 29 + Math.max(0, d - 135) * 2)
        paint[i + 3] = 255
      }
    }
  if (active === 0) throw Error('All pixels in the scan region are masked')
  const ratio = W / H / (b.width / b.height)
  const aspect = (Math.max(ratio, 1 / ratio) - 1) * 100
  const mean = sum / (active * 2.55)
  for (const r of parts) {
    r.error = r.count > 0 ? r.total / (r.count * 2.55) : 0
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
  const seams =
    options.seams === undefined
      ? undefined
      : detectSeams(a, b, [rx0, ry0, rw, rh], ignored, options.seams)
  const pass =
    !seams?.count &&
    (!options.exactSize || dimensionsMatch) &&
    mean <= limits.mean &&
    peak <= limits.peak &&
    aspect <= limits.aspect
  const report: Report = {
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
  if (attribution) report.contributions = attribution.result(active, sum)
  if (seams) report.seams = seams
  if (options.roi) report.roi = options.roi
  if (options.ignore?.length) report.ignore = options.ignore
  if (shift > 0) report.shift = shift
  if (masked > 0) report.masked = masked
  if (alignSearch > 0 && mean > limits.mean) {
    const hint = findAlignmentHint(a, b, rx0, ry0, rw, rh, ignored, alignSearch, mean)
    if (hint) report.alignmentHint = hint
  }
  return report
}
