import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { fixture } from '../src/core/fixture.js'
import { capture, captureBatch, resolveChromiumPath } from '../src/cli/capture.js'
import { decode, saveImage } from '../src/cli/images.js'
import { runSuite } from '../src/cli/suite.js'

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
      #ok{width:48px;height:48px}
      #clip{display:block;width:40px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    </style></head><body>
      <div id="host">
        <button id="tiny">x</button>
        <button id="ok">OK</button>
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
    selectors: ['#host', '#ok', '#val'],
  })
  assert.ok(snap)
  assert.deepEqual(snap.elements['#host'].pseudoAfter, [260, 10, 100, 100])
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
    if (req.url === '/clean') {
      res.end(`<!doctype html><html><head><style>
        body{margin:0;background:#181230;color:#fff}
        #back{opacity:0;pointer-events:none}
        #back button{width:16px;height:16px}
        #go{width:120px;height:48px;background:#ffcd39;border:0}
      </style></head><body>
        <div id="back" inert><button id="ghostTiny">x</button></div>
        <main id="panel"><button id="go">Play</button></main>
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
  assert.equal(cleanSnap.audit.status, 'pass')
  assert.deepEqual(cleanSnap.audit.issues, [])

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
        { id: 'clean-match', url: '/clean', ready: '#go', reference: 'clean.png' },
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
  assert.equal(passSummary.status, 'pass')
  assert.equal(passSummary.items[0].mean, 0)
  const md = await fs.readFile(path.join(dir, 'only', 'summary.md'), 'utf8')
  assert.match(md, /\| clean-match \| 390x600 \| pass \| 0% \| 0% \| - \| - \| - \| pass \|/)
  const galleryHtml = await fs.readFile(path.join(dir, 'only', 'gallery.html'), 'utf8')
  assert.match(galleryHtml, /Game UI QA Suite · PASS/)
  assert.match(galleryHtml, /clean-match\/triptych\.png/)
})
