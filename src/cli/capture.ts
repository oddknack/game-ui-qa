import { chromium, type Browser } from 'playwright'
import fs from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Box, DomAuditIssue, DomRectInfo, DomSnapshot, Size } from '../core/types.js'

export interface CaptureOptions {
  dpr?: number
  waitMs?: number
  timeoutMs?: number
  localStorage?: Record<string, string>
  clicks?: string[]
  overwrite?: boolean
  domOut?: string
  selectors?: string[]
  minTarget?: number
}

export interface BatchCaptureItem {
  viewport: Size
  file: string
  domFile?: string
  dom?: DomSnapshot
}

function newestPlaywrightBinary(): string | undefined {
  const roots = [
    path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'),
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright'),
  ]
  const subpaths = [
    ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell'],
    ['chrome-headless-shell-mac-x64', 'chrome-headless-shell'],
    ['chrome-headless-shell-linux64', 'chrome-headless-shell'],
    ['chrome-headless-shell-win64', 'chrome-headless-shell.exe'],
    [
      'chrome-mac-arm64',
      'Google Chrome for Testing.app',
      'Contents',
      'MacOS',
      'Google Chrome for Testing',
    ],
    ['chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'],
    ['chrome-linux', 'chrome'],
    ['chrome-linux64', 'chrome'],
    ['chrome-win', 'chrome.exe'],
  ]
  for (const root of roots) {
    if (!fs.existsSync(root)) continue
    const entries = fs
      .readdirSync(root)
      .filter((name) => name.startsWith('chromium'))
      .sort()
      .reverse()
    for (const dir of entries) {
      for (const rel of subpaths) {
        const candidate = path.join(root, dir, ...rel)
        if (fs.existsSync(candidate)) return candidate
      }
    }
  }
  return undefined
}

export function resolveChromiumPath(): string | undefined {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH
  try {
    const def = chromium.executablePath()
    if (def && fs.existsSync(def)) return undefined
  } catch {
    // Fall through to local system/cache browser discovery.
  }
  const systemCandidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  ]
  for (const candidate of systemCandidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  return newestPlaywrightBinary()
}

export function validateUrl(address: string): URL {
  const url = new URL(address)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password
  )
    throw Error('Use an HTTP preview on localhost without credentials')
  return url
}

export function validateViewport(width: number, height: number, dpr: number) {
  if (
    ![width, height].every((v) => Number.isInteger(v) && v > 0 && v <= 16000) ||
    width * height * dpr * dpr > 16000000
  )
    throw Error('Invalid viewport')
  if (!Number.isFinite(dpr) || dpr < 1 || dpr > 3) throw Error('dpr must be between 1 and 3')
}

