import { deadline, pauseAnimations, setFrameClock } from './frame.js'
import type { Frame } from '../shared/types.js'
import { chromium, type Browser, type Page, type Request } from 'playwright'
import fs from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { Box, DomAuditIssue, DomRectInfo, DomSnapshot, Size } from '../shared/types.js'
import { backdropFindingsToIssues, detectBakedTextLeaks, type TextSlotSample } from './backdrop.js'
import { detectBands } from './bands.js'
import { decodeBuffer } from '../shared/images.js'

export interface CaptureOptions {
  frame?: Frame
  dpr?: number
  waitMs?: number
  timeoutMs?: number
  localStorage?: Record<string, string>
  clicks?: string[]
  overwrite?: boolean
  domOut?: string
  selectors?: string[]
  minVisible?: number
  minTarget?: number
  auditBands?: boolean
  auditBackdrop?: boolean
  checkPress?: boolean
  pressSelectors?: string[]
  maxPressShift?: number
  singleRowSelectors?: string[]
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

// CSS images requested by a scene transition are not part of document.images.
// Track visual resources only. Polling APIs and analytics must not delay capture.
function visualAssets(page: Page, frozen = false) {
  const pending = new Set<Request>()
  page.on('request', (req) => {
    if (['image', 'font', 'stylesheet'].includes(req.resourceType())) pending.add(req)
  })
  const finish = (req: Request) => {
    pending.delete(req)
  }
  page.on('requestfinished', finish)
  page.on('requestfailed', finish)
  return async (budget: number) => {
    const deadline = Date.now() + budget
    do {
      while (pending.size && Date.now() < deadline) await page.waitForTimeout(20)
      if (pending.size)
        throw Error('Visual resources still loading at capture deadline: ' + pending.size)
      // Flush style changes that can start further background requests.
      if (frozen) {
        await page.evaluate(() => document.documentElement.getBoundingClientRect().width)
        await page.waitForTimeout(35)
      } else
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        )
    } while (pending.size)
  }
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
  if (options.auditBands && !options.domOut) throw Error('auditBands requires DOM output or audit')
  const { minVisible } = options
  if (minVisible !== undefined) {
    if (!Number.isFinite(minVisible) || minVisible <= 0 || minVisible > 1)
      throw Error('minVisible must be in (0, 1]')
    if (!options.selectors?.length || !options.domOut)
      throw Error('minVisible requires selectors and DOM output or audit')
  }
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
    ...(options.frame ? { timezoneId: 'UTC' } : {}),
    deviceScaleFactor: dpr,
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  })
  const runtimeErrors: string[] = []
  const brokenAssets: { url: string; detail: string }[] = []
  try {
    const page = await context.newPage()
    const { frame } = options
    if (frame !== undefined) await setFrameClock(page, frame)
    const waitForAssets = visualAssets(page, !!frame)
    page.setDefaultTimeout(timeoutMs)
    page.on('pageerror', (err) => {
      if (runtimeErrors.length < 50) runtimeErrors.push('pageerror: ' + err.message)
    })
    page.on('console', (msg) => {
      if (msg.type() === 'error' && runtimeErrors.length < 50)
        runtimeErrors.push('console.error: ' + msg.text())
    })
    page.on('response', (res) => {
      if (res.status() < 400 || brokenAssets.length >= 30) return
      const rtype = res.request().resourceType()
      if (['image', 'font', 'stylesheet'].includes(rtype)) {
        brokenAssets.push({
          url: res.url(),
          detail: `${rtype} returned HTTP ${res.status()}: ${res.url()}`,
        })
      }
    })
    page.on('requestfailed', (req) => {
      if (brokenAssets.length >= 30) return
      const rtype = req.resourceType()
      if (['image', 'font', 'stylesheet'].includes(rtype)) {
        brokenAssets.push({
          url: req.url(),
          detail: `${rtype} request failed (${req.failure()?.errorText ?? 'unknown'}): ${req.url()}`,
        })
      }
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
      if (frame?.boot)
        await page.locator(frame.boot).first().waitFor({ state: 'attached', timeout: timeoutMs })
      for (const clickSel of options.clicks ?? []) {
        if (frame?.stepMs) await deadline(page.clock.runFor(frame.stepMs), timeoutMs)
        const loc = page.locator(clickSel).first()
        await loc.waitFor({ state: 'visible', timeout: timeoutMs })
        await loc.click({ timeout: timeoutMs })
      }
      if (frame) {
        // Remove hover left by input steps before comparing a neutral frame.
        if (options.clicks?.length) await page.mouse.move(0, 0)
        if (waitMs) await page.waitForTimeout(waitMs)
        await waitForAssets(timeoutMs)
        if (frame.advanceMs) await deadline(page.clock.runFor(frame.advanceMs), timeoutMs)
        await deadline(pauseAnimations(page, frame.advanceMs), timeoutMs)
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
    if (!frame && waitMs > 0) await page.waitForTimeout(waitMs)
    await waitForAssets(timeoutMs)
    await deadline(
      page.evaluate(async (imgBudgetMs: number) => {
        const imgs = Array.from(document.querySelectorAll('img')).filter((img) => {
          const r = img.getBoundingClientRect()
          return r.width > 0.5 && r.height > 0.5
        })
        await Promise.race([
          Promise.all([
            document.fonts.ready,
            ...imgs.map((img) =>
              img.complete
                ? img.decode?.().catch(() => {})
                : new Promise<void>((resolve) => {
                    img.addEventListener('load', () => resolve(), { once: true })
                    img.addEventListener('error', () => resolve(), { once: true })
                  }),
            ),
          ]),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(Error('Timed out decoding visible assets')), imgBudgetMs),
          ),
        ])
      }, timeoutMs),
      timeoutMs + 100,
    )
    const png = await page.screenshot({
      animations: frame ? 'allow' : 'disabled',
      caret: 'hide',
      fullPage: false,
    })
    await writeFile(file, png, { flag: options.overwrite ? 'w' : 'wx' })

    if (!options.domOut) return null
    const evalOut = await page.evaluate(
      async ({
        requiredRatio,
        urlStr,
        vp,
        scale,
        selectors,
        minT,
        singleRowSels,
      }: {
        requiredRatio: number | undefined
        urlStr: string
        vp: Size
        scale: number
        selectors: string[]
        minT: number
        singleRowSels: string[]
      }) => {
        const round1 = (n: number) => Math.round(n * 10) / 10
        // ARIA controls the accessibility tree. Painted decoration still has
        // geometry, even when screen readers should skip it.
        const isPainted = (el: Element) => {
          if (el.closest('[hidden]')) return false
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
        const isVisible = (el: Element) =>
          !el.closest('[inert], [aria-hidden="true"]') && isPainted(el)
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

        const observed = new Map<Element, DomRectInfo[]>()
        const elements: Record<string, DomRectInfo> = {}
        const queryList = selectors.length
          ? selectors
          : Array.from(document.querySelectorAll('[id]')).map((el) => '#' + el.id)
        for (const sel of queryList) {
          // Stacked scenes may share layer names. A hidden match from the
          // previous scene must not shadow the current painted layer.
          const candidates = Array.from(document.querySelectorAll(sel))
          const el =
            candidates.find((c) => c.closest(':modal') && isPainted(c)) ??
            candidates.find(isPainted) ??
            candidates[0]
          if (!el) continue
          const r = el.getBoundingClientRect()
          const cs = getComputedStyle(el)
          const info: DomRectInfo = {
            paint: Object.fromEntries(
              [
                'width',
                'height',
                'left',
                'top',
                'transform',
                'translate',
                'scale',
                'opacity',
                'contain',
                'background-size',
                'background-position',
                'background-color',
                'background-repeat',
                'background-origin',
                'background-clip',
                'box-sizing',
                'image-rendering',
                'filter',
                'backdrop-filter',
                'object-fit',
                'object-position',
                'overflow',
                'isolation',
                'z-index',
                'mix-blend-mode',
                'will-change',
                'border-radius',
                'padding',
                'margin',
                'position',
              ].map((key) => [key, cs.getPropertyValue(key)]),
            ),
            typography: {
              fontFamily: cs.fontFamily,
              fontWeight: cs.fontWeight,
              fontSize: cs.fontSize,
              lineHeight: cs.lineHeight,
              letterSpacing: cs.letterSpacing,
              webkitTextStrokeWidth: cs.webkitTextStrokeWidth,
            },
            selector: sel,
            box: [round1(r.x), round1(r.y), round1(r.width), round1(r.height)],
            visible: isPainted(el),
            overflowPx: [
              Math.max(0, el.scrollWidth - el.clientWidth),
              Math.max(0, el.scrollHeight - el.clientHeight),
            ],
            overflowX: el.scrollWidth > el.clientWidth + 1,
            overflowY: el.scrollHeight > el.clientHeight + 1,
          }
          const pb = pseudoBox(el, '::before')
          const pa = pseudoBox(el, '::after')
          if (pb) info.pseudoBefore = pb
          if (pa) info.pseudoAfter = pa
          elements[sel] = info
          if (selectors.length && info.visible) {
            const group = observed.get(el) ?? []
            group.push(info)
            observed.set(el, group)
          }
        }

        const issues: DomAuditIssue[] = []
        const horizontalOverflow = document.documentElement.scrollWidth > vp[0] + 1
        if (horizontalOverflow) {
          // An inert or transparent layer can still widen the document. Inspect
          // layout boxes without mutating the page or changing the audit verdict.
          const width = document.documentElement.scrollWidth
          const edges = new Set<string>()
          for (const el of document.querySelectorAll('body *')) {
            const rect = el.getBoundingClientRect()
            const right = rect.right + window.scrollX
            if (rect.width <= 0 || Math.abs(right - width) > 1) continue
            if (getComputedStyle(el).position === 'fixed') continue
            let parent = el.parentElement
            while (parent && parent !== document.body) {
              if (
                getComputedStyle(parent).overflowX !== 'visible' &&
                parent.getBoundingClientRect().right + window.scrollX < right - 1
              )
                break
              parent = parent.parentElement
            }
            if (parent && parent !== document.body) continue
            const inert = el.closest('[inert]')
            const context = inert ? ` (inert: ${describeEl(inert)})` : ''
            edges.add(`${describeEl(el)}${context} at ${round1(right)}px`)
            if (edges.size === 3) break
          }
          const hint = edges.size ? `. Check right edges: ${[...edges].join(', ')}` : ''
          issues.push({
            kind: 'viewport-overflow',
            selector: 'html',
            detail: `scrollWidth ${width}px exceeds viewport ${vp[0]}px${hint}`,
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
        const getTextUnionRect = (root: Element): DOMRect | null => {
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
          let minL = Infinity,
            minT = Infinity,
            maxR = -Infinity,
            maxB = -Infinity
          let node: Node | null = walker.nextNode()
          while (node) {
            const txt = node.textContent ?? ''
            if (txt.trim().length > 0 && node.parentElement && isVisible(node.parentElement)) {
              const pcs = getComputedStyle(node.parentElement)
              if (
                parseFloat(pcs.fontSize) > 1 &&
                pcs.color !== 'rgba(0, 0, 0, 0)' &&
                pcs.clipPath !== 'inset(50%)'
              ) {
                const range = document.createRange()
                range.selectNodeContents(node)
                for (const rect of Array.from(range.getClientRects())) {
                  if (rect.width < 0.5 || rect.height < 0.5) continue
                  if (rect.left < minL) minL = rect.left
                  if (rect.top < minT) minT = rect.top
                  if (rect.right > maxR) maxR = rect.right
                  if (rect.bottom > maxB) maxB = rect.bottom
                }
              }
            }
            node = walker.nextNode()
          }
          if (!Number.isFinite(minL)) return null
          return new DOMRect(minL, minT, maxR - minL, maxB - minT)
        }

        // 1. Touch target, viewport clip, and duplicate-icon checks on visible interactive buttons
        for (const btn of Array.from(
          document.querySelectorAll('button, a[href], [role="button"]'),
        )) {
          if (!isVisible(btn)) continue
          const r = btn.getBoundingClientRect()
          const label = describeEl(btn)
          const box: Box = [round1(r.x), round1(r.y), round1(r.width), round1(r.height)]
          if (!(btn as HTMLButtonElement).disabled) {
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

          // Duplicate icon check for compact control buttons (exclude large artwork tiles/cards)
          if (r.height <= 112 || r.width / Math.max(1, r.height) >= 1.65) {
            type IconPart = { tag: string; left: number; right: number; cx: number }
            const icons: IconPart[] = []
            // A compact row of repeated stars in a nested
            // wrapper may have a slightly lifted, scaled center star.
            // Require separate silhouettes, even after transforms.
            const ratings = new Set<Element>()
            for (const group of btn.querySelectorAll('div,span')) {
              const members = Array.from(group.children)
              if (
                members.length < 3 ||
                !members.every((el) => el instanceof HTMLImageElement && isVisible(el))
              )
                continue
              const images = members as HTMLImageElement[]
              if (
                !images[0].currentSrc ||
                !images.every((el) => el.currentSrc === images[0].currentSrc)
              )
                continue
              const boxes = images
                .map((el) => el.getBoundingClientRect())
                .sort((a, b) => a.left - b.left)
              const first = boxes[0]
              if (
                boxes.every(
                  (b, i) =>
                    Math.abs(b.width - first.width) <= first.width * 0.12 &&
                    Math.abs(b.height - first.height) <= first.height * 0.12 &&
                    Math.abs(b.top - first.top) <= first.height * 0.25 &&
                    (!i ||
                      (b.left >= boxes[i - 1].right - 0.5 &&
                        b.left - boxes[i - 1].right <= first.width / 2)),
                )
              ) {
                ratings.add(group)
              }
            }
            for (const child of Array.from(btn.querySelectorAll('img, svg'))) {
              if (!isVisible(child)) continue
              if (child.parentElement && ratings.has(child.parentElement)) {
                if (child !== child.parentElement.firstElementChild) continue
                const groupBox = child.parentElement.getBoundingClientRect()
                icons.push({
                  tag: 'rating',
                  left: groupBox.left,
                  right: groupBox.right,
                  cx: groupBox.left + groupBox.width / 2,
                })
                continue
              }
              const cr = child.getBoundingClientRect()
              if (cr.width < 8 || cr.height < 8) continue
              if (cr.width >= r.width * 0.82 && cr.height >= r.height * 0.82) continue
              icons.push({
                tag: describeEl(child),
                left: cr.left,
                right: cr.right,
                cx: cr.left + cr.width / 2,
              })
            }
            for (const pseudo of ['::before', '::after'] as const) {
              const pcs = getComputedStyle(btn, pseudo)
              if (!pcs.content || pcs.content === 'none' || pcs.display === 'none') continue
              if (!pcs.backgroundImage || !pcs.backgroundImage.includes('url(')) continue
              const pw = parseFloat(pcs.width),
                ph = parseFloat(pcs.height)
              if (!Number.isFinite(pw) || !Number.isFinite(ph) || pw < 8 || ph < 8) continue
              if (pw >= r.width * 0.78 && ph >= r.height * 0.78) continue
              const cx = pseudo === '::before' ? r.left + pw / 2 + 8 : r.right - pw / 2 - 8
              icons.push({ tag: pseudo, left: cx - pw / 2, right: cx + pw / 2, cx })
            }
            if (icons.length >= 2) {
              const textRect = getTextUnionRect(btn)
              let dup = false
              if (!textRect) {
                dup = true
              } else {
                const leftIcons = icons.filter(
                  (ic) => ic.cx <= textRect.left + textRect.width * 0.5,
                )
                const rightIcons = icons.filter(
                  (ic) => ic.cx > textRect.left + textRect.width * 0.5,
                )
                if (leftIcons.length >= 2 || rightIcons.length >= 2) dup = true
              }
              if (dup) {
                issues.push({
                  kind: 'duplicate-icon',
                  selector: label,
                  detail: `renders ${icons.length} icons on the same side (${icons.map((i) => i.tag).join(' + ')})`,
                  box,
                })
              }
            }
          }
        }

        // 2. Clipped text-overflow AND unclipped text-bleed beyond framed pills/badges/buttons
        const textBleedSeen = new Set<string>()
        for (const el of Array.from(
          document.querySelectorAll('h1, h2, h3, p, span, strong, b, button, a, div'),
        )) {
          if (!isVisible(el)) continue
          const cs = getComputedStyle(el)
          const r = el.getBoundingClientRect()
          if (el.children.length === 0 && el.textContent?.trim()) {
            const clippedX = cs.overflowX === 'hidden' || cs.textOverflow === 'ellipsis'
            if (clippedX && el.scrollWidth > el.clientWidth + 1.5 && el.clientWidth > 12) {
              issues.push({
                kind: 'text-overflow',
                selector: describeEl(el),
                detail: `scrollWidth ${el.scrollWidth}px > clientWidth ${el.clientWidth}px`,
                box: [round1(r.x), round1(r.y), round1(r.width), round1(r.height)],
              })
            }
          }

          // Check framed badges, pills, tabs, and buttons for unclipped text bleeding outside box edges
          const hasFrame =
            (cs.backgroundImage && cs.backgroundImage.includes('url(')) ||
            parseFloat(cs.borderLeftWidth) >= 1 ||
            parseFloat(cs.borderRightWidth) >= 1 ||
            el.tagName === 'BUTTON' ||
            el.tagName === 'A'
          if (
            hasFrame &&
            r.width >= 24 &&
            r.height >= 16 &&
            r.width < vp[0] * 0.88 &&
            r.height < vp[1] * 0.5 &&
            cs.overflowX !== 'auto' &&
            cs.overflowX !== 'scroll' &&
            cs.overflowY !== 'auto' &&
            cs.overflowY !== 'scroll' &&
            el.textContent?.trim()
          ) {
            const tr = getTextUnionRect(el)
            if (tr) {
              const hasBgImg = Boolean(cs.backgroundImage && cs.backgroundImage.includes('url('))
              // Range and DOMRect use viewport pixels. Padding is pre-transform.
              const scaleX =
                el instanceof HTMLElement && el.offsetWidth ? r.width / el.offsetWidth : 1
              const padL = Math.min((parseFloat(cs.paddingLeft) || 0) * scaleX, r.width * 0.25)
              const padR = Math.min((parseFloat(cs.paddingRight) || 0) * scaleX, r.width * 0.25)
              const insetL = hasBgImg ? Math.max(padL, 3) : padL
              const insetR = hasBgImg ? Math.max(padR, 3) : padR
              const bleedL = r.left + insetL - tr.left
              const bleedR = tr.right - (r.right - insetR)
              const bleedT = r.top - tr.top
              const bleedB = tr.bottom - r.bottom
              const maxBleed = Math.max(bleedL, bleedR, bleedT, bleedB)
              if (maxBleed > 2) {
                const sel = describeEl(el)
                if (!textBleedSeen.has(sel)) {
                  textBleedSeen.add(sel)
                  issues.push({
                    kind: 'text-bleed',
                    selector: sel,
                    detail: `text ink extends ${round1(maxBleed)}px past safe content box of ${round1(r.width)}x${round1(r.height)}px`,
                    box: [round1(r.x), round1(r.y), round1(r.width), round1(r.height)],
                  })
                }
              }
            }
          }
        }

        // 3. Unexpected row wrapping on explicit single-row containers OR orphan-wrapped CSS Grid action bars
        const wrapSeen = new Set<Element>()
        const checkWrap = (container: Element, explicit: boolean) => {
          if (wrapSeen.has(container) || !isVisible(container)) return
          const kids = Array.from(container.children).filter(
            (c) => isVisible(c) && (c.matches('button, a[href], [role="button"]') || explicit),
          )
          if (kids.length < 2) return
          const rects = kids.map((k) => k.getBoundingClientRect())
          const minTop = Math.min(...rects.map((r) => r.top))
          const maxTop = Math.max(...rects.map((r) => r.top))
          const minH = Math.min(...rects.map((r) => r.height))
          if (maxTop - minTop <= minH * 0.45) return
          if (!explicit) {
            const cs = getComputedStyle(container)
            if (cs.display !== 'grid' && cs.display !== 'inline-grid') return
            if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') return
            const cols = cs.gridTemplateColumns
              .trim()
              .split(/\s+/)
              .filter((t) => parseFloat(t) > 0).length
            if (cols < 2) return
            // Explicitly placed lower rows are intentional. A single-row
            // contract still wins when supplied by the caller.
            const lower = kids.filter((_, i) => rects[i].top - minTop > minH * 0.45)
            if (
              lower.every((c) => {
                const row = getComputedStyle(c).gridRowStart
                return row !== 'auto' && !row.startsWith('span')
              })
            )
              return
            // A mixed grid may pair a control with a label or version cell.
            // Count all in-flow cells before diagnosing a lone action.
            const cells = Array.from(container.children).filter(
              (c) => isPainted(c) && !['absolute', 'fixed'].includes(getComputedStyle(c).position),
            )
            if (cells.length % cols === 0) return
            // Only flag orphan-wrapped action rows (e.g. 3 cols with 4 buttons leaving 1 orphan button on row 2)
            if (kids.length > cols * 2) return
          }
          wrapSeen.add(container)
          const cr = container.getBoundingClientRect()
          issues.push({
            kind: 'unexpected-wrap',
            selector: describeEl(container),
            detail: `${kids.length} items wrapped onto multiple rows (top spread ${round1(maxTop - minTop)}px)`,
            box: [round1(cr.x), round1(cr.y), round1(cr.width), round1(cr.height)],
          })
        }
        for (const sel of singleRowSels) {
          for (const el of Array.from(document.querySelectorAll(sel))) checkWrap(el, true)
        }
        for (const el of Array.from(document.querySelectorAll('div, nav, footer, section'))) {
          checkWrap(el, false)
        }

        // 4. Broken <img> elements
        for (const img of Array.from(document.querySelectorAll('img'))) {
          if (!isPainted(img) || img.closest('[inert]')) continue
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

        // 5. Collect live visible text slots for optional baked-text-leak backdrop inspection
        const textSlots: TextSlotSample[] = []
        const seenSlot = new Set<string>()
        for (const el of Array.from(
          document.querySelectorAll('h1, h2, h3, h4, p, span, strong, b, button, a, div'),
        )) {
          if (!isVisible(el)) continue
          const hasDirectText = Array.from(el.childNodes).some(
            (n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim().length >= 2,
          )
          if (!hasDirectText) continue
          const pcs = getComputedStyle(el)
          if (parseFloat(pcs.fontSize) < 11 || pcs.clipPath === 'inset(50%)') continue
          const tr = getTextUnionRect(el)
          if (!tr || tr.width < 24 || tr.height < 10) continue
          const key = `${Math.round(tr.x / 4)},${Math.round(tr.y / 4)},${Math.round(tr.width / 4)}`
          if (seenSlot.has(key)) continue
          seenSlot.add(key)
          textSlots.push({
            selector: describeEl(el),
            text: (el.textContent ?? '').trim().slice(0, 60),
            box: [round1(tr.x), round1(tr.y), round1(tr.width), round1(tr.height)],
          })
        }

        // The layout box can be entirely outside an ancestor's scrollport.
        // Use the browser's intersection geometry for explicit selectors only.
        if (observed.size) {
          await new Promise<void>((resolve, reject) => {
            const observer = new IntersectionObserver((entries) => {
              for (const entry of entries) {
                const group = observed.get(entry.target)
                if (!group) continue
                for (const info of group) {
                  info.intersectionRatio = entry.intersectionRatio
                  if (!entry.intersectionRatio) info.visible = false
                }
                observed.delete(entry.target)
              }
              if (!observed.size) {
                clearTimeout(timer)
                observer.disconnect()
                resolve()
              }
            })
            const timer = window.setTimeout(() => {
              observer.disconnect()
              reject(Error('Timed out measuring selector intersections'))
            }, 3000)
            for (const el of observed.keys()) observer.observe(el)
          })
        }
        if (requiredRatio !== undefined) {
          for (const selector of new Set(selectors)) {
            const info = elements[selector]
            const ratio = info?.intersectionRatio ?? 0
            if (ratio < requiredRatio)
              issues.push({
                kind: 'clipped',
                selector,
                box: info?.box,
                detail: !info
                  ? 'required selector missing'
                  : info.intersectionRatio === undefined
                    ? 'required selector hidden'
                    : `visible area ${round1(ratio * 100)}% below ${requiredRatio * 100}% after viewport and ancestor clipping`,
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
        return { snap, textSlots }
      },
      {
        requiredRatio: minVisible,
        urlStr: url.href,
        vp: [width, height] as Size,
        scale: dpr,
        selectors: options.selectors ?? [],
        minT: minTarget,
        singleRowSels: options.singleRowSelectors ?? [],
      },
    )
    const snapshot = evalOut.snap

    // Append broken CSS/font/image HTTP assets caught on the network layer
    for (const asset of brokenAssets) {
      if (
        !snapshot.audit.issues.some(
          (i) => i.kind === 'broken-image' && i.detail.includes(asset.url),
        )
      ) {
        snapshot.audit.issues.push({
          kind: 'broken-asset',
          selector: asset.url,
          detail: asset.detail,
        })
      }
    }

    // 6. Optional Baked-Text-Leak Backdrop Audit (hides DOM text ink and inspects underlying pixels)
    if (options.auditBackdrop && evalOut.textSlots.length > 0) {
      const styleTag = await page.addStyleTag({
        content:
          '* { color: transparent !important; -webkit-text-fill-color: transparent !important; text-shadow: none !important; -webkit-text-stroke-color: transparent !important; }',
      })
      const backdropPng = await page.screenshot({
        animations: frame ? 'allow' : 'disabled',
        caret: 'hide',
        fullPage: false,
      })
      await styleTag.evaluate((el) => (el as HTMLElement).remove()).catch(() => {})
      const backdropRaster = await decodeBuffer(backdropPng)
      const leaks = detectBakedTextLeaks(backdropRaster, evalOut.textSlots, dpr)
      snapshot.audit.issues.push(...backdropFindingsToIssues(leaks))
    }

    // 7. Optional Interactive Press & Keyframe Motion Shift Audit (catches transform-clobbering teleport bugs)
    if (options.checkPress) {
      const maxShift = options.maxPressShift ?? 12
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      const pressIssues = await page.evaluate(
        ({
          pressSels,
          limit,
          vp,
        }: {
          pressSels: string[]
          limit: number
          vp: Size
        }): DomAuditIssue[] => {
          const round1 = (n: number) => Math.round(n * 10) / 10
          const describeEl = (el: Element) => {
            if (el.id) return '#' + el.id
            const tag = el.tagName.toLowerCase()
            const cls =
              typeof el.className === 'string'
                ? el.className.trim().split(/\s+/).filter(Boolean)[0]
                : ''
            return cls ? `${tag}.${cls}` : tag
          }
          const isVisible = (el: Element) => {
            if (el.closest('[inert], [hidden], [aria-hidden="true"]')) return false
            const cs = getComputedStyle(el)
            if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0)
              return false
            const r = el.getBoundingClientRect()
            return r.width > 0.5 && r.height > 0.5
          }
          // Gather keyframe animations referenced in rules targeting a button
          const rulesByKey = new Map<string, Set<string>>()
          const keyframeNames = new Set<string>()
          const collectRules = (list: CSSRuleList) => {
            for (const rule of Array.from(list)) {
              if (rule instanceof CSSKeyframesRule) {
                keyframeNames.add(rule.name)
              } else if (rule instanceof CSSImportRule) {
                try {
                  if (rule.styleSheet?.cssRules) collectRules(rule.styleSheet.cssRules)
                } catch {
                  // Ignore cross-origin imported sheets.
                }
              } else if (rule instanceof CSSStyleRule) {
                const animName = rule.style.animationName || rule.style.animation
                if (animName && animName !== 'none') {
                  const idMatches = rule.selectorText.match(/#[A-Za-z0-9_-]+/g) ?? []
                  const names = animName
                    .split(',')
                    .map((part) => part.trim().split(/\s+/)[0])
                    .filter((n) => n && n !== 'none')
                  for (const idTok of idMatches) {
                    let set = rulesByKey.get(idTok)
                    if (!set) {
                      set = new Set<string>()
                      rulesByKey.set(idTok, set)
                    }
                    for (const n of names) set.add(n)
                  }
                }
                if (rule.cssRules?.length) collectRules(rule.cssRules)
              } else if ('cssRules' in rule && (rule as CSSGroupingRule).cssRules) {
                collectRules((rule as CSSGroupingRule).cssRules)
              }
            }
          }
          for (const sheet of Array.from(document.styleSheets)) {
            try {
              if (sheet.cssRules) collectRules(sheet.cssRules)
            } catch {
              // Ignore cross-origin sheets.
            }
          }

          const targets = pressSels.length
            ? pressSels
                .map((s) => document.querySelector(s))
                .filter((e): e is Element => Boolean(e))
            : Array.from(document.querySelectorAll('button, [role="button"]')).slice(0, 24)
          const found: DomAuditIssue[] = []
          for (const el of targets) {
            if (!isVisible(el)) continue
            const isDisabled = Boolean((el as HTMLButtonElement).disabled)
            const r0 = el.getBoundingClientRect()
            const cx0 = r0.left + r0.width / 2
            const cy0 = r0.top + r0.height / 2
            const sel = describeEl(el)
            const htmlEl = el as HTMLElement

            // (a) Check .is-pressed state shift on enabled buttons
            if (!isDisabled) {
              const hadPressed = el.classList.contains('is-pressed')
              el.classList.add('is-pressed')
              const r1 = el.getBoundingClientRect()
              if (!hadPressed) el.classList.remove('is-pressed')
              const shiftP = Math.hypot(r1.left + r1.width / 2 - cx0, r1.top + r1.height / 2 - cy0)
              if (shiftP > limit) {
                found.push({
                  kind: 'press-shift',
                  selector: sel,
                  detail: `.is-pressed shifted button center by ${round1(shiftP)}px (limit ${limit}px)`,
                  box: [round1(r1.x), round1(r1.y), round1(r1.width), round1(r1.height)],
                })
                continue
              }
            }

            // (b) Check referenced @keyframes animations paused at mid-cycle (38%),
            // including buttons that start disabled (e.g. HUD rewind before first move).
            const anims = el.id ? Array.from(rulesByKey.get('#' + el.id) ?? []) : []
            for (const anim of anims) {
              if (!keyframeNames.has(anim)) continue
              const prevAnim = htmlEl.style.animation
              htmlEl.style.animation = `${anim} 1s linear -0.38s 1 paused both`
              const ra = el.getBoundingClientRect()
              htmlEl.style.animation = prevAnim
              const shiftA = Math.hypot(ra.left + ra.width / 2 - cx0, ra.top + ra.height / 2 - cy0)
              const newlyOut =
                (ra.right > vp[0] + 2 && r0.right <= vp[0] + 2) ||
                (ra.bottom > vp[1] + 2 && r0.bottom <= vp[1] + 2)
              if (shiftA > limit || newlyOut) {
                found.push({
                  kind: 'press-shift',
                  selector: sel,
                  detail: `@keyframes ${anim} shifted button center by ${round1(shiftA)}px (limit ${limit}px)`,
                  box: [round1(ra.x), round1(ra.y), round1(ra.width), round1(ra.height)],
                })
                break
              }
            }
          }
          return found
        },
        {
          pressSels: options.pressSelectors ?? [],
          limit: maxShift,
          vp: [width, height] as Size,
        },
      )
      snapshot.audit.issues.push(...pressIssues)
    }

    if (options.auditBands) {
      for (const { axis, thickness } of detectBands(await decodeBuffer(png))) {
        snapshot.audit.issues.push({
          kind: 'viewport-bands',
          selector: 'html',
          detail: `paired ${axis} margins about ${+(thickness / dpr).toFixed(1)} CSS px each with abrupt inner edges. Check background coverage and sizing containers.`,
        })
      }
    }
    snapshot.audit.status = snapshot.audit.issues.length === 0 ? 'pass' : 'fail'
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
