import type {
  Raster,
  Box,
  Plan,
  Finding,
  Fit,
  EdgePolarity,
  DomSnapshot,
  PseudoKind,
  Size,
} from '../core/types.js'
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
function offset(img: Raster, x: number, y: number) {
  return (
    4 *
    (Math.min(img.height - 1, Math.max(0, Math.floor(y))) * img.width +
      Math.min(img.width - 1, Math.max(0, Math.floor(x))))
  )
}
function lumAt(img: Raster, i: number) {
  const d = img.data
  return ((0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) * d[i + 3]) / 255
}
function colorDelta(img: Raster, i: number, j: number) {
  const d = img.data
  const ai = d[i + 3] / 255,
    aj = d[j + 3] / 255
  const dr = d[i] * ai - d[j] * aj,
    dg = d[i + 1] * ai - d[j + 1] * aj,
    db = d[i + 2] * ai - d[j + 2] * aj
  const da = Math.abs(d[i + 3] - d[j + 3])
  return Math.max(Math.hypot(dr, dg, db) / Math.SQRT2, da)
}
// Search for a strong, consistent edge around an axis-aligned ellipse.
// Supports signed luminance edges and color-vector edges for shaded 2.5D UI hardware.
export function fit(img: Raster, b: Box, polarity: EdgePolarity = 'auto'): Fit {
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
      down = 0,
      vecSum = 0,
      vecHits = 0
    const quadSamePos = [0, 0, 0, 0],
      quadSameNeg = [0, 0, 0, 0],
      quadVec = [0, 0, 0, 0]
    for (let idx = 0; idx < angles.length; idx++) {
      const [u, v] = angles[idx]
      const px = cx + rx * u,
        py = cy + ry * v
      if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue
      const oi = offset(img, px + span * u, py + span * v)
      const ii = offset(img, px - span * u, py - span * v)
      const g = lumAt(img, oi) - lumAt(img, ii)
      // Quadrants: 0=E (-45..45), 1=S (45..135), 2=W (135..225), 3=N (225..315)
      const q = Math.floor(((idx + 15) % 120) / 30)
      if (g > 18) {
        pos += Math.min(100, g)
        up++
        quadSamePos[q]++
      }
      if (g < -18) {
        neg += Math.min(100, -g)
        down++
        quadSameNeg[q]++
      }
      if (polarity !== 'same') {
        const cDelta = colorDelta(img, oi, ii)
        if (cDelta > 20 || Math.abs(g) > 18) {
          vecSum += Math.min(100, Math.max(cDelta, Math.abs(g)))
          vecHits++
          quadVec[q]++
        }
      }
    }
    const usePos = pos >= neg
    const sameCov = (usePos ? up : down) / angles.length
    const sameStrength = Math.max(pos, neg) / angles.length
    const vecCov = vecHits / angles.length
    const vecStrength = vecSum / angles.length
    const vecQuadsSupported = quadVec.filter((n) => n >= 12).length
    const useVec =
      polarity === 'any' || (polarity === 'auto' && sameCov < 0.65 && vecQuadsSupported >= 3)
    const coverage = useVec ? Math.max(sameCov, vecCov) : sameCov
    const strength = useVec ? Math.max(sameStrength, vecStrength * 0.92) : sameStrength
    const qRaw = useVec ? quadVec : usePos ? quadSamePos : quadSameNeg
    // Map [E, S, W, N] -> [N, E, S, W] percentages
    const quadrants: [number, number, number, number] = [
      round((100 * qRaw[3]) / 30),
      round((100 * qRaw[0]) / 30),
      round((100 * qRaw[1]) / 30),
      round((100 * qRaw[2]) / 30),
    ]
    const penalty = Math.hypot((rx - a) / a, (ry - c) / c) * 65
    return {
      cx,
      cy,
      rx,
      ry,
      coverage,
      quadrants,
      score: strength + coverage * 20 - penalty,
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
  const { cx, cy, rx, ry, coverage, quadrants } = best
  return {
    cx: round(cx),
    cy: round(cy),
    width: round(2 * rx),
    height: round(2 * ry),
    distortion: round(100 * (Math.max(rx, ry) / Math.min(rx, ry) - 1)),
    coverage: round(coverage * 100),
    quadrants,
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
function lookupDomBox(
  dom: DomSnapshot,
  selector: string,
  pseudo: PseudoKind | undefined,
  actualSize: Size,
): Box {
  const entry = dom.elements[selector]
  if (!entry) throw Error('Selector not found in DOM snapshot: ' + selector)
  const raw =
    pseudo === '::before'
      ? entry.pseudoBefore
      : pseudo === '::after'
        ? entry.pseudoAfter
        : entry.box
  if (!raw) throw Error('Pseudo-element ' + pseudo + ' missing for selector: ' + selector)
  const sx = actualSize[0] / dom.viewport[0],
    sy = actualSize[1] / dom.viewport[1]
  return [
    Math.max(0, Math.round(raw[0] * sx)),
    Math.max(0, Math.round(raw[1] * sy)),
    Math.max(1, Math.round(raw[2] * sx)),
    Math.max(1, Math.round(raw[3] * sy)),
  ]
}
export function resolvePlanSelectors(plan: Plan, actualSize: Size, dom?: DomSnapshot): Plan {
  if (!dom) return plan
  return {
    ...plan,
    checks: plan.checks.map((q) => {
      const next = { ...q }
      if (q.selector && !q.actual) next.actual = lookupDomBox(dom, q.selector, q.pseudo, actualSize)
      if (q.innerSelector && !q.actualInner)
        next.actualInner = lookupDomBox(dom, q.innerSelector, q.innerPseudo, actualSize)
      return next
    }),
  }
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
      !['circle', 'pixels', 'scale', 'concentric'].includes(q.kind) ||
      !Number.isFinite(q.limit) ||
      q.limit < 0 ||
      q.limit > 100
    )
      throw Error('Invalid check kind or limit')
    if (q.polarity !== undefined && !['auto', 'same', 'any'].includes(q.polarity))
      throw Error('Invalid polarity: ' + q.polarity)
    valid({ width: base[0], height: base[1] }, q.box)
    const ab =
      q.actual ||
      (q.box.map((n, i) => n * (i % 2 ? actual.height / base[1] : actual.width / base[0])) as Box)
    valid(actual, ab)
    let value: number,
      shape: Fit | undefined,
      innerShape: Fit | undefined,
      offsetPx: number | undefined,
      reference: Fit | undefined,
      status: Finding['status'] | undefined
    if (q.kind === 'circle') {
      shape = fit(actual, ab, q.polarity)
      value = shape.distortion
      if (ref) reference = fit(ref, q.box, q.polarity)
      if (shape.coverage < 65) status = 'review'
    } else if (q.kind === 'concentric') {
      if (!q.inner) throw Error('Concentric checks require an inner box')
      valid({ width: base[0], height: base[1] }, q.inner)
      const abInner =
        q.actualInner ||
        (q.inner.map(
          (n, i) => n * (i % 2 ? actual.height / base[1] : actual.width / base[0]),
        ) as Box)
      valid(actual, abInner)
      shape = fit(actual, ab, q.polarity)
      innerShape = fit(actual, abInner, q.polarity)
      offsetPx = round(Math.hypot(shape.cx - innerShape.cx, shape.cy - innerShape.cy))
      const outerDia = Math.max(1, (shape.width + shape.height) / 2)
      value = round((100 * offsetPx) / outerDia)
      if (shape.coverage < 65 || innerShape.coverage < 65) status = 'review'
    } else if (q.kind === 'scale') {
      const r = ab[2] / ab[3] / (q.box[2] / q.box[3])
      value = round((Math.max(r, 1 / r) - 1) * 100)
    } else {
      if (!ref) throw Error('Pixel checks require a reference')
      value = compare(ref, actual, q.box, ab)
    }
    const finding: Finding = {
      name: q.name,
      kind: q.kind,
      box: ab,
      shape,
      reference,
      value: +value.toPrecision(6),
      limit: q.limit,
      status: status || (value > q.limit ? 'fail' : 'pass'),
    }
    if (innerShape) finding.innerShape = innerShape
    if (offsetPx !== undefined) finding.offsetPx = offsetPx
    return finding
  })
}