export async function captureWithBrowser(
  browser: Browser,
  url: URL,
  width: number,
  height: number,
  file: string,
  selector: string | undefined,
  options: CaptureOptions,
): Promise<DomSnapshot | null> {
  const dpr = options.dpr ?? 1
  const waitMs = options.waitMs ?? 0
  const timeoutMs = options.timeoutMs ?? 15000
  const minTarget = options.minTarget ?? 44
  validateViewport(width, height, dpr)
  if (!Number.isFinite(waitMs) || waitMs < 0 || waitMs > 30000)
    throw Error('waitMs must be between 0 and 30000')
  if (!Number.isFinite(timeoutMs) || timeoutMs < 1000 || timeoutMs > 120000)
    throw Error('timeoutMs must be between 1000 and 120000')
  if (!Number.isFinite(minTarget) || minTarget < 16 || minTarget > 128)
    throw Error('minTarget must be between 16 and 128')

  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: dpr,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  const runtimeErrors: string[] = []
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(timeoutMs)
    page.on('pageerror', (err) => {
      if (runtimeErrors.length < 50) runtimeErrors.push('pageerror: ' + err.message)
    })
    page.on('console', (msg) => {
      if (msg.type() === 'error' && runtimeErrors.length < 50)
        runtimeErrors.push('console.error: ' + msg.text())
    })
    if (options.localStorage && Object.keys(options.localStorage).length) {
      await page.addInitScript((entries: Record<string, string>) => {
        for (const [k, v] of Object.entries(entries)) localStorage.setItem(k, v)
      }, options.localStorage)
    }
    try {
      const response = await page.goto(url.href, { waitUntil: 'load', timeout: timeoutMs })
      if (!response?.ok() || new URL(page.url()).origin !== url.origin)
        throw Error('Preview failed or redirected to a different origin')
      for (const clickSel of options.clicks ?? []) {
        const loc = page.locator(clickSel).first()
        await loc.waitFor({ state: 'visible', timeout: timeoutMs })
        await loc.click({ timeout: timeoutMs })
      }
      if (selector)
        await page.locator(selector).first().waitFor({ state: 'visible', timeout: timeoutMs })
    } catch (err) {
      const base = err instanceof Error ? err.message : String(err)
      const extras: string[] = []
      if (selector && options.clicks?.includes(selector)) {
        extras.push(
          'Hint: ready-selector (' +
            selector +
            ') is waited for AFTER --click steps; if clicking hides it, pass a selector from the destination view.',
        )
      }
      if (runtimeErrors.length) {
        extras.push('Runtime errors:\n  - ' + runtimeErrors.slice(0, 5).join('\n  - '))
      }
      throw Error(extras.length ? base + '\n' + extras.join('\n') : base)
    }
    await page.evaluate(
      async (imgBudgetMs: number) => {
        await document.fonts.ready
        const imgs = Array.from(document.querySelectorAll('img')).filter((img) => {
          const r = img.getBoundingClientRect()
          return r.width > 0.5 && r.height > 0.5
        })
        await Promise.race([
          Promise.all(
            imgs.map((img) =>
              img.complete
                ? img.decode?.().catch(() => {})
                : new Promise<void>((resolve) => {
                    img.addEventListener('load', () => resolve(), { once: true })
                    img.addEventListener('error', () => resolve(), { once: true })
                  }),
            ),
          ),
          new Promise<void>((resolve) => setTimeout(resolve, imgBudgetMs)),
        ])
      },
      Math.min(timeoutMs, 3000),
    )
    if (waitMs > 0) await page.waitForTimeout(waitMs)
    const png = await page.screenshot({ animations: 'disabled', caret: 'hide', fullPage: false })
    await writeFile(file, png, { flag: options.overwrite ? 'w' : 'wx' })

    if (!options.domOut) return null
    const snapshot = await page.evaluate(
      ({
        urlStr,
        vp,
        scale,
        selectors,
        minT,
      }: {
        urlStr: string
        vp: Size
        scale: number
        selectors: string[]
        minT: number
      }) => {
        const round1 = (n: number) => Math.round(n * 10) / 10
        const isVisible = (el: Element) => {
          if (el.closest('[inert], [hidden], [aria-hidden="true"]')) return false
          const checkVis = (
            el as Element & {
              checkVisibility?: (opts?: {
                checkOpacity?: boolean
                checkVisibilityCSS?: boolean
              }) => boolean
            }
          ).checkVisibility
          if (typeof checkVis === 'function') {
            if (!checkVis.call(el, { checkOpacity: true, checkVisibilityCSS: true })) return false
          } else {
            let cur: Element | null = el
            while (cur) {
              const cs = getComputedStyle(cur)
              if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0)
                return false
              cur = cur.parentElement
            }
          }
          const r = el.getBoundingClientRect()
          return r.width > 0.5 && r.height > 0.5
        }
        const pseudoBox = (el: Element, pseudo: '::before' | '::after'): Box | undefined => {
          const cs = getComputedStyle(el, pseudo)
          if (!cs.content || cs.content === 'none' || cs.display === 'none') return undefined
          const pw = parseFloat(cs.width),
            ph = parseFloat(cs.height)
          if (!Number.isFinite(pw) || !Number.isFinite(ph) || pw < 1 || ph < 1) return undefined
          const host = el.getBoundingClientRect()
          const left = parseFloat(cs.left),
            top = parseFloat(cs.top)
          let x = host.left + (Number.isFinite(left) ? left : 0)
          let y = host.top + (Number.isFinite(top) ? top : 0)
          if (cs.transform && cs.transform !== 'none') {
            const m = new DOMMatrix(cs.transform)
            x += m.m41
            y += m.m42
          }
          return [round1(x), round1(y), round1(pw), round1(ph)]
        }
        const describeEl = (el: Element) => {
          if (el.id) return '#' + el.id
          const tag = el.tagName.toLowerCase()
          const cls =
            typeof el.className === 'string'
              ? el.className.trim().split(/\s+/).filter(Boolean)[0]
              : ''
          return cls ? `${tag}.${cls}` : tag
        }

        const elements: Record<string, DomRectInfo> = {}
        const queryList = selectors.length
          ? selectors
          : Array.from(document.querySelectorAll('[id]')).map((el) => '#' + el.id)
        for (const sel of queryList) {
          const el = document.querySelector(sel)
          if (!el) continue
          const r = el.getBoundingClientRect()
          const info: DomRectInfo = {
            selector: sel,
            box: [round1(r.x), round1(r.y), round1(r.width), round1(r.height)],
            visible: isVisible(el),
            overflowX: el.scrollWidth > el.clientWidth + 1,
            overflowY: el.scrollHeight > el.clientHeight + 1,
          }
          const pb = pseudoBox(el, '::before')
          const pa = pseudoBox(el, '::after')
          if (pb) info.pseudoBefore = pb
          if (pa) info.pseudoAfter = pa
          elements[sel] = info
        }

        const issues: DomAuditIssue[] = []
        const horizontalOverflow = document.documentElement.scrollWidth > vp[0] + 1
        if (horizontalOverflow) {
          issues.push({
            kind: 'viewport-overflow',
            selector: 'html',
            detail: `scrollWidth ${document.documentElement.scrollWidth}px exceeds viewport ${vp[0]}px`,
          })
        }
        const inScrollAxis = (el: Element, axis: 'x' | 'y', rect: DOMRect) => {
          let cur: Element | null = el.parentElement
          while (cur && cur !== document.documentElement) {
            const cs = getComputedStyle(cur)
            if (axis === 'y') {
              const sc =
                (cs.overflowY === 'auto' || cs.overflowY === 'scroll') &&
                cur.scrollHeight > cur.clientHeight + 2
              if (sc) {
                const cr = cur.getBoundingClientRect()
                if (rect.left >= cr.left - 2 && rect.right <= cr.right + 2) return true
              }
            } else {
              const sc =
                (cs.overflowX === 'auto' || cs.overflowX === 'scroll') &&
                cur.scrollWidth > cur.clientWidth + 2
              if (sc) {
                const cr = cur.getBoundingClientRect()
                if (rect.top >= cr.top - 2 && rect.bottom <= cr.bottom + 2) return true
              }
            }
            cur = cur.parentElement
          }
          return false
        }
        for (const btn of Array.from(
          document.querySelectorAll('button, a[href], [role="button"]'),
        )) {
          if (!isVisible(btn)) continue
          if ((btn as HTMLButtonElement).disabled) continue
          const r = btn.getBoundingClientRect()
          const label = describeEl(btn)
          const box: Box = [round1(r.x), round1(r.y), round1(r.width), round1(r.height)]
          if (r.width + 0.5 < minT || r.height + 0.5 < minT) {
            issues.push({
              kind: 'touch-target',
              selector: label,
              detail: `${round1(r.width)}x${round1(r.height)}px is below ${minT}px minimum`,
              box,
            })
          }
          const outX = (r.right > vp[0] + 2 || r.left < -2) && !inScrollAxis(btn, 'x', r)
          const outY = (r.bottom > vp[1] + 2 || r.top < -2) && !inScrollAxis(btn, 'y', r)
          if (outX || outY) {
            issues.push({
              kind: 'clipped',
              selector: label,
              detail: `extends outside ${vp[0]}x${vp[1]} viewport`,
              box,
            })
          }
        }
        for (const el of Array.from(
          document.querySelectorAll('h1, h2, h3, p, span, strong, b, button, a'),
        )) {
          if (!isVisible(el)) continue
          if (el.children.length > 0 || !el.textContent?.trim()) continue
          const cs = getComputedStyle(el)
          const clippedX = cs.overflowX === 'hidden' || cs.textOverflow === 'ellipsis'
          if (clippedX && el.scrollWidth > el.clientWidth + 1.5 && el.clientWidth > 12) {
            const r = el.getBoundingClientRect()
            issues.push({
              kind: 'text-overflow',
              selector: describeEl(el),
              detail: `scrollWidth ${el.scrollWidth}px > clientWidth ${el.clientWidth}px`,
              box: [round1(r.x), round1(r.y), round1(r.width), round1(r.height)],
            })
          }
        }
        for (const img of Array.from(document.querySelectorAll('img'))) {
          if (!isVisible(img)) continue
          if (img.complete && img.naturalWidth === 0) {
            const r = img.getBoundingClientRect()
            issues.push({
              kind: 'broken-image',
              selector: describeEl(img),
              detail:
                'image failed to decode (naturalWidth === 0): ' + (img.getAttribute('src') ?? ''),
              box: [round1(r.x), round1(r.y), round1(r.width), round1(r.height)],
            })
          }
        }
        const snap: DomSnapshot = {
          url: urlStr,
          viewport: vp,
          dpr: scale,
          elements,
          audit: {
            status: issues.length === 0 ? 'pass' : 'fail',
            minTarget: minT,
            horizontalOverflow,
            issues,
          },
        }
        return snap
      },
      {
        urlStr: url.href,
        vp: [width, height] as Size,
        scale: dpr,
        selectors: options.selectors ?? [],
        minT: minTarget,
      },
    )
    if (runtimeErrors.length) snapshot.errors = runtimeErrors
    await writeFile(options.domOut, JSON.stringify(snapshot, null, 2) + '\n', {
      flag: options.overwrite ? 'w' : 'wx',
    })
    return snapshot
  } finally {
    await context.close()
  }
}

