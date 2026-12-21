import type { Raster, Report, Finding, Rule, RuleKind, Box, Size, Plan } from '../shared/types.js'
interface CanvasImage extends Raster {
  canvas: HTMLCanvasElement
}
type Fields = {
  view: HTMLCanvasElement
  kind: HTMLSelectElement
} & Record<'name' | 'limit' | 'strict' | 'mix' | 'picker' | 'json' | 'pairInput', HTMLInputElement>
function $<K extends string>(id: K): K extends keyof Fields ? Fields[K] : HTMLElement {
  const node = document.getElementById(id)
  if (!node) throw Error('Missing element ' + id)
  return node as K extends keyof Fields ? Fields[K] : HTMLElement
}
const button = (id: string) => document.getElementById(id) as HTMLButtonElement

import * as UIQA from '../measurement/regions.js'
import { scan } from '../comparison/scan.js'
import { fixture, samplePlan } from '../examples/fixture.js'
import { handoff } from './handoff.js'
const view = $('view'),
  ctx = view.getContext('2d')!
const colors = { fail: '#ff6b54', pass: '#3de6ba', review: '#ffc559' }
const labels = { fail: 'Fail', pass: 'Pass', review: 'Review' }
let autoResult: Report | null = null,
  actual: CanvasImage,
  ref: CanvasImage | null = null,
  plan: Plan,
  rows: Finding[] = []
let selected = -1,
  mode = 'actual',
  mapping = false,
  start: Size | null = null,
  target: string,
  delta: HTMLCanvasElement | null = null,
  whole: number | null = null
