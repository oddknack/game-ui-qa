import { typographyKeys } from '../shared/types.js'
import type {
  Box,
  DomSnapshot,
  LayoutElementSpec,
  LayoutFinding,
  Raster,
  ScreenLayout,
  Size,
} from '../shared/types.js'

const DIGITS_3X5: Record<string, string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '010', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
}

export function validateLayoutSchema(raw: unknown): ScreenLayout {
  if (!raw || typeof raw !== 'object') throw Error('Layout JSON must be an object')
  const obj = raw as Record<string, unknown>
  if (typeof obj.id !== 'string' || !obj.id.trim()) throw Error('Layout requires non-empty id')
  if (
    !Array.isArray(obj.designSize) ||
    obj.designSize.length !== 2 ||
    !obj.designSize.every((v) => Number.isFinite(v) && Number(v) > 0)
  )
    throw Error('Layout requires positive designSize [width, height]')
  if (!Array.isArray(obj.elements) || !obj.elements.length || obj.elements.length > 200)
    throw Error('Layout requires 1-200 elements')
  for (const el of obj.elements) {
    if (!el || typeof el !== 'object') throw Error('Invalid layout element entry')
    const item = el as Record<string, unknown>
    if (typeof item.id !== 'string' || !item.id.trim())
      throw Error('Layout element requires non-empty id')
    if (typeof item.selector !== 'string' || !item.selector.trim())
      throw Error('Layout element requires non-empty selector')
    if (
      !Array.isArray(item.box) ||
      item.box.length !== 4 ||
      !item.box.every((v) => Number.isFinite(v)) ||
      Number(item.box[2]) <= 0 ||
      Number(item.box[3]) <= 0
    )
      throw Error('Invalid box for layout element ' + item.id)
    if (
      item.noOverflow !== undefined &&
      item.noOverflow !== 'x' &&
      item.noOverflow !== 'y' &&
      item.noOverflow !== 'both'
    )
      throw Error('Invalid noOverflow for layout element ' + item.id)
    const style = item.typography
    if (
      style !== undefined &&
      (!style ||
        typeof style !== 'object' ||
        !Object.keys(style).length ||
        Object.entries(style).some(
          ([k, v]) =>
            !typographyKeys.some((key) => key === k) ||
            typeof v !== 'string' ||
            !v.trim() ||
            /[\r\n]/.test(v),
        ))
    )
      throw Error('Invalid typography for layout element ' + item.id)
  }
  const layout = obj as unknown as ScreenLayout
  for (const spec of layout.elements) {
    const ids = spec.avoidOverlapWith
    if (ids === undefined) continue
    if (
      !Array.isArray(ids) ||
      !ids.length ||
      ids.length >= layout.elements.length ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => id === spec.id || layout.elements.filter((e) => e.id === id).length !== 1)
    )
      throw Error('Invalid avoidOverlapWith for layout element ' + spec.id)
  }
  return layout
}

function inferRole(selector: string, box: Box, designSize: Size): LayoutElementSpec['role'] {
  const s = selector.toLowerCase()
  if (
    s.includes('top') ||
    s.includes('head') ||
    (box[1] < designSize[1] * 0.14 && box[2] > designSize[0] * 0.7)
  )
    return 'header'
  if (s.includes('title') || s.includes('heading') || s.includes('ribbon')) return 'title'
  if (
    s.includes('btn') ||
    s.includes('play') ||
    s.includes('cta') ||
    s.includes('next') ||
    s.includes('wear')
  )
    return 'button'
  if (s.includes('pill') || s.includes('badge') || s.includes('count') || s.includes('balance'))
    return 'badge'
  if (s.includes('card') || s.includes('panel') || s.includes('grid') || s.includes('tray'))
    return 'panel'
  if (s.includes('stage') || s.includes('demo')) return 'stage'
  if (s.includes('row') || s.includes('tools') || s.includes('keys') || s.includes('tabs'))
    return 'row'
  return 'card'
}

