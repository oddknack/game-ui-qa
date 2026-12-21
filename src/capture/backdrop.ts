import type { Box, DomAuditIssue, Raster } from '../shared/types.js'

export interface TextSlotSample {
  selector: string
  text: string
  box: Box
}

export interface BackdropLeakFinding {
  selector: string
  box: Box
  sharpFraction: number
  medianCrossings: number
}

function lumaAt(data: Uint8Array | Uint8ClampedArray, w: number, x: number, y: number): number {
  const p = (y * w + x) * 4
  return 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]
}

/**
 * Inspects a text-hidden backdrop capture inside live DOM text slots.
 * Baked-in reference lettering produces dense sharp high-contrast edges and
 * repeated dark/bright alternating stroke crossings across the horizontal midline,
 * whereas clean ribbons, panels, and smooth gradients produce low gradients and 0-2 crossings.
 */
export function detectBakedTextLeaks(
  backdrop: Raster,
  slots: TextSlotSample[],
  dpr = 1,
  options: {
    minSharpFraction?: number
    minCrossings?: number
    gradThreshold?: number
    stepThreshold?: number
  } = {},
): BackdropLeakFinding[] {
  const minSharp = options.minSharpFraction ?? 0.065
  const minCrossings = options.minCrossings ?? 6
  const gradThresh = options.gradThreshold ?? 58
  const stepThresh = options.stepThreshold ?? 46
  const findings: BackdropLeakFinding[] = []
  const { width: W, height: H, data } = backdrop

  for (const slot of slots) {
    const cleanText = slot.text.replace(/\s+/g, '')
    if (cleanText.length < 2) continue
    const [bx, by, bw, bh] = slot.box
    if (bw < 22 || bh < 10) continue

    const pad = Math.max(2, Math.round(dpr * 2))
    const x0 = Math.max(1, Math.floor(bx * dpr) + pad)
    const y0 = Math.max(1, Math.floor(by * dpr) + pad)
    const x1 = Math.min(W - 2, Math.ceil((bx + bw) * dpr) - pad)
    const y1 = Math.min(H - 2, Math.ceil((by + bh) * dpr) - pad)
    const rw = x1 - x0
    const rh = y1 - y0
    if (rw < 14 || rh < 6) continue

    let sharp = 0
    let total = 0
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const gx = Math.abs(lumaAt(data, W, x + 1, y) - lumaAt(data, W, x - 1, y))
        const gy = Math.abs(lumaAt(data, W, x, y + 1) - lumaAt(data, W, x, y - 1))
        if (Math.max(gx, gy) >= gradThresh) sharp++
        total++
      }
    }
    const sharpFraction = total > 0 ? sharp / total : 0
    if (sharpFraction < minSharp) continue

    const step = Math.max(1, Math.round(dpr * 2))
    const scanYs = [0.28, 0.4, 0.5, 0.6, 0.72].map((f) =>
      Math.max(y0, Math.min(y1, Math.round(y0 + rh * f))),
    )
    const crossingCounts: number[] = []
    for (const sy of scanYs) {
      let lastSign = 0
      let crossings = 0
      for (let x = x0; x + step <= x1; x += step) {
        const diff = lumaAt(data, W, x + step, sy) - lumaAt(data, W, x, sy)
        if (Math.abs(diff) < stepThresh) continue
        const sign = diff > 0 ? 1 : -1
        if (lastSign !== 0 && sign !== lastSign) crossings++
        lastSign = sign
      }
      crossingCounts.push(crossings)
    }
    crossingCounts.sort((a, b) => a - b)
    const medianCrossings = crossingCounts[Math.floor(crossingCounts.length / 2)] ?? 0
    if (medianCrossings >= minCrossings) {
      findings.push({
        selector: slot.selector,
        box: slot.box,
        sharpFraction: Math.round(sharpFraction * 1000) / 1000,
        medianCrossings,
      })
    }
  }
  return findings
}

export function backdropFindingsToIssues(findings: BackdropLeakFinding[]): DomAuditIssue[] {
  return findings.map((f) => ({
    kind: 'baked-text-leak',
    selector: f.selector,
    detail: `background under live text retains baked strokes (${Math.round(f.sharpFraction * 100)}% sharp edges, ${f.medianCrossings} horizontal crossings)`,
    box: f.box,
  }))
}
