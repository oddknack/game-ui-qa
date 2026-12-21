import type { Box, Finding, Fit, Raster } from '../shared/types.js'

function putPixel(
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

function drawLine(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgba: [number, number, number, number],
  dashed = false,
) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)))
  for (let s = 0; s <= steps; s++) {
    if (dashed && Math.floor(s / 4) % 2 === 1) continue
    const t = s / steps
    putPixel(data, w, h, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, rgba)
  }
}

function drawBox(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  [x, y, bw, bh]: Box,
  rgba: [number, number, number, number],
) {
  const x2 = x + bw - 1,
    y2 = y + bh - 1
  drawLine(data, w, h, x, y, x2, y, rgba, true)
  drawLine(data, w, h, x2, y, x2, y2, rgba, true)
  drawLine(data, w, h, x2, y2, x, y2, rgba, true)
  drawLine(data, w, h, x, y2, x, y, rgba, true)
}

function drawEllipse(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  fit: Fit,
  rgba: [number, number, number, number],
) {
  const rx = fit.width / 2,
    ry = fit.height / 2
  const steps = Math.max(120, Math.ceil(Math.PI * Math.max(rx, ry) * 2))
  for (let i = 0; i < steps; i++) {
    const a = (i * 2 * Math.PI) / steps
    const px = fit.cx + rx * Math.cos(a),
      py = fit.cy + ry * Math.sin(a)
    for (let dy = -1; dy <= 0; dy++)
      for (let dx = -1; dx <= 0; dx++) putPixel(data, w, h, px + dx, py + dy, rgba)
  }
  drawLine(data, w, h, fit.cx - 5, fit.cy, fit.cx + 5, fit.cy, rgba)
  drawLine(data, w, h, fit.cx, fit.cy - 5, fit.cx, fit.cy + 5, rgba)
}

export function renderCirclesOverlay(actual: Raster, findings: Finding[]): Raster {
  const w = actual.width,
    h = actual.height
  const data = new Uint8ClampedArray(actual.data)
  const palette: Record<Finding['status'], [number, number, number, number]> = {
    pass: [61, 230, 186, 240],
    fail: [255, 94, 84, 245],
    review: [255, 197, 89, 245],
  }
  for (const f of findings) {
    drawBox(data, w, h, f.box, [120, 196, 255, 190])
    const color = palette[f.status]
    if (f.shape) drawEllipse(data, w, h, f.shape, color)
    if (f.innerShape) {
      drawEllipse(data, w, h, f.innerShape, [108, 224, 255, 240])
      if (f.shape)
        drawLine(
          data,
          w,
          h,
          f.shape.cx,
          f.shape.cy,
          f.innerShape.cx,
          f.innerShape.cy,
          [255, 240, 140, 255],
        )
    }
  }
  return { width: w, height: h, data }
}

function resample(src: Raster, tw: number, th: number): Uint8ClampedArray {
  if (src.width === tw && src.height === th) return new Uint8ClampedArray(src.data)
  const out = new Uint8ClampedArray(tw * th * 4)
  for (let y = 0; y < th; y++) {
    const sy = Math.min(src.height - 1, Math.floor(((y + 0.5) * src.height) / th))
    for (let x = 0; x < tw; x++) {
      const sx = Math.min(src.width - 1, Math.floor(((x + 0.5) * src.width) / tw))
      const si = 4 * (sy * src.width + sx),
        di = 4 * (y * tw + x)
      out[di] = src.data[si]
      out[di + 1] = src.data[si + 1]
      out[di + 2] = src.data[si + 2]
      out[di + 3] = src.data[si + 3]
    }
  }
  return out
}

export function buildTriptych(ref: Raster, actual: Raster, heatmap: Raster): Raster {
  const W = ref.width,
    H = ref.height
  const actualScaled = resample(actual, W, H)
  const gap = 2
  const horizontal = W <= H * 1.2
  const tw = horizontal ? W * 3 + gap * 2 : W
  const th = horizontal ? H : H * 3 + gap * 2
  const data = new Uint8ClampedArray(tw * th * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 20
    data[i + 1] = 28
    data[i + 2] = 40
    data[i + 3] = 255
  }
  const panels = [ref.data, actualScaled, heatmap.data]
  for (let p = 0; p < 3; p++) {
    const ox = horizontal ? p * (W + gap) : 0
    const oy = horizontal ? 0 : p * (H + gap)
    const src = panels[p]
    for (let y = 0; y < H; y++) {
      const srcStart = 4 * y * W
      const dstStart = 4 * ((oy + y) * tw + ox)
      data.set(src.subarray(srcStart, srcStart + 4 * W), dstStart)
    }
  }
  return { width: tw, height: th, data }
}
