import type { Raster, AlignmentHint } from '../shared/types.js'
import { pixelDifference } from './difference.js'

export function findAlignmentHint(
  a: Raster,
  b: Raster,
  rx0: number,
  ry0: number,
  rw: number,
  rh: number,
  ignored: Uint8Array | null,
  maxShift: number,
  baselineMean: number,
  keepBounds = false,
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
  const fits = (dx: number, dy: number) =>
    !keepBounds || (rx0 + dx >= 0 && ry0 + dy >= 0 && rx0 + rw + dx <= W && ry0 + rh + dy <= H)
  const evalOffset = (dx: number, dy: number, useAll: boolean) => {
    if (!fits(dx, dy)) return Infinity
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
      if (!fits(dx, dy)) continue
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
