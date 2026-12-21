import { validateFrame } from '../capture/frame.js'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright'
import fs from 'node:fs/promises'
import path from 'node:path'
import type {
  Options,
  Plan,
  ScreenLayout,
  Size,
  SuiteItemResult,
  SuiteManifest,
  SuiteScreen,
  SuiteSummary,
} from '../shared/types.js'
import { analyze, resolvePlanSelectors } from '../measurement/regions.js'
import { renderCirclesOverlay } from '../reports/overlay.js'
import { validateLayout, validateLayoutSchema } from '../measurement/layout.js'
import {
  captureWithBrowser,
  resolveChromiumPath,
  validateUrl,
  validateViewport,
} from '../capture/capture.js'
import { decode, saveImage } from '../shared/images.js'
import { formatSuiteGalleryHtml } from '../reports/gallery.js'
import { inspect } from '../reports/report.js'

const SAFE_ID = /^[A-Za-z0-9._-]{1,80}$/

function normalizeStorage(raw?: Record<string, unknown>): Record<string, string> | undefined {
  if (!raw) return undefined
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw)) {
    out[k] = typeof v === 'string' ? v : JSON.stringify(v)
  }
  return out
}

function resolveScreenUrl(screenUrl: string, baseUrl?: string): URL {
  const full = baseUrl ? new URL(screenUrl, baseUrl).href : screenUrl
  return validateUrl(full)
}

function resolveViewports(screen: SuiteScreen, fallback?: Size): Size[] {
  const list = screen.viewports?.length
    ? screen.viewports
    : screen.viewport
      ? [screen.viewport]
      : fallback
        ? [fallback]
        : []
  if (!list.length || list.length > 24)
    throw Error('Screen ' + screen.id + ' must specify 1-24 viewports')
  return list
}

function collectSelectors(
  screen: SuiteScreen,
  plan?: Plan,
  layout?: ScreenLayout,
): string[] | undefined {
  const set = new Set<string>(screen.selectors ?? [])
  for (const s of screen.ignoreSelectors ?? []) set.add(s)
  for (const s of screen.componentSelectors ?? []) set.add(s)
  for (const el of layout?.elements ?? []) set.add(el.selector)
  for (const check of plan?.checks ?? []) {
    if (check.selector) set.add(check.selector)
    if (check.innerSelector) set.add(check.innerSelector)
  }
  return set.size ? Array.from(set) : undefined
}

function validateManifest(manifest: SuiteManifest) {
  if (!manifest || !Array.isArray(manifest.screens) || !manifest.screens.length)
    throw Error('Suite manifest must contain a non-empty screens array')
  if (manifest.screens.length > 100) throw Error('Suite manifest allows at most 100 screens')
  for (const spec of [manifest, ...manifest.screens])
    if (spec.exactSize !== undefined && typeof spec.exactSize !== 'boolean')
      throw Error('exactSize must be boolean')
  const seen = new Set<string>()
  const outputs = new Set<string>()
  for (const s of manifest.screens) {
    if (typeof s.id !== 'string' || !SAFE_ID.test(s.id) || s.id === '.' || s.id === '..')
      throw Error('Invalid screen id: ' + String(s.id))
    if (seen.has(s.id)) throw Error('Duplicate screen id: ' + s.id)
    if (s.frame !== undefined) validateFrame(s.frame)
    seen.add(s.id)
    resolveScreenUrl(s.url, manifest.baseUrl)
    const dpr = s.dpr ?? manifest.dpr ?? 1
    const sizes = resolveViewports(s, manifest.viewport)
    for (const [w, h] of sizes) {
      validateViewport(w, h, dpr)
      const slug = (sizes.length > 1 ? s.id + '-' + w + 'x' + h : s.id).toLowerCase()
      if (outputs.has(slug)) throw Error('Duplicate output directory: ' + slug)
      outputs.add(slug)
    }
  }
}

