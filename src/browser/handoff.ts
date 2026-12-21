import type { Raster, Plan, Finding, Report, Box, Fit } from '../shared/types.js'
export function handoff(
  actual: Raster,
  ref: Raster | null,
  plan: Plan,
  rows: Finding[],
  scan: Report | null,
) {
  const lines = [
    '# Visual QA handoff',
    '',
    'Coordinates are pixels from the top left. Boxes use x, y, width, height.',
    'Render ' + actual.width + ' x ' + actual.height,
  ]
  if (ref && scan) {
    lines.push(
      'Reference ' + ref.width + ' x ' + ref.height,
      'Frame: ' +
        scan.status +
        ', mean ' +
        scan.mean +
        '%, peak ' +
        scan.peak +
        '%, aspect error ' +
        scan.aspect +
        '%.',
    )
    for (const r of scan.regions)
      lines.push('- Reference [' + r.box + '] / render [' + r.actual + '] / ' + r.error + '%')
  }
  function mark(label: string, img: Raster, box: Box, shape?: Fit) {
    const [x, y, w, h] = box
    const cx = shape?.cx ?? x + w / 2,
      cy = shape?.cy ?? y + h / 2
    const width = shape?.width ?? w,
      height = shape?.height ?? h
    lines.push(
      '- ' +
        label +
        ' ' +
        width.toFixed(1) +
        ' x ' +
        height.toFixed(1) +
        ' at center (' +
        cx.toFixed(1) +
        ', ' +
        cy.toFixed(1) +
        '), relative center (' +
        ((100 * cx) / img.width).toFixed(2) +
        '%, ' +
        ((100 * cy) / img.height).toFixed(2) +
        '%), aspect ' +
        (width / height).toFixed(3),
    )
  }
  rows.forEach((r, i) => {
    lines.push(
      '',
      '## ' + r.name,
      '',
      r.kind + ' ' + r.status + ' ' + r.value + '% (limit ' + r.limit + '%)',
    )
    if (r.note) lines.push(r.note)
    if (ref) mark('Reference', ref, plan.checks[i].box, r.reference)
    mark('Render', actual, r.box, r.shape)
    if (r.shape)
      lines.push('- Check the outer seat and inner control separately for nonuniform scaling.')
  })
  return lines.join('\n')
}
