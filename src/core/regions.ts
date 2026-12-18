import type { Raster, Box, Plan, Finding, Fit } from '../core/types.js'
import { pixelDifference } from './difference.js'
const round = (n: number) => Math.round(n * 100) / 100
const angles = Array.from({ length: 120 }, (_, i) => [
  Math.cos((i * Math.PI) / 60),
  Math.sin((i * Math.PI) / 60),
])
function valid(img: Pick<Raster, 'width' | 'height'>, b: Box) {
  if (
    !Array.isArray(b) ||
    b.length !== 4 ||
    !b.every(Number.isFinite) ||
    b[0] < 0 ||
    b[1] < 0 ||
    b[2] < 1 ||
    b[3] < 1 ||
    b[0] + b[2] > img.width + 0.01 ||
    b[1] + b[3] > img.height + 0.01
  )
    throw Error('Invalid or out-of-bounds selection ' + JSON.stringify(b))
}
function pixel(img: Raster, x: number, y: number) {
  const i =
    4 *
    (Math.min(img.height - 1, Math.max(0, Math.floor(y))) * img.width +
      Math.min(img.width - 1, Math.max(0, Math.floor(x))))
  const d = img.data
  return ((0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) * d[i + 3]) / 255
}
// Search for a strong, consistent edge around an axis-aligned ellipse.
// A loose box is a hint, not evidence. Reject incomplete or weak contours.
export function fit(img: Raster, b: Box): Fit {
  valid(img, b)
  const [x, y, w, h] = b,
    a = w / 2,
    c = h / 2,
    mx = x + a,
    my = y + c
  if (Math.min(w, h) < 24) throw Error('Circle selection must be at least 24 px')
  const span = Math.max(1.3, Math.min(2.6, Math.min(a, c) * 0.024))
  function score(cx: number, cy: number, rx: number, ry: number) {
    let pos = 0,
      neg = 0,
      up = 0,
      down = 0
    for (const [u, v] of angles) {
      const px = cx + rx * u,
        py = cy + ry * v
      if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue
      const g = pixel(img, px + span * u, py + span * v) - pixel(img, px - span * u, py - span * v)
      if (g > 18) {
        pos += Math.min(100, g)
        up++
      }
      if (g < -18) {
        neg += Math.min(100, -g)
        down++
      }
    }
    const coverage = (pos >= neg ? up : down) / angles.length
    const penalty = Math.hypot((rx - a) / a, (ry - c) / c) * 65
    return {
      cx,
      cy,
      rx,
      ry,
      coverage,
      score: Math.max(pos, neg) / angles.length + coverage * 20 - penalty,
    }
  }
  let best = score(mx, my, a, c)
  function tryFit(cx: number, cy: number, rx: number, ry: number) {
    if (
      Math.abs(cx - mx) > 0.1 * a ||
      Math.abs(cy - my) > 0.1 * c ||
      Math.abs(rx - a) > 0.16 * a ||
      Math.abs(ry - c) > 0.16 * c
    )
      return
    const s = score(cx, cy, rx, ry)
    if (s.score > best.score) best = s
  }
  for (let i = -5; i <= 5; i++)
    for (let j = -5; j <= 5; j++) tryFit(mx, my, a * (1 + i * 0.03), c * (1 + j * 0.03))
  for (let step = Math.max(1, Math.min(a, c) * 0.05); step >= 0.3; step /= 2) {
    for (let repeat = 0; repeat < 3; repeat++) {
      const t = best
      for (const dx of [-step, 0, step])
        for (const dy of [-step, 0, step])
          for (const dw of [-step, 0, step])
            for (const dh of [-step, 0, step]) tryFit(t.cx + dx, t.cy + dy, t.rx + dw, t.ry + dh)
      if (best === t) break
    }
  }
  const { cx, cy, rx, ry, coverage } = best
  return {
    cx: round(cx),
    cy: round(cy),
    width: round(2 * rx),
    height: round(2 * ry),
    distortion: round(100 * (Math.max(rx, ry) / Math.min(rx, ry) - 1)),
    coverage: round(coverage * 100),
  }
}
export function compare(ref: Raster, actual: Raster, rb: Box, ab: Box) {
  valid(ref, rb)
  valid(actual, ab)
  let sum = 0,
    count = 0
  const W = Math.floor(rb[2]),
    H = Math.floor(rb[3])
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = 4 * (Math.floor(rb[1] + y + 0.5) * ref.width + Math.floor(rb[0] + x + 0.5))
      const j =
        4 *
        (Math.floor(ab[1] + ((y + 0.5) * ab[3]) / H) * actual.width +
          Math.floor(ab[0] + ((x + 0.5) * ab[2]) / W))
      sum += pixelDifference(ref.data, i, actual.data, j)
      count++
    }
  return sum / (2.55 * count)
}
export function analyze(ref: Raster | null, actual: Raster, plan: Plan): Finding[] {
  if (!plan || !Array.isArray(plan.checks) || !plan.checks.length)
    throw Error('Expected at least one check')
  const base = plan.size
  if (!Array.isArray(base) || base.length !== 2 || !base.every((n) => Number.isInteger(n) && n > 0))
    throw Error('Invalid rule dimensions')
  if (ref && (ref.width !== base[0] || ref.height !== base[1]))
    throw Error('Reference size does not match the rules')
  if (!ref && (actual.width !== base[0] || actual.height !== base[1]))
    throw Error('Screenshot size does not match the rules')
  if (plan.checks.length > 256) throw Error('At most 256 checks per plan')
  return plan.checks.map((q) => {
    if (
      typeof q.name !== 'string' ||
      !q.name.trim() ||
      q.name.length > 120 ||
      /[\r\n]/.test(q.name)
    )
      throw Error('Check name must be 1-120 characters on one line')
    if (
      !['circle', 'pixels', 'scale'].includes(q.kind) ||
      !Number.isFinite(q.limit) ||
      q.limit < 0 ||
      q.limit > 100
    )
      throw Error('Invalid check kind or limit')
    valid({ width: base[0], height: base[1] }, q.box)
    const ab =
      q.actual ||
      (q.box.map((n, i) => n * (i % 2 ? actual.height / base[1] : actual.width / base[0])) as Box)
    valid(actual, ab)
    let value: number,
      shape: Fit | undefined,
      reference: Fit | undefined,
      status: Finding['status'] | undefined
    if (q.kind === 'circle') {
      shape = fit(actual, ab)
      value = shape.distortion
      if (ref) reference = fit(ref, q.box)
      if (shape.coverage < 65) status = 'review'
    } else if (q.kind === 'scale') {
      const r = ab[2] / ab[3] / (q.box[2] / q.box[3])
      value = round((Math.max(r, 1 / r) - 1) * 100)
    } else {
      if (!ref) throw Error('Pixel checks require a reference')
      value = compare(ref, actual, q.box, ab)
    }
    return {
      name: q.name,
      kind: q.kind,
      box: ab,
      shape,
      reference,
      value: +value.toPrecision(6),
      limit: q.limit,
      status: status || (value > q.limit ? 'fail' : 'pass'),
    }
  })
}
