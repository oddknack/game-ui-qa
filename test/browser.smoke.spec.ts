import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { fixture } from '../src/examples/fixture.js'
import { capture, captureBatch, resolveChromiumPath } from '../src/capture/capture.js'
import { decode, saveImage } from '../src/shared/images.js'
import { runSuite } from '../src/automation/suite.js'

test('offline viewer opens, detects a stretched ring and compares two local files', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'offline-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const browser = await chromium.launch({ executablePath: resolveChromiumPath() })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1400, height: 960 } })
  page.setDefaultTimeout(5000)
  const errors: string[] = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('request', (req) => {
    if (req.url().startsWith('http')) errors.push('Unexpected network request')
  })
  await page.goto(pathToFileURL(path.resolve('dist/game-ui-qa.html')).href)
  await page.getByText('1 / 2 Pass').waitFor()
  if (process.env.UPDATE_PREVIEW)
    await page.screenshot({ path: 'docs/preview.png', fullPage: true })
  await page.click('#source')
  assert.match(await page.innerText('#count'), /2 \/ 2/)
  const target = path.join(dir, 'reference.png'),
    render = path.join(dir, 'actual.png')
  await saveImage(target, fixture(false))
  await saveImage(render, fixture(true))
  await page.setInputFiles('#pairInput', [target, render])
  await page.locator('#automatic .fail').waitFor()
  for (const kind of ['contour', 'font-weight', 'highlight']) {
    await page.click('#new')
    await page.selectOption('#kind', kind)
    for (const [i, value] of ['320', '35', '330', '350'].entries())
      await page.locator('#coords input').nth(i).fill(value)
    await page.click('#apply')
    await page.locator('#results .result').last().waitFor()
    assert.equal(await page.innerText('#message'), '')
  }
  assert.match(await page.innerText('#results'), /reference edges/i)
  assert.match(await page.innerText('#results'), /stroke estimate|ink contrast|rendered lettering/i)
  assert.match(await page.innerText('#results'), /highlight/i)
  await page.click('#strict')
  await page.click('[data-mode=mix]')
  await page.setInputFiles('#picker', target)
  await page.locator('#automatic .pass').waitFor()
  await page.setViewportSize({ width: 375, height: 667 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 375)
  assert.equal(await page.innerText('#message'), '')
  assert.deepEqual(errors, [])
})
test('capture waits for ready selector and refuses to overwrite', async (t) => {
  const server = createServer((_, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end('<main id="ready">Local render</main>')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.close()
  })
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'web-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port
  const output = path.join(dir, 'capture.png')
  await capture(url, 390, 844, output, '#ready')
  const img = await decode(output)
  assert.deepEqual([img.width, img.height], [390, 844])
  await assert.rejects(capture(url, 390, 844, output), /EEXIST/)
  await capture(url, 390, 844, output, '#ready', { overwrite: true, dpr: 2 })
  const img2x = await decode(output)
  assert.deepEqual([img2x.width, img2x.height], [780, 1688])
  await assert.rejects(capture('https://example.com', 390, 844, output), /localhost/)
})
test('capture supports localStorage, DOM audit, pseudo-element boxes and multi-viewport batching', async (t) => {
  const server = createServer((_, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end(`<!doctype html><html><head><style>
      body{margin:0}
      #host{position:relative;width:390px;height:120px}
      #host::after{content:"";position:absolute;left:260px;top:10px;width:100px;height:100px;border-radius:50%;background:#d8a348}
      #tiny{width:30px;height:30px}
      #ok{width:48px;height:48px;font:700 14px/18px sans-serif;letter-spacing:1px;-webkit-text-stroke:0.5px red}
      #clip{display:block;width:40px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    </style></head><body>
      <div style="height:40px;overflow:hidden;position:relative">
        <div id="gone" style="position:absolute;top:50px;width:20px;height:20px"></div>
        <div id="half" style="position:absolute;top:30px;width:20px;height:20px"></div>
        <div id="inactive" hidden class="shared"></div>
      </div>
      <div id="host">
        <button id="tiny">x</button>
        <button class="shared" id="ok">OK</button>
        <span id="clip">Very long overflowing localized string</span>
        <b id="val"></b>
      </div>
      <script>document.getElementById('val').textContent = localStorage.getItem('lang') || 'none'</script>
    </body></html>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.close()
  })
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'batch-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port
  const domOut = path.join(dir, 'dom.json')
  const snap = await capture(url, 390, 844, path.join(dir, 'one.png'), '#val', {
    localStorage: { lang: 'zh' },
    waitMs: 20,
    domOut,
    selectors: [
      '#host',
      '#ok',
      '#val',
      '#gone',
      '#half',
      'div#half',
      '#inactive',
      '#missing',
      '.shared',
    ],
    minVisible: 0.95,
  })
  assert.ok(snap)
  assert.deepEqual(snap.elements['#host'].pseudoAfter, [260, 50, 100, 100])
  assert.equal(snap.elements['#gone'].visible, false)
  assert.equal(snap.elements['#half'].intersectionRatio, 0.5)
  assert.equal(snap.elements['#ok'].intersectionRatio, 1)
  assert.deepEqual(snap.elements['.shared'].box, snap.elements['#ok'].box)
  assert.deepEqual(snap.elements['#ok'].typography, {
    fontSize: '14px',
    fontFamily: 'sans-serif',
    fontWeight: '700',
    letterSpacing: '1px',
    lineHeight: '18px',
    webkitTextStrokeWidth: '0.5px',
  })
  assert.deepEqual(
    snap.audit.issues.filter((i) => i.kind === 'clipped').map((i) => i.selector),
    ['#gone', '#half', 'div#half', '#inactive', '#missing'],
  )
  assert.equal(snap.audit.status, 'fail')
  assert.ok(snap.audit.issues.some((i) => i.kind === 'touch-target' && i.selector === '#tiny'))
  assert.ok(snap.audit.issues.some((i) => i.kind === 'text-overflow' && i.selector === '#clip'))
  const batch = await captureBatch(
    url,
    [
      [390, 844],
      [375, 667],
    ],
    path.join(dir, 'multi'),
    '#ok',
    { writeDom: true },
  )
  assert.equal(batch.length, 2)
  assert.deepEqual((await decode(batch[1].file)).width, 375)
})
test('capture ignores inert/opacity-0 ancestors, flags broken images, records console errors and supports suite manifests', async (t) => {
  const server = createServer((req, res) => {
    if (req.url === '/broken.png') {
      res.statusCode = 404
      res.end('not found')
      return
    }
    res.setHeader('Content-Type', 'text/html')
    if (req.url === '/bands') {
      res.end(
        '<style>body{margin:0 33.25px;background:navy}main{height:100vh;background:orange}</style><main></main>',
      )
      return
    }
    if (req.url === '/scroll') {
      res.end(`<!doctype html><html><head><style>
        html,body{margin:0;height:100%;overflow:hidden;background:#181230}
        #list{height:300px;width:360px;overflow-y:auto;padding:8px}
        .item{display:block;width:320px;height:80px;margin-bottom:16px}
      </style></head><body>
        <div id="list">
          <button class="item" id="i1">1</button>
          <button class="item" id="i2">2</button>
          <button class="item" id="i3">3</button>
          <button class="item" id="i4">4</button>
          <button class="item" id="i5">5</button>
        </div>
      </body></html>`)
      return
    }
    if (req.url === '/clipped') {
      res.end(`<!doctype html><html><head><style>
        html,body{margin:0;height:100%;overflow:hidden;background:#181230}
        #off{position:fixed;top:720px;left:20px;width:160px;height:48px}
      </style></head><body><button id="off">Off</button></body></html>`)
      return
    }
    if (req.url === '/wide') {
      res.end(`<!doctype html><style>body{margin:0}</style>
        <div style="overflow:clip"><div id="clipped" style="width:424px;height:20px"></div></div>
        <main inert style="opacity:0"><button id="save" style="width:424px">Save</button></main>
        <aside id="fixed" style="position:fixed;left:0;width:424px">Overlay</aside>`)
      return
    }
    if (req.url === '/clean') {
      res.end(`<!doctype html><html><head><style>
        body{margin:0;background:#181230;color:#fff}
        #back{opacity:0;pointer-events:none}
        #back button{width:16px;height:16px}
        #go{width:120px;height:48px;background:#ffcd39;border:0}
      </style></head><body>
        <div id="back" inert><button id="ghostTiny">x</button></div>
        <main id="panel"><button id="go">Play</button></main>
        <div style="display:grid;grid-template-columns:1fr 1fr">
          <button style="height:48px">A</button><button>B</button>
          <button style="height:48px">C</button><span id="decoration" aria-hidden="true">Version</span>
        </div>
      </body></html>`)
      return
    }
    res.end(`<!doctype html><html><head><style>
      body{margin:0;background:#181230}
      #btn{width:48px;height:48px}
      #badImg{width:64px;height:64px;display:block}
    </style></head><body>
      <button id="btn" onclick="this.hidden=true">Hide</button>
      <img id="badImg" src="/broken.png" alt="broken" />
      <script>console.error('synthetic console boom')</script>
    </body></html>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.close()
  })
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'suite-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const baseUrl = 'http://127.0.0.1:' + address.port

  // 1. Inert / opacity-0 tiny button must NOT cause false touch-target audit failure.
  const cleanPng = path.join(dir, 'clean.png')
  const cleanSnap = await capture(baseUrl + '/clean', 390, 600, cleanPng, '#go', {
    domOut: path.join(dir, 'clean.dom.json'),
  })
  assert.ok(cleanSnap)
  assert.equal(cleanSnap.elements['#decoration'].visible, true)
  assert.equal(cleanSnap.elements['#ghostTiny'].visible, false)
  assert.equal(cleanSnap.audit.status, 'pass')
  assert.deepEqual(cleanSnap.audit.issues, [])

  const wide = await capture(baseUrl + '/wide', 390, 600, path.join(dir, 'wide.png'), '#fixed', {
    domOut: path.join(dir, 'wide.dom.json'),
  })
  const overflow = wide?.audit.issues.find((issue) => issue.kind === 'viewport-overflow')
  assert.ok(overflow)
  assert.match(overflow.detail, /#save \(inert: main\) at 424px/)
  assert.doesNotMatch(overflow.detail, /#fixed|#clipped/)

  // 1b. Off-fold buttons inside overflow-y:auto scroller pass audit, while truly clipped off-viewport buttons still fail.
  const scrollSnap = await capture(
    baseUrl + '/scroll',
    390,
    600,
    path.join(dir, 'scroll.png'),
    '#i1',
    {
      domOut: path.join(dir, 'scroll.dom.json'),
    },
  )
  assert.ok(scrollSnap)
  assert.equal(scrollSnap.audit.status, 'pass')
  assert.deepEqual(scrollSnap.audit.issues, [])

  const clippedSnap = await capture(
    baseUrl + '/clipped',
    390,
    600,
    path.join(dir, 'clipped.png'),
    '#off',
    { domOut: path.join(dir, 'clipped.dom.json') },
  )
  assert.ok(clippedSnap)
  assert.equal(clippedSnap.audit.status, 'fail')
  assert.ok(clippedSnap.audit.issues.some((i) => i.kind === 'clipped' && i.selector === '#off'))

  const bandSnap = await capture(
    baseUrl + '/bands',
    375,
    667,
    path.join(dir, 'bands.png'),
    'main',
    {
      domOut: path.join(dir, 'bands.json'),
      dpr: 2,
      auditBands: true,
    },
  )
  assert.ok(
    bandSnap?.audit.issues.some((i) => i.kind === 'viewport-bands' && i.detail.includes('33')),
  )
  // 2. Broken image and console.error are caught; click-hiding ready-selector emits helpful hint.
  const badSnap = await capture(baseUrl + '/', 390, 600, path.join(dir, 'bad.png'), '#btn', {
    domOut: path.join(dir, 'bad.dom.json'),
  })
  assert.ok(badSnap)
  assert.ok(badSnap.audit.issues.some((i) => i.kind === 'broken-image' && i.selector === '#badImg'))
  assert.ok(badSnap.errors?.some((e) => e.includes('synthetic console boom')))

  await assert.rejects(
    capture(baseUrl + '/', 390, 600, path.join(dir, 'hint.png'), '#btn', {
      clicks: ['#btn'],
      timeoutMs: 1200,
    }),
    /ready-selector.*AFTER --click/,
  )

  // 3. Multi-screen suite runs in one shared browser and writes summary.json & summary.md.
  const manifestPath = path.join(dir, 'suite.json')
  await fs.writeFile(
    manifestPath,
    JSON.stringify({
      baseUrl,
      viewport: [390, 600],
      screens: [
        {
          id: 'clean-match',
          url: '/clean',
          ready: '#go',
          reference: 'clean.png',
          selectors: ['#go'],
          minVisible: 0.95,
          seams: { minLength: 30, contrast: 5 },
        },
        { id: 'broken-page', url: '/', ready: '#btn' },
      ],
    }),
  )
  const suiteOut = path.join(dir, 'out')
  const summary = await runSuite(manifestPath, suiteOut, { overwrite: true })
  assert.equal(summary.total, 2)
  assert.equal(summary.passed, 1)
  assert.equal(summary.failed, 1)
  assert.equal(summary.status, 'fail')
  const passSummary = await runSuite(manifestPath, path.join(dir, 'only'), {
    only: ['clean-match'],
    overwrite: true,
  })
  const evidence = JSON.parse(
    await fs.readFile(path.join(dir, 'only', 'clean-match', 'report.json'), 'utf8'),
  )
  assert.equal(passSummary.items[0].seamCount, 0)
  assert.equal(evidence.seams.count, 0)
  assert.equal(evidence.audit.status, 'pass')
  assert.equal(passSummary.status, 'pass')
  assert.equal(passSummary.items[0].mean, 0)
  assert.equal(passSummary.items[0].coverage, 'frame')
  assert.equal(summary.items[1].coverage, 'no-reference')
  assert.equal(passSummary.items[0].contractId, summary.items[0].contractId)
  assert.match(passSummary.items[0].contractId!, /^[0-9a-f]{64}$/)
  const updated = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
  updated.screens[0].storage = { save: 'alternate-fixture' }
  updated.screens[0].ignore = [[0, 0, 2, 2]]
  await fs.writeFile(manifestPath, JSON.stringify(updated))
  const rerun = await runSuite(manifestPath, path.join(dir, 'alt'), { only: ['clean-match'] })
  assert.equal(rerun.items[0].coverage, 'partial')
  assert.notEqual(rerun.items[0].contractId, summary.items[0].contractId)
  assert.ok(!JSON.stringify(rerun).includes('alternate-fixture'))
  await assert.rejects(
    runSuite(manifestPath, suiteOut, { only: ['clean-match', 'unknown'] }),
    /Unknown screen/,
  )
  updated.screens[0].referenceSha256 = '0'.repeat(64)
  await fs.writeFile(manifestPath, JSON.stringify(updated))
  const drift = await runSuite(manifestPath, path.join(dir, 'drift'), { only: ['clean-match'] })
  assert.match(drift.items[0].error!, /Frozen reference/)
  delete updated.screens[0].referenceSha256
  updated.screens[0].exactSize = true
  delete updated.screens[0].seams
  updated.screens[0].viewport = [195, 300]
  await fs.writeFile(manifestPath, JSON.stringify(updated))
  const size = await runSuite(manifestPath, path.join(dir, 'size'), { only: ['clean-match'] })
  assert.ok(size.items[0].failures?.includes('dimensions'))
  updated.screens[1].id = 'CLEAN-MATCH'
  await fs.writeFile(manifestPath, JSON.stringify(updated))
  await assert.rejects(runSuite(manifestPath, suiteOut), /Duplicate output/)
  const md = await fs.readFile(path.join(dir, 'only', 'summary.md'), 'utf8')
  assert.match(md, /Seam candidates/)
  assert.match(md, /\| clean-match \| 390x600 \| pass \| 0% \| 0% \| - \| - \| - \| pass \|/)
  const galleryHtml = await fs.readFile(path.join(dir, 'only', 'gallery.html'), 'utf8')
  assert.match(galleryHtml, /Seams: <b>0/)
  assert.match(galleryHtml, /clean-match\/feedback.md/)
  assert.match(galleryHtml, /Game UI QA Suite · PASS/)
  assert.match(galleryHtml, /clean-match\/triptych\.png/)
})

test('v0.5.0 DOM audit catches text-bleed, duplicate-icon, unexpected-wrap, baked-text-leak, and press-shift', async (t) => {
  const iconSvg =
    'data:image/svg+xml,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="#ffd84a"/></svg>',
    )
  const bakedBgSvg =
    'data:image/svg+xml,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="44"><rect width="240" height="44" fill="#321828"/><text x="12" y="31" font-size="26" font-weight="900" fill="#fff4cc" stroke="#180810" stroke-width="2">BAKED TEXT 04</text></svg>',
    )
  const server = createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html')
    if (req.url === '/ok-ui') {
      res.end(`<!doctype html><html><head><style>
        body{margin:0;background:#1a1228;color:#fff;font:16px sans-serif}
        #pill{width:140px;height:40px;border:2px solid #d49b42;display:flex;align-items:center;justify-content:center}
        #cta{position:absolute;left:180px;top:240px;width:120px;height:48px;translate:-50% -50%;border:0;background:#ffcd39;color:#221;display:inline-flex;align-items:center;justify-content:center;gap:6px}
        #cta::before{content:"";width:20px;height:20px;background:url("${iconSvg}") center/contain no-repeat}
        #cta.is-pressed{transform:translateY(2px) scale(0.96)}
        @keyframes safeNudge{0%{transform:translateY(-2px)}50%{transform:translateY(-4px) scale(1.05)}100%{transform:translateY(-2px)}}
        #cta.nudge{animation:safeNudge 0.4s ease 1}
        #row{position:absolute;left:10px;top:320px;width:360px;display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
        #row button{height:48px}
      </style></head><body>
        <button id="rating" style="width:90px;height:60px"><span>3</span><span style="display:flex;gap:2px"><img width="16" height="16" src="${iconSvg}"/><img style="transform:translateY(-3px) scale(1.08)" width="16" height="16" src="${iconSvg}"/><img width="16" height="16" src="${iconSvg}"/></span></button>
        <div id="pill"><span>Seen 0 / 12</span></div>
        <button id="cta"><span>Equip</span><svg width="16" height="16" viewBox="0 0 16 16"><path d="M2 8l4 4 8-8" stroke="#221" fill="none"/></svg></button>
        <div id="row"><button>A</button><button>B</button><button>C</button><button style="grid-row:2">D</button></div>
      </body></html>`)
      return
    }
    res.end(`<!doctype html><html><head><style>
      body{margin:0;background:#1a1228;color:#fff;font:16px sans-serif}
      #narrowPill{width:64px;height:36px;border:2px solid #d49b42;display:flex;align-items:center;justify-content:center;white-space:nowrap}
      #dupBtn{margin-top:8px;width:160px;height:48px;display:inline-flex;align-items:center;justify-content:center;gap:6px}
      #dupBtn::before{content:"";width:22px;height:22px;background:url("${iconSvg}") center/contain no-repeat}
      #dupBtn img{width:22px;height:22px}
      #bakedSlot{margin-top:8px;width:240px;height:44px;background:url("${bakedBgSvg}") center/100% 100% no-repeat;display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:900}
      #wrapRow{margin-top:8px;width:360px;display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
      #wrapRow button{height:48px}
      #jumpBtn{position:absolute;left:280px;top:360px;width:96px;height:96px;transform:translate(-50%,-50%)}
      @keyframes badNudge{0%{transform:translateY(-2px)}50%{transform:translateY(-5px) scale(1.07)}100%{transform:translateY(-3px)}}
      #jumpBtn.ready{animation:badNudge 0.5s ease 1}
    </style></head><body>
      <div id="narrowPill"><span>Seen Tactics 0 / 12</span></div>
      <button id="dupBtn"><img src="${iconSvg}" alt="" /><span>Replay</span></button>
      <div id="bakedSlot">Case 01 Donut</div>
      <div id="wrapRow"><button>One</button><button>Two</button><button>Three</button><button>Four</button></div>
      <button id="overlap" style="position:absolute;top:420px;width:72px;height:50px"><span style="display:flex"><img width="16" height="16" src="${iconSvg}"/><img style="margin-left:-8px" width="16" height="16" src="${iconSvg}"/><img width="16" height="16" src="${iconSvg}"/></span></button>
      <button id="jumpBtn">Rewind</button>
    </body></html>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'v050-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const base = 'http://127.0.0.1:' + addr.port

  // Clean screen with leading ::before + trailing svg, translate:-50% -50% safe animation, and an explicitly positioned second row must pass.
  const okSnap = await capture(base + '/ok-ui', 390, 500, path.join(dir, 'ok.png'), '#cta', {
    domOut: path.join(dir, 'ok.dom.json'),
    auditBackdrop: true,
    checkPress: true,
  })
  assert.ok(okSnap)
  const forcedRow = await capture(base + '/ok-ui', 390, 500, path.join(dir, 'forced.png'), '#cta', {
    domOut: path.join(dir, 'forced.dom.json'),
    singleRowSelectors: ['#row'],
  })
  assert.ok(
    forcedRow?.audit.issues.some((i) => i.kind === 'unexpected-wrap' && i.selector === '#row'),
  )
  assert.equal(okSnap.audit.status, 'pass', JSON.stringify(okSnap.audit.issues))

  // Broken screen must trigger ALL FIVE new v0.5.0 failure kinds!
  const badSnap = await capture(base + '/bad', 390, 500, path.join(dir, 'bad.png'), '#jumpBtn', {
    domOut: path.join(dir, 'bad.dom.json'),
    auditBackdrop: true,
    checkPress: true,
  })
  assert.ok(badSnap)
  assert.equal(badSnap.audit.status, 'fail')
  const kinds = new Set(badSnap.audit.issues.map((i) => i.kind))
  assert.ok(kinds.has('text-bleed'), 'missing text-bleed: ' + JSON.stringify(badSnap.audit.issues))
  assert.ok(
    ['#dupBtn', '#overlap'].every((id) =>
      badSnap.audit.issues.some((i) => i.kind === 'duplicate-icon' && i.selector === id),
    ),
    'missing duplicate-icon: ' + JSON.stringify(badSnap.audit.issues),
  )
  assert.ok(
    kinds.has('unexpected-wrap'),
    'missing unexpected-wrap: ' + JSON.stringify(badSnap.audit.issues),
  )
  assert.ok(
    kinds.has('baked-text-leak'),
    'missing baked-text-leak: ' + JSON.stringify(badSnap.audit.issues),
  )
  assert.ok(
    kinds.has('press-shift'),
    'missing press-shift: ' + JSON.stringify(badSnap.audit.issues),
  )
})

test('capture waits for CSS backgrounds requested after a click and rejects stalled assets', async (t) => {
  const server = createServer((req, res) => {
    if (req.url === '/pending.svg') return
    if (req.url === '/tile.svg') {
      res.setHeader('Content-Type', 'image/svg+xml')
      setTimeout(
        () =>
          res.end(
            '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#00cc44"/></svg>',
          ),
        380,
      )
      return
    }
    res.setHeader('Content-Type', 'text/html')
    res.end(`<button id="go" onclick="document.body.className='loaded'">Play</button>
     <style>.loaded {background:url(/${req.url === '/stall' ? 'pending' : 'tile'}.svg)}</style>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const base = 'http://127.0.0.1:' + addr.port
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'css-paint-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'scene.png')
  await capture(base, 240, 400, file, '.loaded', { clicks: ['#go'] })
  assert.deepEqual(Array.from((await decode(file)).data.slice(-4)), [0, 204, 68, 255])
  const failed = path.join(dir, 'unfinished.png')
  await assert.rejects(
    capture(base + '/stall', 240, 400, failed, '.loaded', { clicks: ['#go'], timeoutMs: 1200 }),
    /Visual resources still loading/,
  )
  await assert.rejects(fs.access(failed), /ENOENT/)
})

test('a visible modal owns a shared layer selector even over a painted page', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'modal-layer-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end(
      '<p class="layer">Home</p><dialog><b id="top" class="layer">Modal</b></dialog><script>document.querySelector("dialog").showModal()</script>',
    )
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.close()
  })
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const snap = await capture(
    'http://127.0.0.1:' + addr.port,
    320,
    480,
    path.join(dir, 'view.png'),
    'dialog[open]',
    { domOut: path.join(dir, 'dom.json'), selectors: ['#top', '.layer'] },
  )
  assert.ok(snap?.elements['#top']?.visible)
  assert.deepEqual(snap.elements['.layer']?.box, snap.elements['#top'].box)
})

test('a frame pins time, seeded randomness, CSS, input and scaled badge measurements', async (t) => {
  const dir = await fs.mkdtemp(path.join(tmpdir(), 'pinned-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const server = createServer((_req, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end(`<style>@keyframes slide{to{left:120px}} #pill{display:inline-block;position:relative;left:0;animation:slide 1s linear infinite;padding:6px 24px;border:2px solid;transform:scale(.5);font:24px sans-serif}</style>
 <button style="width:84px;height:52px" onclick="document.body.dataset.clicked='yes'">Start</button>
 <div id="pill">Daily seed</div><output></output>
 <script>const n=Math.random();setInterval(()=>document.querySelector('output').textContent=Date.now()+' '+n,16)</script>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.close()
  })
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const run = async (seed: number, advanceMs: number, index: number) => {
    const file = path.join(dir, index + '.png')
    const snap = await capture(
      'http://127.0.0.1:' + addr.port,
      390,
      640,
      file,
      'body[data-clicked]',
      {
        frame: { epochMs: 1750000000000, seed, advanceMs, stepMs: 32, boot: '#pill' },
        clicks: ['button'],
        domOut: file + '.json',
        selectors: ['#pill'],
      },
    )
    assert.ok(snap && !snap.audit.issues.some((i) => i.kind === 'text-bleed'))
    return fs.readFile(file)
  }
  const reference = await run(42, 240, 0)
  assert.deepEqual(await run(42, 240, 1), reference)
  assert.notDeepEqual(await run(43, 240, 2), reference)
  assert.notDeepEqual(await run(42, 480, 3), reference)
  const left = async (index: number) =>
    JSON.parse(await fs.readFile(path.join(dir, index + '.png.json'), 'utf8')).elements['#pill']
      .box[0]
  assert.equal(await left(0), await left(1))
  assert.ok(Math.abs((await left(3)) - (await left(0)) - 28.8) < 1)
})