export function formatSuiteMarkdown(summary: SuiteSummary): string {
  const lines = [
    '# Visual QA Suite: ' + summary.status,
    '',
    'Screens: ' +
      summary.passed +
      '/' +
      summary.total +
      ' passed (' +
      summary.failed +
      ' failed) in ' +
      summary.durationMs +
      'ms.',
    '',
    '| Screen | Viewport | Audit | Mean | Peak | Align Hint | Components | Rules | Status |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ]
  for (const it of summary.items) {
    const vp = it.viewport.join('x')
    const audit =
      it.auditStatus === undefined
        ? '-'
        : it.auditStatus + (it.auditIssues ? ' (' + it.auditIssues + ')' : '')
    const mean = it.mean !== undefined ? it.mean + '%' : '-'
    const peak = it.peak !== undefined ? it.peak + '%' : '-'
    const fmt = (n: number) => (n > 0 ? '+' + n : String(n))
    const align = it.alignmentHint
      ? `dx=${fmt(it.alignmentHint.actualDx)}, dy=${fmt(it.alignmentHint.actualDy)} (->${it.alignmentHint.alignedMean}%)`
      : '-'
    const comps =
      it.componentsTotal !== undefined ? `${it.componentsPassed ?? 0}/${it.componentsTotal}` : '-'
    const rules = it.checksTotal !== undefined ? `${it.checksPassed ?? 0}/${it.checksTotal}` : '-'
    const st = it.error ? 'error: ' + it.error.split('\n')[0] : it.status
    lines.push(
      `| ${it.id} | ${vp} | ${audit} | ${mean} | ${peak} | ${align} | ${comps} | ${rules} | ${st} |`,
    )
  }
  const seamItems = summary.items.filter((it) => it.seamCount !== undefined)
  if (seamItems.length) {
    lines.push('', '## Seam candidates', '')
    for (const it of seamItems) lines.push(`- [${it.id}](./${it.id}/feedback.md) · ${it.seamCount}`)
  }
  return lines.join('\n') + '\n'
}

export async function runSuite(
  manifestPath: string,
  outDir: string,
  options: { only?: string[]; overwrite?: boolean } = {},
): Promise<SuiteSummary> {
  const started = Date.now()
  const rawText = await fs.readFile(manifestPath, 'utf8')
  const manifest = JSON.parse(rawText) as SuiteManifest
  validateManifest(manifest)
  const manifestDir = path.dirname(path.resolve(manifestPath))
  const onlySet = options.only?.length ? new Set(options.only) : null
  if (onlySet && [...onlySet].some((id) => !manifest.screens.some((s) => s.id === id)))
    throw Error('Unknown screen in --only filter')
  const { screens: _screens, baseUrl: _base, ...defaults } = manifest
  const screens = onlySet ? manifest.screens.filter((s) => onlySet.has(s.id)) : manifest.screens
  if (!screens.length) throw Error('No screens matched --only filter')

  await fs.mkdir(outDir, { recursive: true })
  const browser = await chromium.launch({ executablePath: resolveChromiumPath() })
  const items: SuiteItemResult[] = []

  try {
    for (const screen of screens) {
      const url = resolveScreenUrl(screen.url, manifest.baseUrl)
      const viewports = resolveViewports(screen, manifest.viewport)
      const multi = viewports.length > 1
      const plan: Plan | undefined =
        typeof screen.rules === 'string'
          ? JSON.parse(await fs.readFile(path.resolve(manifestDir, screen.rules), 'utf8'))
          : screen.rules
      if (plan !== undefined && !Array.isArray(plan?.checks)) throw Error('Invalid rules plan')
      const layout: ScreenLayout | undefined =
        typeof screen.layout === 'string'
          ? validateLayoutSchema(
              JSON.parse(await fs.readFile(path.resolve(manifestDir, screen.layout), 'utf8')),
            )
          : screen.layout
            ? validateLayoutSchema(screen.layout)
            : undefined
      if (screen.seams !== undefined && !screen.reference)
        throw Error('Seams require a reference image')
      if ((screen.minVisible !== undefined || screen.auditBands) && screen.audit === false)
        throw Error('minVisible and auditBands require audit')
      const selectors = collectSelectors(screen, plan, layout)
      const layoutSingleRows = (layout?.elements ?? [])
        .filter((e) => e.singleRow)
        .map((e) => e.selector)
      const singleRowSelectors = [...(screen.singleRowSelectors ?? []), ...layoutSingleRows]
      const doAudit = screen.audit !== false
      const refPath = screen.reference ? path.resolve(manifestDir, screen.reference) : undefined

      for (const vp of viewports) {
        const slug = multi ? `${screen.id}-${vp[0]}x${vp[1]}` : screen.id
        const itemDir = path.join(outDir, slug)
        await fs.mkdir(itemDir, { recursive: true })
        const renderFile = path.join(itemDir, 'render.png')
        const domFile = path.join(itemDir, 'dom.json')
        const item: SuiteItemResult = {
          id: slug,
          viewport: vp,
          status: 'pass',
          renderFile,
          domFile,
          reportDir: itemDir,
        }
        try {
          const ref = refPath ? await fs.readFile(refPath) : undefined
          if (
            screen.referenceSha256 !== undefined &&
            (!ref || createHash('sha256').update(ref).digest('hex') !== screen.referenceSha256)
          )
            throw Error('Frozen reference missing or changed for ' + screen.id)
          const hash = createHash('sha256')
          hash.update(
            JSON.stringify({
              version: 1,
              browser: browser.version(),
              defaults,
              screen: {
                ...screen,
                url: url.protocol + '//' + url.hostname + url.pathname + url.search + url.hash,
                reference: !!ref,
                rules: plan,
                layout,
              },
              vp,
            }),
          )
          if (ref) hash.update(ref)
          item.contractId = hash.digest('hex')
          item.coverage = !ref
            ? 'no-reference'
            : screen.roi ||
                screen.ignore?.length ||
                screen.ignoreSelectors?.length ||
                (screen.shift ?? manifest.shift)
              ? 'partial'
              : 'frame'
          const failures: string[] = []
          item.failures = failures
          const dom = await captureWithBrowser(
            browser,
            url,
            vp[0],
            vp[1],
            renderFile,
            screen.ready,
            {
              dpr: screen.dpr ?? manifest.dpr,
              waitMs: screen.waitMs ?? manifest.waitMs,
              timeoutMs: screen.timeoutMs ?? manifest.timeoutMs,
              localStorage: normalizeStorage(screen.storage),
              clicks: screen.clicks,
              frame: screen.frame,
              overwrite: options.overwrite ?? true,
              domOut: domFile,
              selectors,
              minVisible: screen.minVisible,
              minTarget: screen.minTarget ?? manifest.minTarget,
              auditBands: screen.auditBands,
              auditBackdrop: screen.auditBackdrop ?? manifest.auditBackdrop ?? Boolean(refPath),
              checkPress: screen.checkPress ?? manifest.checkPress ?? doAudit,
              pressSelectors: screen.pressSelectors,
              maxPressShift: screen.maxPressShift ?? manifest.maxPressShift,
              singleRowSelectors: singleRowSelectors.length ? singleRowSelectors : undefined,
            },
          )
          if (screen.frame) item.frame = screen.frame
          if (dom) {
            item.auditStatus = dom.audit.status
            item.auditIssues = dom.audit.issues.length
            if (dom.audit.issues.length) {
              item.auditSummary = dom.audit.issues
                .slice(0, 6)
                .map((i) => `${i.kind}@${i.selector}: ${i.detail}`)
            }
            item.runtimeErrors = dom.errors?.length ?? 0
            if (doAudit)
              for (const issue of dom.audit.issues)
                failures.push('audit:' + issue.kind + '@' + issue.selector)
            if (doAudit && dom.audit.status === 'fail') item.status = 'fail'
          }
          if (ref) {
            const scanOpts: Options = {
              exactSize: screen.exactSize ?? manifest.exactSize,
              limits: { ...manifest.limits, ...screen.limits },
              seams: screen.seams,
              roi: screen.roi,
              ignore: screen.ignore,
              shift: screen.shift ?? manifest.shift,
              alignSearch: screen.alignSearch ?? manifest.alignSearch,
              rules: plan,
            }
            const report = await inspect(ref, renderFile, itemDir, scanOpts, {
              dom: dom ?? undefined,
              ignoreSelectors: screen.ignoreSelectors,
              ignorePad: screen.ignorePad,
              componentSelectors: screen.componentSelectors,
              componentLimit: screen.componentLimit,
              layout,
              requireAudit: doAudit,
            })
            item.hotspots = report.contributions?.filter((x) => x.framePoints > 0).slice(0, 4)
            for (const f of report.layout ?? [])
              if (f.status !== 'pass') failures.push('layout:' + f.id)
            for (const f of report.components ?? [])
              if (f.status !== 'pass') failures.push('component:' + f.selector)
            for (const f of report.checks ?? [])
              if (f.status !== 'pass') failures.push(f.kind + ':' + f.name)
            item.changedPct = report.changedPct
            if (report.changedPct > (report.limits.changedPct ?? 100)) failures.push('changedPct')
            if (report.exactSize && !report.dimensionsMatch) failures.push('dimensions')
            if (report.seams?.count) failures.push('seams')
            for (const key of ['mean', 'peak', 'aspect'] as const)
              if (report[key] > report.limits[key]) failures.push(key)
            if (report.seams) item.seamCount = report.seams.count
            item.feedbackFile = path.join(itemDir, 'feedback.md')
            item.mean = report.mean
            item.peak = report.peak
            item.hotCount = report.hotCount
            item.triptychFile = path.join(itemDir, 'triptych.png')
            if (report.alignmentHint) item.alignmentHint = report.alignmentHint
            if (report.checks?.some((c) => c.metrics))
              item.detailFile = path.join(itemDir, 'details.png')
            if (report.checks?.length) {
              item.checksTotal = report.checks.length
              item.checksPassed = report.checks.filter((c) => c.status === 'pass').length
            }
            if (report.components?.length) {
              item.componentsTotal = report.components.length
              item.componentsPassed = report.components.filter((c) => c.status === 'pass').length
            }
            if (report.layout?.length) {
              item.layoutTotal = report.layout.length
              item.layoutPassed = report.layout.filter((lf) => lf.status === 'pass').length
              item.layoutOverlayFile = path.join(itemDir, 'layout-overlay.png')
            }
            if (report.status !== 'pass') item.status = 'fail'
          } else if (layout && dom) {
            const lf = validateLayout(layout, dom)
            await fs.writeFile(
              path.join(itemDir, 'layout-report.json'),
              JSON.stringify(lf, null, 2) + '\n',
            )
            for (const f of lf) if (f.status !== 'pass') failures.push('layout:' + f.id)
            item.layoutTotal = lf.length
            item.layoutPassed = lf.filter((x) => x.status === 'pass').length
            if (lf.some((x) => x.status !== 'pass')) item.status = 'fail'
          }
          if (!refPath && plan) {
            const actualImg = await decode(renderFile)
            const resolved = resolvePlanSelectors(
              plan,
              [actualImg.width, actualImg.height],
              dom ?? undefined,
            )
            const findings = analyze(null, actualImg, resolved)
            await fs.writeFile(
              path.join(itemDir, 'checks.json'),
              JSON.stringify(findings, null, 2) + '\n',
            )
            if (findings.some((c) => c.kind === 'circle' || c.kind === 'concentric')) {
              await saveImage(
                path.join(itemDir, 'circles-overlay.png'),
                renderCirclesOverlay(actualImg, findings),
              )
            }
            for (const f of findings) if (f.status !== 'pass') failures.push(f.kind + ':' + f.name)
            item.checksTotal = findings.length
            item.checksPassed = findings.filter((c) => c.status === 'pass').length
            if (findings.some((c) => c.status !== 'pass')) item.status = 'fail'
          }
        } catch (err) {
          item.status = 'error'
          item.error = err instanceof Error ? err.message : String(err)
        }
        items.push(item)
      }
    }
  } finally {
    await browser.close()
  }

  const passed = items.filter((i) => i.status === 'pass').length
  const failed = items.length - passed
  const galleryFile = path.join(outDir, 'gallery.html')
  const summary: SuiteSummary = {
    status: failed === 0 ? 'pass' : 'fail',
    total: items.length,
    passed,
    failed,
    durationMs: Date.now() - started,
    galleryFile,
    items,
  }
  await fs.writeFile(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')
  await fs.writeFile(path.join(outDir, 'summary.md'), formatSuiteMarkdown(summary))
  await fs.writeFile(galleryFile, formatSuiteGalleryHtml(summary, outDir))
  return summary
}
