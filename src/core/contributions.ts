import type { Contribution, ScreenLayout, Size } from './types.js'

// Partition the reference plane once. Small controls claim their pixels before
// their containers. The owners are spatial labels, not inferred pixel layers.
export function partition(layout: ScreenLayout, [width, height]: Size) {
  const owners = new Uint8Array(width * height)
  const [dw, dh] = layout.designSize
  if (layout.elements.length > 200) throw Error('Too many layout elements')
  const regions = layout.elements.map(({ id, selector, box }, i) => ({
    id,
    selector,
    box,
    area: box[2] * box[3],
    key: i + 1,
  }))
  const bins = Array.from({ length: regions.length + 1 }, () => ({ pixels: 0, sum: 0 }))
  const edge = (coord: number, max: number) => Math.max(0, Math.min(max, Math.ceil(coord - 0.5)))
  for (const {
    box: [x, y, w, h],
    key,
  } of [...regions].sort((a, b) => b.area - a.area)) {
    const l = edge((x * width) / dw, width),
      r = edge(((x + w) * width) / dw, width)
    const t = edge((y * height) / dh, height),
      b = edge(((y + h) * height) / dh, height)
    for (let row = t; row < b; row++) owners.fill(key, row * width + l, row * width + r)
  }
  return {
    add(index: number, error: number) {
      const bucket = bins[owners[index]]
      bucket.pixels++
      bucket.sum += error
    },
    result(active: number, total: number): Contribution[] {
      return bins
        .flatMap(({ pixels, sum }, i) => {
          if (!pixels) return []
          const e = regions[i - 1]
          return [
            {
              id: e?.id ?? null,
              selector: e?.selector ?? null,
              pixels,
              mean: sum / (pixels * 2.55),
              framePoints: sum / (active * 2.55),
              sharePct: total ? (100 * sum) / total : 0,
            },
          ]
        })
        .sort((a, b) => b.framePoints - a.framePoints)
    },
  }
}