export function buildLayoutFromDom(
  id: string,
  designSize: Size,
  dom: DomSnapshot,
  options: { tolerancePx?: number; selectors?: string[] } = {},
): ScreenLayout {
  const [dw, dh] = designSize
  const [vw, vh] = dom.viewport
  const sx = dw / Math.max(1, vw)
  const sy = dh / Math.max(1, vh)
  const entries = options.selectors?.length
    ? options.selectors
        .map((sel) => dom.elements[sel])
        .filter((e): e is NonNullable<typeof e> => Boolean(e))
    : Object.values(dom.elements)

  const elements: LayoutElementSpec[] = []
  const seenIds = new Set<string>()
  for (const el of entries) {
    if (!el.visible) continue
    const box: Box = [
      Math.round(el.box[0] * sx),
      Math.round(el.box[1] * sy),
      Math.round(el.box[2] * sx),
      Math.round(el.box[3] * sy),
    ]
    if (box[2] < 8 || box[3] < 8) continue
    if (box[2] >= dw * 0.96 && box[3] >= dh * 0.92) continue
    const baseId =
      el.selector
        .replace(/^[#.]+/, '')
        .replace(/[^A-Za-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'el'
    let elemId = baseId
    let n = 2
    while (seenIds.has(elemId)) elemId = `${baseId}_${n++}`
    seenIds.add(elemId)
    elements.push({
      id: elemId,
      selector: el.selector,
      box,
      role: inferRole(el.selector, box, designSize),
    })
  }
  elements.sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0])
  return {
    id,
    designSize,
    tolerancePx: options.tolerancePx ?? 4,
    elements,
  }
}

export function validateLayout(layout: ScreenLayout, dom: DomSnapshot): LayoutFinding[] {
  const [dw, dh] = layout.designSize
  const [vw, vh] = dom.viewport
  const sx = dw / Math.max(1, vw)
  const sy = dh / Math.max(1, vh)
  const defaultTol = layout.tolerancePx ?? 4
  const findings: LayoutFinding[] = []

  for (const spec of layout.elements) {
    const tol = spec.tolerancePx ?? defaultTol
    const required = spec.required !== false
    const found = dom.elements[spec.selector]
    if (!found || !found.visible) {
      findings.push({
        id: spec.id,
        selector: spec.selector,
        expected: spec.box,
        maxError: required ? 9999 : 0,
        tolerance: tol,
        status: required ? 'fail' : 'pass',
        note: required ? 'missing-or-hidden' : 'optional-hidden',
      })
      continue
    }
    const actual: Box = [
      Math.round(found.box[0] * sx * 10) / 10,
      Math.round(found.box[1] * sy * 10) / 10,
      Math.round(found.box[2] * sx * 10) / 10,
      Math.round(found.box[3] * sy * 10) / 10,
    ]
    const dx = Math.round((actual[0] - spec.box[0]) * 10) / 10
    const dy = Math.round((actual[1] - spec.box[1]) * 10) / 10
    const dwErr = Math.round((actual[2] - spec.box[2]) * 10) / 10
    const dhErr = Math.round((actual[3] - spec.box[3]) * 10) / 10
    const maxError = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dwErr), Math.abs(dhErr))
    const notes: string[] = []
    if (spec.noOverflow) {
      for (const axis of ['x', 'y'] as const) {
        if (spec.noOverflow !== 'both' && spec.noOverflow !== axis) continue
        const overflow = axis === 'x' ? found.overflowX : found.overflowY
        const amount = found.overflowPx?.[axis === 'x' ? 0 : 1]
        if (typeof overflow !== 'boolean') notes.push('overflow ' + axis + ' has no evidence')
        else if (overflow || (amount !== undefined && amount > 1))
          notes.push('overflow ' + axis + (amount === undefined ? '' : ' by ' + amount + ' CSS px'))
      }
    }
    // Test actual simultaneous screen rectangles, independently of drift.
    // Rounding to the captured precision makes touching edges unambiguous.
    for (const id of spec.avoidOverlapWith ?? []) {
      const other = layout.elements.find((e) => e.id === id)
      if (!other) throw Error('Unknown overlap target ' + id)
      const peer = dom.elements[other.selector]
      if (!peer?.visible) continue // Its own required/optional rule handles absence.
      const [x, y, w, h] = found.box
      const [u, v, width, height] = peer.box
      const overlapX = Math.round(10 * (Math.min(x + w, u + width) - Math.max(x, u))) / 10
      const overlapY = Math.round(10 * (Math.min(y + h, v + height) - Math.max(y, v))) / 10
      if (overlapX > 0 && overlapY > 0)
        notes.push(`overlap with ${other.selector} by ${overlapX}x${overlapY} CSS px`)
    }
    for (const key of typographyKeys) {
      const expected = spec.typography?.[key]
      const observed = found.typography?.[key]
      if (expected !== undefined && observed !== expected)
        notes.push(key + ' expected ' + expected + ' but observed ' + (observed ?? 'no evidence'))
    }
    const fmt = (n: number) => (n > 0 ? '+' + n : String(n))
    if (maxError > tol)
      notes.unshift(`drift dx=${fmt(dx)} dy=${fmt(dy)} dw=${fmt(dwErr)} dh=${fmt(dhErr)}`)
    findings.push({
      id: spec.id,
      selector: spec.selector,
      expected: spec.box,
      actual,
      dx,
      dy,
      dw: dwErr,
      dh: dhErr,
      maxError: Math.round(maxError * 10) / 10,
      tolerance: tol,
      status: notes.length ? 'fail' : 'pass',
      note: notes.join(', ') || undefined,
    })
  }
  return findings
}