const size = (img: Raster): Size => [img.width, img.height]
const warn = (e: unknown) => ($('message').textContent = e instanceof Error ? e.message : String(e))
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text: string, cls = '') => {
  const n = document.createElement(tag)
  n.textContent = text
  n.className = cls
  return n
}
async function decode(url: string) {
  const image = new Image()
  image.src = url
  await image.decode()
  if (image.width * image.height > 16000000) throw Error('Use images up to 16 megapixels')
  const canvas = document.createElement('canvas')
  canvas.width = image.width
  canvas.height = image.height
  const c = canvas.getContext('2d')!
  c.drawImage(image, 0, 0)
  return {
    width: image.width,
    height: image.height,
    canvas,
    data: c.getImageData(0, 0, image.width, image.height).data,
  }
}
function refresh() {
  delta = null
  whole = null
  autoResult = null
  rows = []
  $('automatic').replaceChildren()
  if (ref) {
    delta = document.createElement('canvas')
    delta.width = ref.width
    delta.height = ref.height
    const c = delta.getContext('2d')!,
      im = c.createImageData(ref.width, ref.height)
    autoResult = scan(
      ref,
      actual,
      $('strict').checked ? { exactSize: true, limits: { mean: 0, peak: 0, aspect: 0 } } : {},
      im.data,
    )
    whole = autoResult.mean
    const r = autoResult,
      panel = $('automatic')
    panel.append(
      el('strong', 'Full frame · ' + labels[r.status], r.status),
      el(
        'p',
        (r.dimensionsMatch ? '' : 'Different dimensions · ') +
          'Peak ' +
          r.peak +
          '% · Aspect ' +
          r.aspect +
          '%',
        'muted',
      ),
      el('p', 'Fail ' + r.hotCount + ' tiles · x, y, width, height', 'muted'),
    )
    for (const v of r.regions.slice(0, 4))
      panel.append(el('div', v.box.join(', ') + '  ·  ' + v.error + '%', 'muted'))
    const swap = el('button', 'Swap and reset rules')
    swap.onclick = () => {
      ;[ref, actual] = [actual, ref!]
      plan = { size: size(ref), checks: [] }
      refresh()
      switchMode('diff')
    }
    panel.append(swap)
    c.putImageData(im, 0, 0)
  }
  $('whole').textContent = ref ? 'Mean error ' + whole + '% · in reference space' : ''
  $('dims').textContent =
    'Render ' + size(actual).join(' × ') + (ref ? '  / Ref ' + size(ref).join(' × ') : '')
  $('strict').disabled = !ref
  button('removeRef').disabled = !ref
  choose(-1)
  switchMode(ref ? 'ref' : 'actual')
  run()
}
function demo(key: string) {
  const distorted = key === 'stretched'
  const pattern = fixture(distorted)
  const canvas = document.createElement('canvas')
  canvas.width = pattern.width
  canvas.height = pattern.height
  canvas
    .getContext('2d')!
    .putImageData(new ImageData(pattern.data, pattern.width, pattern.height), 0, 0)
  actual = { ...pattern, canvas }
  ref = null
  plan = samplePlan()
  if (!distorted) plan.checks[0].box = [360, 94, 232, 232]
  refresh()
  choose(0)
}
function switchMode(m: string) {
  mode = m
  mapping = false
  start = null
  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => {
    b.disabled = !ref && b.dataset.mode !== 'actual'
    b.classList.toggle('on', m === b.dataset.mode)
  })
  $('mix').disabled = m !== 'mix'
  $('tip').textContent = ref
    ? 'Draw on the reference. Overlay and heatmap use reference dimensions.'
    : 'Drag a box around a circular edge. Solid lines show the fit. The dashed line shows a true circle.'
  draw()
}
function draw() {
  const img = mode === 'actual' ? actual : ref
  if (!img) return
  view.width = img.width
  view.height = img.height
  ctx.drawImage(mode === 'diff' ? delta! : img.canvas, 0, 0)
  if (mode === 'mix') {
    ctx.globalAlpha = $('mix').valueAsNumber / 100
    ctx.drawImage(actual.canvas, 0, 0, view.width, view.height)
    ctx.globalAlpha = 1
  }
  if (mode === 'mix' || mode === 'diff') return
  const u = Math.max(1, view.width / 900, view.height / 900)
  rows.forEach((r, i) => {
    const shape = mode === 'ref' ? r.reference : r.shape
    const b = mode === 'ref' ? plan.checks[i].box : r.box
    ctx.save()
    ctx.strokeStyle = colors[r.status]
    ctx.lineWidth = (i === selected ? 3 : 2) * u
    if (shape) {
      const { cx, cy, width, height } = shape
      ctx.beginPath()
      ctx.ellipse(cx, cy, width / 2, height / 2, 0, 0, Math.PI * 2)
      ctx.stroke()
      if (shape.distortion > r.limit) {
        ctx.strokeStyle = '#fff'
        ctx.lineWidth = 1.4 * u
        ctx.setLineDash([5 * u, 4 * u])
        ctx.beginPath()
        ctx.arc(cx, cy, Math.min(width, height) / 2, 0, Math.PI * 2)
        ctx.stroke()
      }
    } else ctx.strokeRect(...b)
    ctx.font = 'bold ' + Math.round(14 * u) + 'px sans-serif'
    const txt =
      i + 1 + '  ' + (shape ? Math.round(shape.width) + ' × ' + Math.round(shape.height) : r.name)
    const w = ctx.measureText(txt).width + 14 * u,
      x = Math.max(0, Math.min(b[0] + b[2] / 2 - w / 2, view.width - w)),
      y = b[1] > 27 * u ? b[1] - 27 * u : b[1]
    ctx.fillStyle = '#081213'
    ctx.fillRect(x, y, w, 23 * u)
    ctx.fillStyle = colors[r.status]
    ctx.fillText(txt, x + 7 * u, y + 16 * u)
    ctx.restore()
  })
}
function run() {
  warn('')
  rows = []
  try {
    if (plan.checks.length) rows = UIQA.analyze(ref, actual, plan)
  } catch (e) {
    warn(e)
  }
  $('results').replaceChildren()
  button('report').disabled = button('handoff').disabled = !rows.length && !autoResult
  $('count').textContent = rows.length
    ? rows.filter((r) => r.status === 'pass').length + ' / ' + rows.length + ' Pass'
    : autoResult
      ? ''
      : 'No checks'
  rows.forEach((r, i) => {
    const item = el('button', '', 'result' + (i === selected ? ' selected' : ''))
    const top = el('div', '', 'row')
    top.append(
      el('strong', i + 1 + '  ' + r.name, 'grow'),
      el('span', labels[r.status], 'pill ' + r.status),
    )
    item.append(top, el('b', r.value + '% ', r.status), el('small', ' / Limit ' + r.limit + '%'))
    if (r.note) item.append(el('div', r.note, 'muted'))
    const s = r.shape
    if (s)
      item.append(
        el('div', s.width + ' × ' + s.height + ' px · edge coverage  ' + s.coverage + '%', 'muted'),
      )
    if (r.reference)
      item.append(
        el('div', 'Reference ' + r.reference.width + ' × ' + r.reference.height + ' px', 'muted'),
      )
    item.onclick = () => choose(i)
    $('results').append(item)
  })
  draw()
}
const inputs = ['X', 'Y', 'W', 'H'].map((label) => {
  const node = el('label', label, 'muted'),
    input = el('input', '')
  input.type = 'number'
  node.append(input)
  $('coords').append(node)
  return input
})
function choose(i: number) {
  selected = i
  mapping = false
  const q = plan.checks[i]
  $('name').value = q?.name || ''
  $('limit').value = String(q?.limit ?? 5)
  $('kind').value = q?.kind || 'circle'
  inputs.forEach((n, j) => (n.value = String(q?.box[j] ?? '')))
  button('map').disabled = !q || !ref
  button('delete').disabled = !q
  Array.from($('results').children).forEach((n, j) => n.classList.toggle('selected', i === j))
  note()
  draw()
}
function note() {
  $('note').textContent = {
    circle: 'Long axis divided by short axis, minus one. Check edges below 65% coverage.',
    concentric: 'Distance between outer and inner fitted centers as a percent of outer diameter.',
    pixels: 'Mean absolute visible difference over the selected area.',
    contour:
      'Compare missing and extra edges within two reference pixels. Leave padding around the silhouette.',
    'font-weight':
      'Estimate stroke thickness. Select the same text on a plain background at matching sizes.',
    highlight:
      'Compare the strength and location of bright areas. Select the same material without lettering.',
    scale: 'Compare ratios. Remap the same component in the render.',
  }[$('kind').value as RuleKind]
}
function apply(box: Box, i: number) {
  const kind = $('kind').value as RuleKind
  if (kind !== 'circle' && !ref) return warn('Load a reference first')
  const q: Rule = {
    ...(i >= 0 && plan.checks[i].kind === kind ? plan.checks[i] : {}),
    name: $('name').value.trim() || 'Region ' + (plan.checks.length + 1),
    kind,
    limit: $('limit').valueAsNumber,
    box,
  }
  if (i >= 0 && plan.checks[i].actual) q.actual = plan.checks[i].actual
  try {
    UIQA.analyze(ref, actual, { size: plan.size, checks: [q] })
    if (i < 0) i = plan.checks.length
    plan.checks[i] = q
    run()
    choose(i)
  } catch (e) {
    warn(e)
  }
}
function point(e: PointerEvent): Size {
  const b = view.getBoundingClientRect()
  return [
    Math.max(0, Math.min(view.width, Math.round(((e.clientX - b.left) * view.width) / b.width))),
    Math.max(0, Math.min(view.height, Math.round(((e.clientY - b.top) * view.height) / b.height))),
  ]
}
function rect(e: PointerEvent): Box {
  if (!start) throw Error('No active selection')
  const [x, y] = point(e)
  return [
    Math.min(start[0], x),
    Math.min(start[1], y),
    Math.abs(start[0] - x),
    Math.abs(start[1] - y),
  ]
}
view.onpointerdown = (e) => {
  if (mode !== (ref && !mapping ? 'ref' : 'actual'))
    return warn('Draw on the reference or click Remap')
  view.setPointerCapture(e.pointerId)
  start = point(e)
}
view.onpointermove = (e) => {
  if (!start) return
  draw()
  ctx.strokeStyle = '#fff'
  ctx.lineWidth = 2
  ctx.strokeRect(...rect(e))
}
view.onpointercancel = () => {
  start = null
  draw()
}
view.onpointerup = (e) => {
  if (!start) return
  const box = rect(e)
  start = null
  draw()
  if (box[2] < 2 || box[3] < 2) return
  if (mapping) {
    plan.checks[selected].actual = box
    mapping = false
    switchMode('actual')
    run()
  } else {
    if (selected >= 0) {
      const k = $('kind').value,
        l = $('limit').value
      choose(-1)
      $('kind').value = k
      $('limit').value = l
    }
    apply(box, -1)
  }
}
$('apply').onclick = () => apply(inputs.map((n) => n.valueAsNumber) as Box, selected)
$('kind').onchange = note
$('new').onclick = () => {
  choose(-1)
  switchMode(ref ? 'ref' : 'actual')
}
$('map').onclick = () => {
  switchMode('actual')
  mapping = true
  $('tip').textContent = 'Draw the matching region in the render.'
}
$('delete').onclick = () => {
  plan.checks.splice(selected, 1)
  run()
  choose(-1)
}
$('clear').onclick = () => {
  plan = { size: size(ref || actual), checks: [] }
  refresh()
}
$('demo').onclick = () => demo('stretched')
$('source').onclick = () => demo('round')
$('mix').oninput = draw
document
  .querySelectorAll<HTMLButtonElement>('[data-mode]')
  .forEach((b) => (b.onclick = () => switchMode(b.dataset.mode!)))
