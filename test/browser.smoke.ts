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