export async function capture(
  address: string,
  width: number,
  height: number,
  file: string,
  selector?: string,
  options: CaptureOptions = {},
): Promise<DomSnapshot | null> {
  const url = validateUrl(address)
  validateViewport(width, height, options.dpr ?? 1)
  const browser = await chromium.launch({ executablePath: resolveChromiumPath() })
  try {
    return await captureWithBrowser(browser, url, width, height, file, selector, options)
  } finally {
    await browser.close()
  }
}

export async function captureBatch(
  address: string,
  viewports: Size[],
  outDir: string,
  selector?: string,
  options: CaptureOptions & { writeDom?: boolean } = {},
): Promise<BatchCaptureItem[]> {
  const url = validateUrl(address)
  if (!viewports.length || viewports.length > 24)
    throw Error('viewports must contain between 1 and 24 sizes')
  for (const [w, h] of viewports) validateViewport(w, h, options.dpr ?? 1)
  await mkdir(outDir, { recursive: true })
  const browser = await chromium.launch({ executablePath: resolveChromiumPath() })
  const results: BatchCaptureItem[] = []
  try {
    for (const [w, h] of viewports) {
      const file = path.join(outDir, `capture-${w}x${h}.png`)
      const domFile = options.writeDom ? path.join(outDir, `capture-${w}x${h}.dom.json`) : undefined
      const dom = await captureWithBrowser(browser, url, w, h, file, selector, {
        ...options,
        domOut: domFile,
      })
      results.push({ viewport: [w, h], file, domFile, dom: dom ?? undefined })
    }
  } finally {
    await browser.close()
  }
  return results
}
