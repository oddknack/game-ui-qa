import type { Box, Raster, Rule, DetailMetrics, Finding } from '../shared/types.js'
import { pixelDifference } from '../comparison/difference.js'

const rounded = (n: number) => +n.toFixed(3)
const percent = (part: number, total: number) => (100 * part) / total
type Grid = { width: number; height: number; image: Raster; x: Int32Array; y: Int32Array }

// Use the same reference-space sampling lattice for both boxes. Keep the
// original RGBA for edges; invisible RGB must never create a contour.
function grid(image: Raster, box: Box, width: number, height: number): Grid {
  const [x, y, w, h] = box
  return {
    image,
    width,
    height,
    x: Int32Array.from(
      { length: width },
      (_, i) => 4 * Math.min(image.width - 1, Math.floor(x + ((i + 0.5) * w) / width)),
    ),
    y: Int32Array.from(
      { length: height },
      (_, i) =>
        4 * image.width * Math.min(image.height - 1, Math.floor(y + ((i + 0.5) * h) / height)),
    ),
  }
}

function edges(g: Grid, threshold: number, alpha: boolean) {
  const {
    width: w,
    height: h,
    image: { data },
  } = g
  const mask = new Uint8Array(w * h)
  const diff = (a: number, b: number) =>
    alpha ? Math.abs(data[a + 3] - data[b + 3]) : pixelDifference(data, a, data, b)
  let count = 0,
    left = w,
    right = -1,
    top = h,
    bottom = -1
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = g.x[x] + g.y[y]
      if (
        (x > 0 && diff(i, g.x[x - 1] + g.y[y]) >= threshold) ||
        (y > 0 && diff(i, g.x[x] + g.y[y - 1]) >= threshold)
      ) {
        left = Math.min(left, x)
        top = Math.min(top, y)
        right = Math.max(right, x)
        bottom = Math.max(bottom, y)
        mask[y * w + x] = 1
        count++
      }
    }
  const bounds: Box | null = count ? [left, top, right - left + 1, bottom - top + 1] : null
  return { mask, count, bounds }
}

// A separable rolling window bounds the cost even for dense textures.
function unmatched(
  from: Uint8Array,
  to: Uint8Array,
  w: number,
  h: number,
  r: number,
  misses?: Uint8Array,
) {
  const rows = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    let n = 0
    for (let x = -r; x < w; x++) {
      if (x + r < w) n += to[y * w + x + r]
      if (x > r) n -= to[y * w + x - r - 1]
      if (x >= 0 && n) rows[y * w + x] = 1
    }
  }
  let missing = 0
  for (let x = 0; x < w; x++) {
    let n = 0
    for (let y = -r; y < h; y++) {
      if (y + r < h) n += rows[(y + r) * w + x]
      if (y > r) n -= rows[(y - r - 1) * w + x]
      if (y >= 0 && !n && from[y * w + x]) {
        missing++
        if (misses) misses[y * w + x] = 1
      }
    }
  }
  return missing
}

interface Measurement {
  value: number
  metrics: DetailMetrics
  note: string
  force?: 'review' | 'fail'
}

function contour(a: Grid, b: Grid, q: Rule): Measurement {
  const threshold = q.threshold ?? 24,
    radius = q.tolerancePx ?? 2
  if (!Number.isInteger(radius) || radius < 0 || radius > 8)
    throw Error('Contour tolerancePx must be an integer from 0 to 8')
  if (q.edgeSource !== undefined && !['visible', 'alpha'].includes(q.edgeSource))
    throw Error('Invalid edgeSource')
  const alpha = q.edgeSource === 'alpha'
  const ref = edges(a, threshold, alpha),
    actual = edges(b, threshold, alpha)
  const missing = ref.count
    ? percent(unmatched(ref.mask, actual.mask, a.width, a.height, radius), ref.count)
    : 0
  const extra = actual.count
    ? percent(unmatched(actual.mask, ref.mask, a.width, a.height, radius), actual.count)
    : 0
  const metrics = {
    kind: 'contour' as const,
    threshold,
    tolerancePx: radius,
    edgeSource: q.edgeSource ?? 'visible',
    referenceBounds: ref.bounds,
    actualBounds: actual.bounds,
    referenceEdges: ref.count,
    actualEdges: actual.count,
    missingPct: rounded(missing),
    extraPct: rounded(extra),
  }
  if (ref.count < 8)
    return {
      metrics,
      value: 100,
      force: 'review',
      note: 'Too few reference edges. Select a larger crop or check the edge source.',
    }
  let geometry = 'No rendered contour.'
  if (ref.bounds && actual.bounds) {
    const [x, y, w, h] = ref.bounds,
      [u, v, p, j] = actual.bounds
    geometry = `Edge bounds in crop pixels: ${w}x${h} to ${p}x${j}. Center drift (${u - x + (p - w) / 2}, ${v - y + (j - h) / 2}).`
  }
  return {
    metrics,
    value: Math.max(missing, extra),
    note: `Missing ${metrics.missingPct}% of reference edges, extra ${metrics.extraPct}% within a ${radius}px tolerance. ${geometry} Check crop, silhouette and scaling.`,
  }
}

