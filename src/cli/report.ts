import type { Options, Report } from '../core/types.js'
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { analyze } from '../core/regions.js'
import { scan } from '../core/scan.js'
import { decode, saveImage } from './images.js'

export function feedback(r: Report) {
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
  if (r.exactSize && !r.dimensionsMatch) lines.push('Match the reference dimensions.')
  if (r.aspect > r.limits.aspect)
    lines.push('Check viewport, crop, and nonuniform scaling of parent layers.')
  if (r.mean > r.limits.mean || r.peak > r.limits.peak)
    for (const v of r.regions)
      lines.push('- Reference [' + v.box + '] / render [' + v.actual + '] / ' + v.error + '%')
  for (const v of r.checks || [])
    if (v.status !== 'pass')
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
          JSON.stringify(v.shape || v.box),
      )
  return lines.join('\n') + '\n'
}
export async function inspect(target: string, actual: string, out: string, options: Options = {}) {
  const a = await decode(target),
    b = await decode(actual)
  const data = new Uint8ClampedArray(a.width * a.height * 4)
  const r = scan(a, b, options, data)
  if (options.rules) {
    r.checks = analyze(a, b, options.rules)
    if (r.checks.some((c) => c.status !== 'pass')) r.status = 'fail'
  }
  await saveImage(path.join(out, 'heatmap.png'), { ...a, data })
  await writeFile(path.join(out, 'report.json'), JSON.stringify(r, null, 2) + '\n')
  await writeFile(path.join(out, 'feedback.md'), feedback(r))
  return r
}