function download(name: string, blob: Blob | null) {
  if (!blob) return warn('Could not export PNG')
  const a = el('a', '')
  a.download = name
  a.href = URL.createObjectURL(blob)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
const json = (name: string, obj: unknown) =>
  download(name, new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }))
$('save').onclick = () => json('ui-rules.json', plan)
$('report').onclick = () =>
  json('ui-report.json', {
    actual: size(actual),
    reference: ref && size(ref),
    whole,
    autoResult,
    rows,
  })
$('png').onclick = () => view.toBlob((b) => download('ui-' + mode + '.png', b))
$('open').onclick = () => $('json').click()
$('json').onchange = async () => {
  try {
    const p = JSON.parse(await $('json').files![0].text())
    UIQA.analyze(ref, actual, p)
    plan = p
    refresh()
  } catch (err) {
    warn(err)
  } finally {
    $('json').value = ''
  }
}
async function load(file: File | undefined, isRef: boolean) {
  if (!file) return
  const url = URL.createObjectURL(file)
  try {
    const img = await decode(url)
    if (isRef) ref = img
    else actual = img
    if (
      !plan.checks.length ||
      (!ref && size(actual).join() != plan.size.join()) ||
      (ref && size(ref).join() != plan.size.join())
    ) {
      const old = plan.checks.length
      plan = { size: size(ref || actual), checks: [] }
      refresh()
      if (old) warn('Dimensions changed. Load a matching rule set.')
    } else refresh()
  } catch (e) {
    warn(e)
  } finally {
    URL.revokeObjectURL(url)
  }
}
for (const id of ['actual', 'reference'])
  $(id).onclick = () => {
    target = id
    $('picker').click()
  }