function putPx(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  rgba: [number, number, number, number],
) {
  const ix = Math.round(x),
    iy = Math.round(y)
  if (ix < 0 || iy < 0 || ix >= w || iy >= h) return
  const i = 4 * (iy * w + ix)
  const a = rgba[3] / 255,
    inv = 1 - a
  data[i] = Math.round(data[i] * inv + rgba[0] * a)
  data[i + 1] = Math.round(data[i + 1] * inv + rgba[1] * a)
  data[i + 2] = Math.round(data[i + 2] * inv + rgba[2] * a)
  data[i + 3] = 255
}

function drawRect(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  [x, y, bw, bh]: Box,
  rgba: [number, number, number, number],
  thickness = 2,
  dashed = false,
) {
  const x0 = Math.round(x),
    y0 = Math.round(y),
    x1 = Math.round(x + bw - 1),
    y1 = Math.round(y + bh - 1)
  for (let t = 0; t < thickness; t++) {
    for (let px = x0; px <= x1; px++) {
      if (dashed && Math.floor((px - x0) / 5) % 2 === 1) continue
      putPx(data, w, h, px, y0 + t, rgba)
      putPx(data, w, h, px, y1 - t, rgba)
    }
    for (let py = y0; py <= y1; py++) {
      if (dashed && Math.floor((py - y0) / 5) % 2 === 1) continue
      putPx(data, w, h, x0 + t, py, rgba)
      putPx(data, w, h, x1 - t, py, rgba)
    }
  }
}

function drawTag(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x: number,
  y: number,
  label: string,
  bg: [number, number, number, number],
) {
  const scale = 2
  const pad = 3
  const tw = label.length * (4 * scale) + pad * 2
  const th = 5 * scale + pad * 2
  const bx = Math.max(0, Math.min(w - tw, Math.round(x)))
  const by = Math.max(0, Math.min(h - th, Math.round(y)))
  for (let py = by; py < by + th; py++)
    for (let px = bx; px < bx + tw; px++) putPx(data, w, h, px, py, bg)
  let cx = bx + pad
  for (const ch of label) {
    const bmp = DIGITS_3X5[ch]
    if (bmp) {
      for (let r = 0; r < 5; r++)
        for (let c = 0; c < 3; c++)
          if (bmp[r][c] === '1')
            for (let sy = 0; sy < scale; sy++)
              for (let sx = 0; sx < scale; sx++)
                putPx(
                  data,
                  w,
                  h,
                  cx + c * scale + sx,
                  by + pad + r * scale + sy,
                  [255, 255, 255, 255],
                )
    }
    cx += 4 * scale
  }
}

export function renderLayoutOverlay(
  refImg: Raster,
  layout: ScreenLayout,
  findings?: LayoutFinding[],
): Raster {
  const w = refImg.width,
    h = refImg.height
  const sx = w / Math.max(1, layout.designSize[0])
  const sy = h / Math.max(1, layout.designSize[1])
  const data = new Uint8ClampedArray(refImg.data)
  const scaleBox = (b: Box): Box => [b[0] * sx, b[1] * sy, b[2] * sx, b[3] * sy]
  const findMap = new Map((findings ?? []).map((f) => [f.id, f]))

  layout.elements.forEach((spec, idx) => {
    const f = findMap.get(spec.id)
    const exp = scaleBox(spec.box)
    const ok = !f || f.status === 'pass'
    const color: [number, number, number, number] = ok ? [34, 197, 94, 240] : [239, 68, 68, 250]
    drawRect(data, w, h, exp, color, 2, false)
    if (f && f.status === 'fail' && f.actual) {
      drawRect(data, w, h, scaleBox(f.actual), [56, 189, 248, 245], 2, true)
    }
    const num = String(idx + 1).padStart(2, '0')
    drawTag(data, w, h, exp[0], exp[1], num, ok ? [16, 88, 44, 230] : [153, 27, 27, 240])
  })
  return { width: w, height: h, data }
}
