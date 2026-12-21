import type { DomSnapshot, Options, Report, ScreenLayout } from '../shared/types.js'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  analyze,
  analyzeComponents,
  ignoreBoxesFromDom,
  resolvePlanSelectors,
} from '../measurement/regions.js'
import { renderDetailMap } from '../measurement/details.js'
import { scan } from '../comparison/scan.js'
import { buildTriptych, renderCirclesOverlay } from './overlay.js'
import { renderLayoutOverlay, validateLayout } from '../measurement/layout.js'
import { decode, decodeBuffer, saveImage } from '../shared/images.js'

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
    r.changed + ' pixels differ (' + Number(r.changedPct.toPrecision(6)) + '% of compared pixels).',
    ...(r.limits.changedPct !== undefined
      ? ['Changed pixel limit ' + r.limits.changedPct + '%.']
      : []),
    ...(r.exactSize && !r.dimensionsMatch
      ? ['Exact dimensions required. Capture at the target size.']
      : []),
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
  if (r.audit) {
    lines.push(`DOM audit: ${r.audit.status} (${r.audit.issues.length} issues).`)
    for (const issue of r.audit.issues.slice(0, 12))
      lines.push(`- ${issue.kind} at ${issue.selector}: ${issue.detail}`)
  }
  if (r.contributions?.length && r.mean > 0) {
    lines.push('Largest contributions to the frame mean (disjoint reference regions):')
    for (const row of r.contributions.filter((x) => x.framePoints > 0).slice(0, 6)) {
      const move = row.alignmentHint
      const name = row.selector ?? 'Outside layout boxes'
      lines.push(
        `- ${name}: ${row.framePoints.toFixed(3)} percentage points (${row.sharePct.toFixed(1)}% of error, local mean ${row.mean.toFixed(2)}%).`,
      )
      if (move)
        lines.push(
          `  Try moving content by (${move.actualDx}, ${move.actualDy}) render pixels. Estimated local mean ${move.alignedMean}%. Verify in a new capture.`,
        )
    }
  }
  if (r.seams) {
    const { minLength, contrast, count, findings } = r.seams
    lines.push(
      `Seam candidates: ${count} (minimum ${minLength}px, excess contrast >= ${contrast}/255).`,
    )
    if (count)
      lines.push(
        'Check layer boundaries, sprite crops and shifted straight edges in these regions:',
      )
    for (const f of findings)
      lines.push(`- ${f.axis} [${f.box.join(',')}], ${f.length}px, mean excess ${f.meanExcess}/255`)
  }
  if (r.alignmentHint) {
    const h = r.alignmentHint
    const fmt = (n: number) => (n > 0 ? '+' + n : String(n))
    lines.push(
      'Alignment hint: shift render by dx=' +
        fmt(h.actualDx) +
        'px, dy=' +
        fmt(h.actualDy) +
        'px (reference dx=' +
        fmt(h.dx) +
        'px, dy=' +
        fmt(h.dy) +
        'px) to reduce mean from ' +
        r.mean +
        '% to ' +
        h.alignedMean +
        '% (-' +
        h.improvement +
        ' pts).',
    )
  }
  if (r.exactSize && !r.dimensionsMatch) lines.push('Match the reference dimensions.')
  if (r.aspect > r.limits.aspect)
    lines.push('Check viewport, crop, and nonuniform scaling of parent layers.')
  if (r.mean > r.limits.mean || r.peak > r.limits.peak)
    for (const v of r.regions)
      lines.push('- Reference [' + v.box + '] / render [' + v.actual + '] / ' + v.error + '%')
  if (r.checks?.some((v) => v.metrics))
    lines.push(
      'See details.png in reference coordinates. Cyan: missing. Red: extra. Gray: shared signal. Highlight and ink masks are pixel views, not the aggregate scores.',
    )
  for (const v of r.checks || [])
    if (v.status !== 'pass') {
      if (v.metrics) {
        lines.push(
          `- ${v.name} (${v.kind}) ${v.status}: ${v.value}% (limit ${v.limit}%). Reference [${v.referenceBox}], render [${v.box}]. ${v.note}`,
        )
        continue
      }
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
  for (const c of r.components || [])
    if (c.status !== 'pass') {
      lines.push(
        '- Component ' +
          c.selector +
          ' fail' +
          (c.note ? ' (' + c.note + ')' : '') +
          ': mean ' +
          c.mean +
          '% (limit ' +
          c.limit +
          '%), edgeIoU ' +
          c.edgeIou +
          '%, chroma ' +
          c.chroma +
          '% box [' +
          c.actual.join(',') +
          ']',
      )
    }
  for (const lf of r.layout || [])
    if (lf.status !== 'pass') {
      lines.push(
        '- Layout ' +
          lf.id +
          ' (' +
          lf.selector +
          ') fail: ' +
          (lf.note ?? 'drift') +
          ' expected [' +
          lf.expected.join(',') +
          ']' +
          (lf.actual ? ' actual [' + lf.actual.join(',') + ']' : '') +
          ' (tol ' +
          lf.tolerance +
          'px)',
      )
    }
  return lines.join('\n') + '\n'
}
interface InspectionContext {
  dom?: DomSnapshot
  prev?: Pick<Report, 'mean' | 'peak' | 'aspect'>
  ignoreSelectors?: string[]
  ignorePad?: number
  componentSelectors?: string[]
  componentLimit?: number
  layout?: ScreenLayout
  requireAudit?: boolean
}
export async function inspect(
  target: string | Buffer,
  actual: string,
  out: string,
  options: Options = {},
  {
    dom,
    prev,
    ignoreSelectors,
    ignorePad = 2,
    componentSelectors,
    componentLimit = 12,
    layout,
    requireAudit,
  }: InspectionContext = {},
) {
  if (layout && !dom) throw Error('Layout requires a DOM snapshot')
  if (
    requireAudit &&
    (!dom?.audit ||
      !Array.isArray(dom.audit.issues) ||
      dom.audit.status !== (dom.audit.issues.length ? 'fail' : 'pass'))
  )
    throw Error('Expected a consistent DOM audit in {dom}')
  const a = typeof target === 'string' ? await decode(target) : await decodeBuffer(target),
    b = await decode(actual)
  const domIgnores = ignoreBoxesFromDom(dom, ignoreSelectors, [a.width, a.height], ignorePad)
  const scanOptions: Options = domIgnores.length
    ? { ...options, ignore: [...(options.ignore ?? []), ...domIgnores] }
    : options
  const data = new Uint8ClampedArray(a.width * a.height * 4)
  const r = scan(a, b, scanOptions, data, layout)
  if (requireAudit && dom) {
    r.audit = dom.audit
    if (dom.audit.status === 'fail') r.status = 'fail'
  }
  if (options.rules !== undefined) {
    const resolved = resolvePlanSelectors(options.rules, [b.width, b.height], dom)
    r.checks = analyze(a, b, resolved)
    if (r.checks.some((c) => c.metrics))
      await saveImage(path.join(out, 'details.png'), renderDetailMap(a, b, r.checks))
    if (r.checks.some((c) => c.status !== 'pass')) r.status = 'fail'
  }
  if (componentSelectors?.length && dom) {
    r.components = analyzeComponents(
      a,
      b,
      dom,
      componentSelectors,
      componentLimit,
      options.shift ?? 1,
    )
    if (r.components.some((c) => c.status !== 'pass')) r.status = 'fail'
  }
  if (layout && dom) {
    r.layout = validateLayout(layout, dom)
    if (r.layout.some((lf) => lf.status !== 'pass')) r.status = 'fail'
    await saveImage(path.join(out, 'layout-overlay.png'), renderLayoutOverlay(a, layout, r.layout))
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