$('picker').onchange = () => {
  load($('picker').files?.[0], target === 'reference')
  $('picker').value = ''
}
$('removeRef').onclick = () => {
  ref = null
  plan = { size: size(actual), checks: [] }
  refresh()
}
window.onpaste = (e) => load(e.clipboardData?.files[0], false)
window.ondragover = (e) => e.preventDefault()
window.ondrop = (e) => {
  e.preventDefault()
  const f = e.dataTransfer!.files
  if (f.length === 2) pair(f)
  else load(f[0], false)
}
demo('stretched')

$('handoff').onclick = () =>
  download(
    'ui-handoff.md',
    new Blob([handoff(actual, ref, plan, rows, autoResult)], { type: 'text/markdown' }),
  )
async function pair(files: FileList) {
  if (files.length !== 2) return warn('Select a reference and a render.')
  const urls = Array.from(files, (f) => URL.createObjectURL(f))
  try {
    const images = await Promise.all(urls.map(decode))
    ref = images[0]
    actual = images[1]
    plan = { size: size(ref), checks: [] }
    refresh()
    switchMode('diff')
    $('tip').textContent =
      'Reference ' +
      files[0].name +
      ' · Render ' +
      files[1].name +
      '. Brighter means more difference.'
  } catch (e) {
    warn(e)
  } finally {
    urls.forEach((u) => URL.revokeObjectURL(u))
  }
}
$('pair').onclick = () => $('pairInput').click()
$('pairInput').onchange = async () => {
  await pair($('pairInput').files!)
  $('pairInput').value = ''
}

$('strict').onchange = () => {
  const m = mode
  refresh()
  switchMode(m)
}
