import type { DomSnapshot, Options, Report } from '../core/types.js'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { analyze, resolvePlanSelectors } from '../core/regions.js'
import { scan } from '../core/scan.js'
import { buildTriptych, renderCirclesOverlay } from '../core/overlay.js'
import { decode, saveImage } from './images.js'

export function feedback(r: Report, prev?: Pick<Report, 'mean' | 'peak' | 'aspect'>) {
  const lines = [
    '# Visual QA: ' + r.status,
    '',
    'Target ' +
      r.target.join(' x ') +
      ', render ' +
      r.actual.join(' x ') +
      '. All boxes are [x, y, width, height].',
    'Mean ' +
      r.mean +
      '% (limit ' +
      r.limits.mean +
      '%), peak ' +
      r.peak +
      '% (limit ' +
      r.limits.peak +
      '%), aspect ' +
      r.aspect +
      '% (limit ' +
      r.limits.aspect +
      '%).',
    r.hotCount + ' tiles exceed the peak limit. Check the images for the underlying cause.',
  ]
  if (prev) {
    const dm = +(r.mean - prev.mean).toPrecision(4)
    const dp = +(r.peak - prev.peak).toPrecision(4)
    const fmt = (n: number) => (n > 0 ? '+' + n : String(n))
    lines.push('Delta vs previous round: mean ' + fmt(dm) + '%, peak ' + fmt(dp) + '%.')
  }
  if (r.roi || r.ignore?.length || r.shift) {
    const notes: string[] = []
    if (r.roi) notes.push('roi [' + r.roi.join(',') + ']')
    if (r.ignore?.length) notes.push('ignored ' + r.ignore.length + ' box(es)')
    if (r.shift) notes.push('shift tolerance ' + r.shift + 'px')
    if (r.masked) notes.push(r.masked + ' masked px')
    lines.push('Scan mask: ' + notes.join(', ') + '.')
  }
  if (r.exactSize && !r.dimensionsMatch) lines.push('Match the reference dimensions.')
  if (r.aspect > r.limits.aspect)
    lines.push('Check viewport, crop, and nonuniform scaling of parent layers.')
  if (r.mean > r.limits.mean || r.peak > r.limits.peak)
    for (const v of r.regions)
      lines.push('- Reference [' + v.box + '] / render [' + v.actual + '] / ' + v.error + '%')
  for (const v of r.checks || [])
    if (v.status !== 'pass') {
      const extra =
        v.kind === 'concentric' && v.offsetPx !== undefined
          ? ' offset=' + v.offsetPx + 'px'
          : v.shape?.quadrants
            ? ' quadrants[N,E,S,W]=' + JSON.stringify(v.shape.quadrants)
            : ''
      lines.push(
        '- ' +
          v.name +
          ' ' +
          v.status +
          ' ' +
          v.value +
          '% (limit ' +
          v.limit +
          '%) ' +
          JSON.stringify(v.shape || v.box) +
          extra,
      )
    }
  return lines.join('\n') + '\n'
}
export async function inspect(
  target: string,
  actual: string,
  out: string,
  options: Options = {},
  dom?: DomSnapshot,
  prev?: Pick<Report, 'mean' | 'peak' | 'aspect'>,
) {
  const a = await decode(target),
    b = await decode(actual)
  const data = new Uint8ClampedArray(a.width * a.height * 4)
  const r = scan(a, b, options, data)
  if (options.rules) {
    const resolved = resolvePlanSelectors(options.rules, [b.width, b.height], dom)
    r.checks = analyze(a, b, resolved)
    if (r.checks.some((c) => c.status !== 'pass')) r.status = 'fail'
  }
  const heatmap = { ...a, data }
  await saveImage(path.join(out, 'heatmap.png'), heatmap)
  await saveImage(path.join(out, 'triptych.png'), buildTriptych(a, b, heatmap))
  if (r.checks?.some((c) => c.kind === 'circle' || c.kind === 'concentric')) {
    await saveImage(path.join(out, 'circles-overlay.png'), renderCirclesOverlay(b, r.checks))
  }
  await writeFile(path.join(out, 'report.json'), JSON.stringify(r, null, 2) + '\n')
  await writeFile(path.join(out, 'feedback.md'), feedback(r, prev))
  return r
}
