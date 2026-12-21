import type { DomSnapshot, Plan, Rule } from '../src/shared/types.js'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scan, STRICT } from '../src/comparison/scan.js'
import {
  analyze,
  analyzeComponents,
  ignoreBoxesFromDom,
  resolvePlanSelectors,
} from '../src/measurement/regions.js'
import { buildTriptych, renderCirclesOverlay } from '../src/reports/overlay.js'
import { backdropFindingsToIssues, detectBakedTextLeaks } from '../src/capture/backdrop.js'
import {
  validateLayoutSchema,
  buildLayoutFromDom,
  renderLayoutOverlay,
  validateLayout,
} from '../src/measurement/layout.js'
import { fixture, samplePlan } from '../src/examples/fixture.js'
import { feedback } from '../src/reports/report.js'
import { formatSuiteGalleryHtml } from '../src/reports/gallery.js'
import { formatSuiteMarkdown } from '../src/automation/suite.js'

const runCli = promisify(execFile)

test('a stretched seat can surround a perfectly round button', () => {
  const [seat, button] = analyze(null, fixture(), samplePlan())
  assert.equal(seat.status, 'fail')
  assert.ok(Math.abs(seat.value - 39.65) < 2)
  assert.equal(button.status, 'pass')
})
test('no edge evidence cannot pass as a circle', () => {
  const blank = fixture()
  blank.data.fill(0)
  assert.equal(analyze(null, blank, samplePlan())[0].status, 'review')
})
test('invalid plan, option and region fail closed', () => {
  const a = fixture(),
    plan = samplePlan()
  assert.throws(() => analyze(null, a, { ...plan, checks: [] }))
  // Exercise an invalid key arriving from an untyped JSON options file.
  assert.throws(() => scan(a, a, JSON.parse('{"limits":{"peaks":3}}')), /Unknown limit/)
  assert.throws(() => scan(a, a, { tile: 0 }))
  plan.checks[0].box = [-1, 2, 3, 4]
  assert.throws(() => analyze(null, a, plan))
})
test('a small change can exceed the local limit without exceeding the global limit', () => {
  const a = fixture(),
    b = fixture()
  for (let y = 0; y < 35; y++) b.data.fill(255, y * 720 * 4, (y * 720 + 35) * 4)
  const r = scan(a, b)
  assert.equal(r.status, 'fail')
  assert.ok(r.mean < 2)
  assert.deepEqual(r.regions[0].box, [0, 0, 35, 35])
})
test('strict mode checks even a single changed channel', () => {
  const a = fixture(),
    b = fixture()
  b.data[0]++
  const r = scan(a, b, STRICT)
  assert.equal(r.changed, 1)
  assert.equal(r.status, 'fail')
  assert.equal(scan(a, a, STRICT).status, 'pass')
})
test('ignore invisible colors and detect alpha changes', () => {
  const a = fixture(),
    b = fixture()
  a.data[3] = b.data[3] = 0
  b.data[0] = 0
  assert.equal(scan(a, b, STRICT).status, 'pass')
  b.data[3] = 255
  assert.equal(scan(a, b, STRICT).status, 'fail')
  const check: Rule = { kind: 'pixels', name: 'alpha', box: [0, 0, 1, 1], limit: 0 }
  assert.equal(analyze(a, b, { size: [720, 420], checks: [check] })[0].status, 'fail')
})
test('uniform resizing differs from aspect distortion', () => {
  const blank = (width: number, height: number) => ({
    width,
    height,
    data: new Uint8Array(width * height * 4),
  })
  const a = blank(10, 10),
    b = blank(20, 20)
  assert.equal(scan(a, b).status, 'pass')
  assert.equal(scan(a, b, STRICT).status, 'fail')
  assert.equal(scan(a, blank(20, 10)).aspect, 100)
  const check: Rule = {
    kind: 'scale',
    name: 'ratio',
    box: [0, 0, 10, 10],
    actual: [0, 0, 12, 10],
    limit: 5,
  }
  assert.equal(analyze(a, b, { size: [10, 10], checks: [check] })[0].value, 20)
})
test('roi and ignore masks exclude dynamic playfield or text regions cleanly', () => {
  const a = fixture(false),
    b = fixture(false)
  // Paint a large dynamic change inside [20, 20, 120, 80] and outside bottom ROI
  for (let y = 20; y < 100; y++) b.data.fill(255, (y * 720 + 20) * 4, (y * 720 + 140) * 4)
  assert.equal(scan(a, b).status, 'fail')
  // Ignore box silences the dynamic region
  const masked = scan(a, b, { ignore: [[20, 20, 120, 80]] })
  assert.equal(masked.status, 'pass')
  assert.equal(masked.mean, 0)
  assert.equal(masked.masked, 120 * 80)
  // ROI covering only the untouched bottom band also passes
  const bottom = scan(a, b, { roi: [0, 200, 720, 220] })
  assert.equal(bottom.status, 'pass')
  assert.equal(bottom.mean, 0)
  assert.throws(() => scan(a, b, { roi: [0, 0, 10, 10], ignore: [[0, 0, 10, 10]] }), /masked/)
})
test('shift tolerance absorbs 1px subpixel shifts while catching larger offsets', () => {
  const make = (x0: number) => {
    const data = new Uint8Array(60 * 60 * 4)
    for (let i = 0; i < data.length; i += 4) data[i + 3] = 255
    for (let y = 10; y < 50; y++) {
      const i = (y * 60 + x0) * 4
      data[i] = data[i + 1] = data[i + 2] = 240
    }
    return { width: 60, height: 60, data }
  }
  const ref = make(20),
    shift1 = make(21),
    shift3 = make(23)
  assert.equal(scan(ref, shift1, { limits: { mean: 0, peak: 0, aspect: 0 } }).status, 'fail')
  assert.equal(
    scan(ref, shift1, { shift: 1, limits: { mean: 0, peak: 0, aspect: 0 } }).status,
    'pass',
  )
  assert.equal(
    scan(ref, shift3, { shift: 1, limits: { mean: 0, peak: 0, aspect: 0 } }).status,
    'fail',
  )
})
test('color-vector edge fitting passes a top-lit shaded colored button on a matched-luma deck', () => {
  const w = 160,
    h = 160
  const data = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      const d = Math.hypot(x - 80, y - 80)
      if (d <= 44) {
        // Purple 2.5D dome: top rim brighter than deck, bottom shaded darker than deck, strong hue contrast
        const shade = (80 - y) / 44
        data[i] = Math.max(0, Math.min(255, Math.round(78 + shade * 42)))
        data[i + 1] = Math.max(0, Math.min(255, Math.round(62 + shade * 34)))
        data[i + 2] = Math.max(0, Math.min(255, Math.round(186 + shade * 38)))
      } else {
        // Mid-grey mauve metallic chassis (~same luminance as button midtone!)
        data[i] = 102
        data[i + 1] = 86
        data[i + 2] = 98
      }
      data[i + 3] = 255
    }
  const img = { width: w, height: h, data }
  const rule: Rule = {
    name: 'Shaded purple button',
    kind: 'circle',
    box: [36, 36, 88, 88],
    limit: 5,
  }
  const [res] = analyze(null, img, { size: [w, h], checks: [rule] })
  assert.equal(res.status, 'pass')
  assert.ok(res.value < 3)
  assert.ok((res.shape?.coverage ?? 0) >= 85)
  assert.equal(res.shape?.quadrants?.length, 4)
})
test('concentric check passes aligned rings and fails off-center inner ring', () => {
  const make = (innerDx: number) => {
    const w = 240,
      h = 240
    const data = new Uint8Array(w * h * 4)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        const dOut = Math.hypot(x - 120, y - 120)
        const dIn = Math.hypot(x - (120 + innerDx), y - 120)
        const c = dIn <= 46 ? [60, 224, 196] : dOut <= 82 ? [216, 168, 72] : [24, 18, 36]
        data[i] = c[0]
        data[i + 1] = c[1]
        data[i + 2] = c[2]
        data[i + 3] = 255
      }
    return { width: w, height: h, data }
  }
  const plan: Plan = {
    size: [240, 240],
    checks: [
      {
        name: 'Turret concentricity',
        kind: 'concentric',
        box: [38, 38, 164, 164],
        inner: [74, 74, 92, 92],
        limit: 4,
      },
    ],
  }
  const [ok] = analyze(null, make(0), plan)
  assert.equal(ok.status, 'pass')
  assert.ok((ok.offsetPx ?? 99) < 2)
  const [bad] = analyze(null, make(14), {
    size: [240, 240],
    checks: [{ ...plan.checks[0], actualInner: [88, 74, 92, 92] }],
  })
  assert.equal(bad.status, 'fail')
  assert.ok((bad.offsetPx ?? 0) > 10)
})
test('resolvePlanSelectors maps DOM boxes and pseudo-elements, and overlay builders render cleanly', () => {
  const dom: DomSnapshot = {
    url: 'http://127.0.0.1:4180/',
    viewport: [390, 852],
    dpr: 1,
    elements: {
      footer: {
        selector: 'footer',
        box: [0, 700, 390, 152],
        visible: true,
        overflowX: false,
        overflowY: false,
        pseudoAfter: [258, 661, 130, 130],
      },
      '#save': {
        selector: '#save',
        box: [272, 675, 102, 102],
        visible: true,
        overflowX: false,
        overflowY: false,
      },
    },
    audit: { status: 'pass', minTarget: 44, horizontalOverflow: false, issues: [] },
  }
  const plan: Plan = {
    size: [390, 852],
    checks: [
      {
        name: 'Turret & rewind',
        kind: 'concentric',
        box: [0, 0, 130, 130],
        inner: [0, 0, 102, 102],
        selector: 'footer',
        pseudo: '::after',
        innerSelector: '#save',
        limit: 5,
      },
    ],
  }
  const resolved = resolvePlanSelectors(plan, [390, 852], dom)
  assert.deepEqual(resolved.checks[0].actual, [258, 661, 130, 130])
  assert.deepEqual(resolved.checks[0].actualInner, [272, 675, 102, 102])
  const a = fixture(false),
    b = fixture(true)
  const heat = new Uint8ClampedArray(a.width * a.height * 4)
  scan(a, b, {}, heat)
  const trip = buildTriptych(a, b, { ...a, data: heat })
  // 720 > 420 * 1.2 -> vertical 3-stack
  assert.deepEqual([trip.width, trip.height], [720, 420 * 3 + 4])
  const overlay = renderCirclesOverlay(b, analyze(null, b, samplePlan()))
  assert.deepEqual([overlay.width, overlay.height], [b.width, b.height])
})
test('alignSearch detects vertical/horizontal translation offsets and formats feedback', () => {
  const W = 200,
    H = 200
  const make = (ox: number, oy: number) => {
    const data = new Uint8ClampedArray(W * H * 4)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = 4 * (y * W + x)
        const inBox = x >= 40 + ox && x < 140 + ox && y >= 40 + oy && y < 120 + oy
        data[i] = inBox ? 245 : 22
        data[i + 1] = inBox ? 196 : 16
        data[i + 2] = inBox ? 64 : 44
        data[i + 3] = 255
      }
    return { width: W, height: H, data }
  }
  const ref = make(0, 0)
  const shifted = make(6, 18)
  const rep = scan(ref, shifted, { alignSearch: 32 })
  assert.equal(rep.status, 'fail')
  assert.ok(rep.alignmentHint, 'expected alignmentHint for shifted render')
  assert.equal(rep.alignmentHint.dx, -6)
  assert.equal(rep.alignmentHint.dy, -18)
  assert.equal(rep.alignmentHint.actualDx, -6)
  assert.equal(rep.alignmentHint.actualDy, -18)
  assert.ok(rep.alignmentHint.alignedMean < 0.2)
  assert.ok(rep.alignmentHint.improvement > 5)
  const md = feedback(rep)
  assert.match(md, /Alignment hint: shift render by dx=-6px, dy=-18px/)
  assert.throws(() => scan(ref, shifted, { alignSearch: 100 }), /alignSearch/)
})
test('ignoreBoxesFromDom maps visible DOM rects to reference space with padding and clamping', () => {
  const dom: DomSnapshot = {
    url: 'http://127.0.0.1:4180/',
    viewport: [390, 845],
    dpr: 1,
    elements: {
      '#clock': {
        selector: '#clock',
        box: [170, 40, 50, 26],
        visible: true,
        overflowX: false,
        overflowY: false,
      },
      '#hidden': {
        selector: '#hidden',
        box: [0, 0, 100, 100],
        visible: false,
        overflowX: false,
        overflowY: false,
      },
    },
    audit: { status: 'pass', minTarget: 44, horizontalOverflow: false, issues: [] },
  }
  const boxes = ignoreBoxesFromDom(dom, ['#clock', '#hidden', '#missing'], [780, 1690], 2)
  assert.equal(boxes.length, 1)
  assert.deepEqual(boxes[0], [336, 76, 108, 60])
})
test('formatSuiteMarkdown renders scorecard table and --version prints package version', async () => {
  const md = formatSuiteMarkdown({
    status: 'fail',
    total: 2,
    passed: 1,
    failed: 1,
    durationMs: 420,
    items: [
      {
        id: 'home',
        viewport: [390, 845],
        status: 'pass',
        auditStatus: 'pass',
        mean: 0.4,
        peak: 2.1,
      },
      {
        id: 'settings',
        viewport: [390, 845],
        status: 'fail',
        auditStatus: 'pass',
        mean: 11.2,
        peak: 38.4,
        alignmentHint: {
          dx: 0,
          dy: -32,
          actualDx: 0,
          actualDy: -20,
          alignedMean: 4.1,
          improvement: 7.1,
        },
        checksPassed: 1,
        checksTotal: 2,
      },
    ],
  })
  assert.match(md, /# Visual QA Suite: fail/)
  assert.match(
    md,
    /\| settings \| 390x845 \| pass \| 11.2% \| 38.4% \| dx=0, dy=-20 \(->4.1%\) \| - \| 1\/2 \| fail \|/,
  )
  const { stdout } = await runCli(process.execPath, ['dist/cli/index.js', '--version'])
  assert.match(stdout.trim(), /^\d+\.\d+\.\d+$/)
})
test('analyzeComponents catches wrong small icons and mismatched border shapes missed by global mean', () => {
  const W = 200,
    H = 200
  const make = (iconBlue: boolean) => {
    const data = new Uint8ClampedArray(W * H * 4)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = 4 * (y * W + x)
        let r = 24,
          g = 18,
          b = 42
        if (x >= 20 && x < 44 && y >= 20 && y < 44) {
          if (iconBlue) {
            r = 35
            g = 120
            b = 240
          } else {
            r = 250
            g = 192
            b = 42
          }
        }
        data[i] = r
        data[i + 1] = g
        data[i + 2] = b
        data[i + 3] = 255
      }
    return { width: W, height: H, data }
  }
  const ref = make(false),
    bad = make(true)
  const globalReport = scan(ref, bad, { shift: 1 })
  assert.ok(globalReport.mean < 1.5, 'small wrong icon is diluted by global mean')
  const dom: DomSnapshot = {
    url: 'http://127.0.0.1:4180/',
    viewport: [200, 200],
    dpr: 1,
    elements: {
      '#icon': {
        selector: '#icon',
        box: [20, 20, 24, 24],
        visible: true,
        overflowX: false,
        overflowY: false,
      },
    },
    audit: { status: 'pass', minTarget: 44, horizontalOverflow: false, issues: [] },
  }
  const [comp] = analyzeComponents(ref, bad, dom, ['#icon'], 10, 1)
  assert.equal(comp.status, 'fail')
  assert.ok(comp.mean > 40)
  assert.ok(comp.chroma > 40)
  const [ok] = analyzeComponents(ref, ref, dom, ['#icon'], 10, 1)
  assert.equal(ok.status, 'pass')
  assert.equal(ok.mean, 0)
  assert.equal(ok.edgeIou, 100)
})
test('analyzeComponents handles out-of-bounds and partially clipped DOM boxes without crashing', () => {
  const W = 200,
    H = 200
  const img = { width: W, height: H, data: new Uint8ClampedArray(W * H * 4).fill(180) }
  const dom: DomSnapshot = {
    url: 'http://127.0.0.1:4180/',
    viewport: [200, 200],
    dpr: 1,
    elements: {
      '#below': {
        selector: '#below',
        box: [20, 420, 120, 60],
        visible: true,
        overflowX: false,
        overflowY: false,
      },
      '#left': {
        selector: '#left',
        box: [-160, 40, 100, 50],
        visible: true,
        overflowX: false,
        overflowY: false,
      },
      '#partial': {
        selector: '#partial',
        box: [160, 160, 80, 80],
        visible: true,
        overflowX: false,
        overflowY: false,
      },
    },
    audit: { status: 'pass', minTarget: 44, horizontalOverflow: false, issues: [] },
  }
  const findings = analyzeComponents(img, img, dom, ['#below', '#left', '#partial'], 10, 1)
  assert.equal(findings.length, 3)
  assert.equal(findings[0].status, 'fail')
  assert.equal(findings[0].note, 'out-of-bounds')
  assert.equal(findings[0].mean, 100)
  assert.equal(findings[1].status, 'fail')
  assert.equal(findings[1].note, 'out-of-bounds')
  assert.equal(findings[2].status, 'pass')
  assert.equal(findings[2].mean, 0)
  assert.deepEqual(findings[2].box, [160, 160, 40, 40])
})
test('formatSuiteGalleryHtml emits escaped offline HTML gallery with filters and relative image links', () => {
  const html = formatSuiteGalleryHtml(
    {
      status: 'fail',
      total: 2,
      passed: 1,
      failed: 1,
      durationMs: 420,
      items: [
        {
          id: 'home',
          viewport: [390, 845],
          status: 'pass',
          auditStatus: 'pass',
          mean: 1.82,
          peak: 15.2,
          componentsPassed: 7,
          componentsTotal: 7,
          renderFile: '/tmp/out/home/render.png',
          triptychFile: '/tmp/out/home/triptych.png',
        },
        {
          id: 'bad<tag>',
          viewport: [390, 845],
          status: 'fail',
          auditStatus: 'fail',
          auditIssues: 1,
          error: 'boom <script>',
          renderFile: '/tmp/out/bad/render.png',
        },
      ],
    },
    '/tmp/out',
  )
  assert.match(html, /home\/triptych\.png/)
  assert.match(html, /bad\/render\.png/)
  assert.match(html, /bad&lt;tag&gt;/)
  assert.ok(!html.includes('boom <script>'))
  assert.match(html, /data-filter="fail"/)
})
test('detectBakedTextLeaks ignores smooth gradients and flags sharp baked letter strokes', () => {
  const W = 240,
    H = 120
  const data = new Uint8Array(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4
      data[i] = Math.round(60 + (y / H) * 40)
      data[i + 1] = Math.round(28 + (x / W) * 16)
      data[i + 2] = 48
      data[i + 3] = 255
    }
  }
  for (let y = 74; y <= 96; y++) {
    for (let x = 30; x <= 190; x++) {
      const stripe = (x - 30) % 10
      const i = (y * W + x) * 4
      if (stripe < 3) {
        data[i] = 255
        data[i + 1] = 240
        data[i + 2] = 190
      } else if (stripe < 5) {
        data[i] = 18
        data[i + 1] = 8
        data[i + 2] = 12
      }
    }
  }
  const raster = { width: W, height: H, data }
  const leaks = detectBakedTextLeaks(
    raster,
    [
      { selector: '#cleanSlot', text: 'Clean Title', box: [20, 14, 180, 34] },
      { selector: '#leakedSlot', text: 'Overlapping Copy', box: [20, 68, 180, 34] },
    ],
    1,
  )
  assert.equal(leaks.length, 1)
  assert.equal(leaks[0].selector, '#leakedSlot')
  assert.ok(leaks[0].sharpFraction >= 0.065)
  assert.ok(leaks[0].medianCrossings >= 6)
  const issues = backdropFindingsToIssues(leaks)
  assert.equal(issues[0].kind, 'baked-text-leak')
})
test('buildLayoutFromDom, validateLayout, and renderLayoutOverlay enforce design-space geometry contracts', () => {
  const dom: DomSnapshot = {
    url: 'http://127.0.0.1:4180/',
    viewport: [390, 845],
    dpr: 2,
    elements: {
      '#cta': {
        selector: '#cta',
        box: [15, 650, 360, 72],
        visible: true,
        overflowX: false,
        overflowY: false,
      },
      '#pill': {
        selector: '#pill',
        box: [290, 22, 90, 39],
        visible: true,
        overflowX: false,
        overflowY: false,
      },
    },
    audit: { status: 'pass', minTarget: 44, horizontalOverflow: false, issues: [] },
  }
  const layout = buildLayoutFromDom('sample', [640, 1387], dom, { tolerancePx: 4 })
  assert.equal(layout.elements.length, 2)
  const exact = validateLayout(layout, dom)
  assert.ok(exact.every((f) => f.status === 'pass' && f.maxError <= 1))

  const locked = validateLayoutSchema({
    ...layout,
    elements: [{ ...layout.elements[0], typography: { fontWeight: '700' } }],
  })
  assert.match(validateLayout(locked, dom)[0].note!, /no evidence/)
  const badge = dom.elements[layout.elements[0].selector]
  badge.typography = {
    fontSize: '14px',
    fontFamily: 'sans-serif',
    fontWeight: '700',
    letterSpacing: '1px',
    lineHeight: '18px',
    webkitTextStrokeWidth: '0.5px',
  }
  assert.equal(validateLayout(locked, dom)[0].status, 'pass')
  badge.typography.fontWeight = '400'
  assert.match(validateLayout(locked, dom)[0].note!, /fontWeight expected 700 but observed 400/)
  assert.throws(
    () =>
      validateLayoutSchema({
        ...layout,
        elements: [{ ...layout.elements[0], typography: { weight: 400 } }],
      }),
    /Invalid typography/,
  )

  // Shift #cta down by 12 design px -> must fail with drift note
  const shiftedDom: DomSnapshot = {
    ...dom,
    elements: {
      ...dom.elements,
      '#cta': { ...dom.elements['#cta'], box: [15, 658, 360, 72] },
    },
  }
  const drifted = validateLayout(layout, shiftedDom)
  const ctaFinding = drifted.find((f) => f.selector === '#cta')
  assert.ok(ctaFinding && ctaFinding.status === 'fail' && ctaFinding.maxError > 10)
  assert.match(ctaFinding.note ?? '', /drift/)

  const baseImg = fixture(false)
  const overlay = renderLayoutOverlay(
    baseImg,
    { ...layout, designSize: [baseImg.width, baseImg.height] },
    drifted,
  )
  assert.deepEqual([overlay.width, overlay.height], [baseImg.width, baseImg.height])
})