function brightness(g: Grid) {
  const values = new Uint8Array(g.width * g.height)
  const { data } = g.image
  let i = 0
  for (const y of g.y)
    for (const x of g.x) {
      const j = x + y
      const luma = 0.2126 * data[j] + 0.7152 * data[j + 1] + 0.0722 * data[j + 2]
      // Composite onto neutral gray so transparent glyphs can use either polarity.
      values[i++] = Math.round(127 + ((luma - 127) * data[j + 3]) / 255)
    }
  return values
}

// Estimate width in reference pixels from stroke area and exposed perimeter.
// This is an ink measurement, not an inferred CSS weight or font identity.
function ink(luma: Uint8Array, w: number, threshold: number, light: boolean) {
  const on = (i: number) => (light ? luma[i] >= threshold : luma[i] < threshold)
  let area = 0,
    perimeter = 0
  for (let i = 0; i < luma.length; i++)
    if (on(i)) {
      area++
      if (i % w === 0 || !on(i - 1)) perimeter++
      if (i % w === w - 1 || !on(i + 1)) perimeter++
      if (i < w || !on(i - w)) perimeter++
      if (i + w >= luma.length || !on(i + w)) perimeter++
    }
  return {
    width: perimeter ? (2 * area) / perimeter : 0,
    area,
    coverage: percent(area, luma.length),
  }
}

function fontWeight(a: Grid, b: Grid, q: Rule): Measurement {
  if (q.ink !== undefined && !['light', 'dark'].includes(q.ink)) throw Error('Invalid ink polarity')
  const ref = brightness(a)
  const hist = new Uint32Array(256)
  for (const l of ref) hist[l]++
  function quantile(p: number) {
    let sum = 0
    for (let i = 0; i < 256; i++) if ((sum += hist[i]) >= p * ref.length) return i
    return 255
  }
  const low = quantile(0.02),
    high = quantile(0.98)
  const threshold = q.threshold ?? Math.round((low + high) / 2)
  const light = q.ink ? q.ink === 'light' : quantile(0.5) < threshold
  const target = ink(ref, a.width, threshold, light),
    actual = ink(brightness(b), b.width, threshold, light)
  const metrics = {
    kind: 'font-weight' as const,
    threshold,
    ink: light ? ('light' as const) : ('dark' as const),
    referenceWidth: rounded(target.width),
    actualWidth: rounded(actual.width),
    referenceCoverage: rounded(target.coverage),
    actualCoverage: rounded(actual.coverage),
  }
  if ((q.threshold === undefined && high - low < 24) || target.area < 8 || target.coverage > 85)
    return {
      metrics,
      value: 100,
      force: 'review',
      note: 'Insufficient reference ink contrast or separation. Crop one label and check ink polarity.',
    }
  if (actual.area === 0 || actual.coverage > 95)
    return {
      metrics,
      value: 100,
      force: 'fail',
      note: 'No separable rendered lettering. Check visibility and contrast.',
    }
  const value = percent(Math.abs(actual.width - target.width), target.width)
  const direction =
    actual.width > target.width ? 'heavier' : actual.width < target.width ? 'lighter' : 'equal'
  return {
    metrics,
    value,
    note: `Stroke estimate ${metrics.referenceWidth} to ${metrics.actualWidth}px (${direction}). Ink coverage ${metrics.referenceCoverage}% to ${metrics.actualCoverage}%. Verify text, size, face and outline before adjusting weight.`,
  }
}

function excessLight(data: Raster['data'], i: number, threshold: number) {
  const luma =
    ((0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) * data[i + 3]) / 255
  return Math.max(0, luma - threshold)
}

function highlights(g: Grid, threshold: number) {
  const cells = new Float64Array(64)
  let sum = 0,
    xSum = 0,
    ySum = 0,
    area = 0,
    peak = 0
  const { data } = g.image
  for (let y = 0; y < g.height; y++)
    for (let x = 0; x < g.width; x++) {
      const i = g.y[y] + g.x[x]
      const luma = excessLight(data, i, 0)
      peak = Math.max(peak, luma)
      const excess = Math.max(0, luma - threshold)
      if (excess === 0) continue
      area++
      cells[Math.floor((8 * y) / g.height) * 8 + Math.floor((8 * x) / g.width)] += excess
      sum += excess
      xSum += (x + 0.5) * excess
      ySum += (y + 0.5) * excess
    }
  return {
    cells,
    sum,
    area,
    peak: rounded(peak),
    center: sum ? ([rounded(xSum / sum), rounded(ySum / sum)] as [number, number]) : null,
  }
}

function highlight(a: Grid, b: Grid, q: Rule): Measurement {
  const threshold = q.threshold ?? 200
  if (threshold >= 255) throw Error('Highlight threshold must be below 255')
  const ref = highlights(a, threshold),
    actual = highlights(b, threshold)
  let overlap = 0
  for (let i = 0; i < 64; i++) overlap += Math.min(ref.cells[i], actual.cells[i])
  const metrics = {
    kind: 'highlight' as const,
    threshold,
    referenceCenter: ref.center,
    actualCenter: actual.center,
    referenceEnergy: rounded(ref.sum),
    actualEnergy: rounded(actual.sum),
    referencePeak: ref.peak,
    actualPeak: actual.peak,
  }
  if (ref.area < 4)
    return {
      metrics,
      value: 100,
      force: 'review',
      note: 'Too few reference highlights. Check the material crop and threshold.',
    }
  // Accumulate in the same order as the overlap to preserve exact zero for
  // identical fractional luminance values, even with a zero tolerance.
  const total = (cells: Float64Array) => cells.reduce((sum, n) => sum + n, 0)
  const value = 100 * (1 - overlap / Math.max(total(ref.cells), total(actual.cells)))
  const center = (v: typeof ref.center) => (v ? '[' + v.join(',') + ']' : 'none')
  return {
    metrics,
    value,
    note: `Highlight energy ${metrics.referenceEnergy} to ${metrics.actualEnergy}, center ${center(ref.center)} to ${center(actual.center)} in crop pixels. Check light position, strength and edge gloss.`,
  }
}

export function analyzeDetail(ref: Raster, actual: Raster, q: Rule, box: Box): Finding {
  const width = Math.round(q.box[2]),
    height = Math.round(q.box[3])
  if (width < 2 || height < 2 || width * height > 16000000)
    throw Error('Detail region must be at least 2x2 and at most 16 megapixels')
  if (
    q.threshold !== undefined &&
    (!Number.isInteger(q.threshold) || q.threshold < 1 || q.threshold > 255)
  )
    throw Error('Detail threshold must be an integer from 1 to 255')
  if (q.kind !== 'contour' && (q.edgeSource !== undefined || q.tolerancePx !== undefined))
    throw Error('Only contour supports edgeSource and tolerancePx')
  if (q.kind !== 'font-weight' && q.ink !== undefined) throw Error('Only font-weight supports ink')
  const a = grid(ref, q.box, width, height),
    b = grid(actual, box, width, height)
  const m =
    q.kind === 'contour'
      ? contour(a, b, q)
      : q.kind === 'font-weight'
        ? fontWeight(a, b, q)
        : highlight(a, b, q)
  return {
    name: q.name,
    kind: q.kind,
    box,
    referenceBox: q.box,
    limit: q.limit,
    metrics: m.metrics,
    note: m.note,
    value: +m.value.toPrecision(6),
    status: m.force ?? (m.value > q.limit ? 'fail' : 'pass'),
  }
}

// Project a diagnostic map onto the reference lattice. Do not paint over the
// source rasters. Later checks own overlapping regions, as in the viewer.
export function renderDetailMap(ref: Raster, actual: Raster, findings: Finding[]): Raster {
  const { width, height } = ref
  const data = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    const base = (ref.data[i + 3] * (ref.data[i] + ref.data[i + 1] + ref.data[i + 2])) / (255 * 14)
    data[i] = base
    data[i + 1] = base + 4
    data[i + 2] = base + 10
    data[i + 3] = 255
  }
  for (const finding of findings) {
    const m = finding.metrics,
      box = finding.referenceBox
    if (!m || !box) continue
    const w = Math.round(box[2]),
      h = Math.round(box[3])
    const a = grid(ref, box, w, h),
      b = grid(actual, finding.box, w, h)
    let left: Uint8Array, right: Uint8Array
    let missing: Uint8Array | undefined, extra: Uint8Array | undefined
    if (m.kind === 'contour') {
      left = edges(a, m.threshold, m.edgeSource === 'alpha').mask
      right = edges(b, m.threshold, m.edgeSource === 'alpha').mask
      missing = new Uint8Array(w * h)
      extra = new Uint8Array(w * h)
      unmatched(left, right, w, h, m.tolerancePx, missing)
      unmatched(right, left, w, h, m.tolerancePx, extra)
    } else if (m.kind === 'font-weight') {
      const mask = (v: number) => Number(v >= m.threshold === (m.ink === 'light'))
      left = brightness(a).map(mask)
      right = brightness(b).map(mask)
    } else {
      const light = (g: Grid) => {
        const result = new Uint8Array(w * h)
        let i = 0
        for (const y of g.y)
          for (const x of g.x)
            result[i++] = Math.ceil(excessLight(g.image.data, x + y, m.threshold))
        return result
      }
      left = light(a)
      right = light(b)
    }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x,
          j = a.x[x] + a.y[y]
        const lost = missing ? missing[i] : left[i] > right[i]
        const added = extra ? extra[i] : left[i] < right[i]
        if (lost) {
          data[j] = 26
          data[j + 1] = 219
          data[j + 2] = 255
        } else if (added) {
          data[j] = 255
          data[j + 1] = 76
          data[j + 2] = 68
        } else data[j] = data[j + 1] = data[j + 2] = left[i] || right[i] ? 157 : 18
      }
  }
  return { width, height, data }
}