test('reserved space catches overlap within drift tolerance and permits touching edges', () => {
  const plan = {
    id: 'touch',
    designSize: [400, 400],
    tolerancePx: 6,
    elements: [
      { id: 'tip', selector: '#tip', box: [10, 10, 120, 60], avoidOverlapWith: ['action'] },
      { id: 'action', selector: '#action', box: [110, 70, 90, 90] },
    ],
  }
  const dom: DomSnapshot = {
    url: 'http://localhost/',
    viewport: [200, 200],
    dpr: 2,
    elements: {
      '#tip': {
        selector: '#tip',
        box: [5, 5, 60, 30],
        visible: true,
        overflowX: false,
        overflowY: false,
      },
      '#action': {
        selector: '#action',
        box: [55, 35, 45, 45],
        visible: true,
        overflowX: false,
        overflowY: false,
      },
    },
    audit: { status: 'pass', minTarget: 44, horizontalOverflow: false, issues: [] },
  }
  const layout = validateLayoutSchema(plan)
  assert.ok(validateLayout(layout, dom).every((f) => f.status === 'pass'))
  dom.elements['#tip'].box[1] += 2
  const [tip, button] = validateLayout(layout, dom)
  assert.equal(tip.status, 'fail')
  assert.equal(button.status, 'pass')
  assert.match(tip.note!, /overlap with #action by 10x2 CSS px/)
  dom.elements['#action'].visible = false
  assert.equal(validateLayout(layout, dom)[1].status, 'fail')
  for (const invalid of [['missing'], ['tip'], [], ['action', 'action']]) {
    plan.elements[0].avoidOverlapWith = invalid
    assert.throws(() => validateLayoutSchema(plan), /avoidOverlapWith/)
  }
})

test('overflow is opt-in per axis and fails on missing evidence even with an exact box', () => {
  const title = { id: 'title', box: [0, 0, 80, 20], selector: '#title' }
  const plan = (noOverflow?: unknown) =>
    validateLayoutSchema({ id: 'case', designSize: [80, 20], elements: [{ ...title, noOverflow }] })
  const dom: DomSnapshot = {
    url: 'http://localhost/',
    viewport: [80, 20],
    dpr: 1,
    audit: { status: 'pass', horizontalOverflow: false, minTarget: 44, issues: [] },
    elements: {
      '#title': {
        selector: '#title',
        visible: true,
        box: [0, 0, 80, 20],
        overflowX: true,
        overflowY: false,
        overflowPx: [5, 1],
      },
    },
  }
  const check = (v?: unknown) => validateLayout(plan(v), dom)[0]
  assert.equal(check().status, 'pass')
  assert.equal(check('y').status, 'pass')
  assert.match(check('both').note!, /overflow x by 5 CSS px/)
  assert.equal(check('x').status, 'fail')
  Reflect.deleteProperty(dom.elements['#title'], 'overflowX')
  assert.match(check('x').note!, /no evidence/)
  assert.throws(() => plan('xy'), /noOverflow/)
})

test('pixel incidence uses active pixels and distinguishes low amplitude changes', () => {
  const a = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) }
  const b = { ...a, data: a.data.slice() }
  b.data[0] = 254
  const report = scan(a, b, { roi: [0, 0, 2, 1] })
  assert.equal(report.changedPct, 50)
  assert.equal(scan(a, b, { limits: { changedPct: 24 } }).status, 'fail')
  assert.equal(scan(a, b, { limits: { changedPct: 25 } }).status, 'pass')
  assert.throws(() => scan(a, b, { limits: { changedPct: 101 } }), /changedPct/)
  assert.ok(report.mean < 1)
})

test('layout accepts positive subpixel separators and rejects empty rectangles', () => {
  const rule = (height: number) =>
    validateLayoutSchema({
      id: 'scaled',
      designSize: [375, 667],
      elements: [{ id: 'rule', selector: '.rule', box: [0, 10, 330, height] }],
    })
  assert.equal(rule(0.96).elements[0]?.box[3], 0.96)
  for (const height of [0, -1]) assert.throws(() => rule(height), /Invalid box/)
})
