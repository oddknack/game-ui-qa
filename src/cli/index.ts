#!/usr/bin/env bun
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { inspect, feedback } from '../reports/report.js'
import { analyze, resolvePlanSelectors } from '../measurement/regions.js'
import { STRICT } from '../comparison/scan.js'
import { renderCirclesOverlay } from '../reports/overlay.js'
import {
  buildLayoutFromDom,
  renderLayoutOverlay,
  validateLayoutSchema,
} from '../measurement/layout.js'
import type { Box, DomSnapshot, Options, ScreenLayout, Size } from '../shared/types.js'
import { decode, saveImage } from '../shared/images.js'
import { loop } from '../automation/loop.js'
import { capture, captureBatch, type CaptureOptions } from '../capture/capture.js'
import { formatTriage, triage } from '../reports/triage.js'
import { formatSuiteMarkdown, runSuite } from '../automation/suite.js'

const help = `game-ui-qa
  scan <reference> <render> <directory> [--strict | options.json]
       [--roi x,y,w,h] [--ignore x,y,w,h] [--ignore-selectors s1,s2] [--ignore-pad px]
       [--rules rules.json] [--check-selectors s1,s2] [--component-limit pct] [--layout screen.layout.json]
       [--seams minLength,contrast] [--shift 0..2] [--align-search 0..64] [--dom dom.json] [--overwrite]
  init-layout <reference> <dom.json> <out.layout.json>
              [--overlay out.png] [--id name] [--tolerance px] [--selectors s1,s2] [--overwrite]
  check <rules.json> <render> [reference] [--dom dom.json] [--overlay out.png]
  capture <local-url> <width> <height> <out.png> [ready-selector]
          [--storage json-or-file] [--click selector] [--wait-ms n] [--timeout-ms n] [--dpr 1..3]
          [--dom-out file.json] [--selectors s1,s2] [--min-target px] [--min-visible ratio] [--audit]
          [--audit-bands] [--audit-backdrop] [--check-press] [--press-selectors s1,s2] [--max-press-shift px]
          [--single-row-selectors s1,s2] [--overwrite]
  capture <local-url> --viewports w1xh1,w2xh2 --out-dir <dir> [--ready selector] [capture flags]
  suite <manifest.json> <out-dir> [--only id1,id2] [--overwrite]
  triage <summary.json> --goal-mean pct [--baseline previous/summary.json] [--repeat another/summary.json] [--json]
  loop <trusted-job.json>
  --version | -v

Exit codes: 0 passed, 1 mismatch or review, 2 invalid input or execution error.
Note: ready-selector is waited for AFTER any --click steps.
Loop jobs can execute local programs. Inspect each job before running it.`

async function readVersion(): Promise<string> {
  const here = path.dirname(fileURLToPath(import.meta.url))
  for (const rel of ['../../package.json', '../../../package.json']) {
    try {
      const pkg = JSON.parse(await fs.readFile(path.resolve(here, rel), 'utf8'))
      if (pkg?.name === 'game-ui-qa' && typeof pkg.version === 'string') return pkg.version
    } catch {
      // Try next relative package.json path.
    }
  }
  return '0.0.0'
}

function parseBox(raw: string, flag: string): Box {
  const nums = raw.split(',').map((s) => Number(s.trim()))
  if (nums.length !== 4 || !nums.every(Number.isFinite))
    throw Error('Invalid ' + flag + ' box, expected x,y,w,h: ' + raw)
  return nums as Box
}

function parseViewports(raw: string): Size[] {
  return raw.split(',').map((part) => {
    const m = part.trim().match(/^(\d+)x(\d+)$/i)
    if (!m) throw Error('Invalid viewport, expected WxH: ' + part)
    return [Number(m[1]), Number(m[2])] as Size
  })
}

async function parseStorage(raw: string): Promise<Record<string, string>> {
  const text = raw.trim().startsWith('{') ? raw : await fs.readFile(raw, 'utf8')
  const parsed = JSON.parse(text)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw Error('Storage must be a JSON object')
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(parsed)) {
    out[k] = typeof v === 'string' ? v : JSON.stringify(v)
  }
  return out
}

function splitFlags(args: string[], valueFlags: Set<string>, boolFlags: Set<string>) {
  const pos: string[] = []
  const values = new Map<string, string[]>()
  const bools = new Set<string>()
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (boolFlags.has(a)) {
      bools.add(a)
    } else if (valueFlags.has(a)) {
      if (i + 1 >= args.length) throw Error('Missing value for ' + a)
      const list = values.get(a) ?? []
      list.push(args[++i])
      values.set(a, list)
    } else if (a.startsWith('--')) {
      throw Error('Unknown flag: ' + a)
    } else {
      pos.push(a)
    }
  }
  return { pos, values, bools }
}

async function main([action, ...args]: string[]) {
  if (!action || action === '--help' || action === '-h') {
    console.log(help)
    return 0
  }
  if (action === '--version' || action === '-v') {
    console.log(await readVersion())
    return 0
  }
  if (action === 'scan') {
    const { pos, values, bools } = splitFlags(
      args,
      new Set([
        '--rules',
        '--seams',
        '--roi',
        '--ignore',
        '--ignore-selectors',
        '--ignore-pad',
        '--check-selectors',
        '--component-limit',
        '--layout',
        '--shift',
        '--align-search',
        '--dom',
      ]),
      new Set(['--strict', '--overwrite']),
    )
    if (pos.length < 3 || pos.length > 4) throw Error(help)
    const [refPath, actualPath, outDir, optFile] = pos
    if (bools.has('--strict') && optFile) throw Error('Cannot combine --strict with options.json')
    const options: Options = bools.has('--strict')
      ? { ...STRICT }
      : optFile
        ? JSON.parse(await fs.readFile(optFile, 'utf8'))
        : {}
    const rulesFiles = values.get('--rules')
    if (rulesFiles) {
      if (rulesFiles.length !== 1 || options.rules !== undefined)
        throw Error('Provide exactly one rules plan')
      options.rules = JSON.parse(await fs.readFile(rulesFiles[0], 'utf8'))
    }
    const seamFlags = values.get('--seams')
    if (seamFlags) {
      const parts = seamFlags[0].split(',')
      if (parts.length !== 2 || seamFlags.length !== 1)
        throw Error('Expected --seams minLength,contrast')
      options.seams = { minLength: Number(parts[0]), contrast: Number(parts[1]) }
    }
    const rois = values.get('--roi')
    if (rois?.length) options.roi = parseBox(rois[rois.length - 1], '--roi')
    const ignores = values.get('--ignore')
    if (ignores?.length)
      options.ignore = [...(options.ignore ?? []), ...ignores.map((s) => parseBox(s, '--ignore'))]
    const shifts = values.get('--shift')
    if (shifts?.length) options.shift = Number(shifts[shifts.length - 1])
    const alignSearches = values.get('--align-search')
    if (alignSearches?.length) options.alignSearch = Number(alignSearches[alignSearches.length - 1])
    const ignoreSelectors = values
      .get('--ignore-selectors')
      ?.flatMap((s) => s.split(','))
      .map((s) => s.trim())
      .filter(Boolean)
    const ignorePad = values.has('--ignore-pad') ? Number(values.get('--ignore-pad')!.at(-1)) : 2
    const checkSelectors = values
      .get('--check-selectors')
      ?.flatMap((s) => s.split(','))
      .map((s) => s.trim())
      .filter(Boolean)
    const componentLimit = values.has('--component-limit')
      ? Number(values.get('--component-limit')!.at(-1))
      : 12
    const domFile = values.get('--dom')?.at(-1)
    const dom: DomSnapshot | undefined = domFile
      ? JSON.parse(await fs.readFile(domFile, 'utf8'))
      : undefined
    const layoutFile = values.get('--layout')?.at(-1)
    const layout: ScreenLayout | undefined = layoutFile
      ? validateLayoutSchema(JSON.parse(await fs.readFile(layoutFile, 'utf8')))
      : undefined
    if ((ignoreSelectors?.length || checkSelectors?.length || layout) && !dom)
      throw Error('--ignore-selectors, --check-selectors, and --layout require --dom <dom.json>')
    await fs.mkdir(path.dirname(path.resolve(outDir)), { recursive: true })
    await fs.mkdir(outDir, { recursive: bools.has('--overwrite') })
    const r = await inspect(refPath, actualPath, outDir, options, {
      dom,
      ignoreSelectors,
      ignorePad,
      componentSelectors: checkSelectors,
      componentLimit,
      layout,
    })
    console.log(feedback(r))
    return r.status === 'pass' ? 0 : 1
  }
  if (action === 'init-layout') {
    const { pos, values, bools } = splitFlags(
      args,
      new Set(['--overlay', '--id', '--tolerance', '--selectors']),
      new Set(['--overwrite']),
    )
    if (pos.length !== 3) throw Error(help)
    const [refPath, domPath, outJson] = pos
    const refImg = await decode(refPath)
    const dom = JSON.parse(await fs.readFile(domPath, 'utf8')) as DomSnapshot
    const id = values.get('--id')?.at(-1) ?? path.basename(refPath, path.extname(refPath))
    const tolerancePx = values.has('--tolerance')
      ? Number(values.get('--tolerance')!.at(-1))
      : undefined
    const sels = values
      .get('--selectors')
      ?.flatMap((s) => s.split(','))
      .map((s) => s.trim())
      .filter(Boolean)
    const layout = buildLayoutFromDom(id, [refImg.width, refImg.height], dom, {
      tolerancePx,
      selectors: sels,
    })
    await fs.mkdir(path.dirname(path.resolve(outJson)), { recursive: true })
    await fs.writeFile(outJson, JSON.stringify(layout, null, 2) + '\n', {
      flag: bools.has('--overwrite') ? 'w' : 'wx',
    })
    const overlayOut = values.get('--overlay')?.at(-1)
    if (overlayOut) {
      await fs.mkdir(path.dirname(path.resolve(overlayOut)), { recursive: true })
      await saveImage(overlayOut, renderLayoutOverlay(refImg, layout))
    }
    console.log(
      `Wrote ${layout.elements.length} layout element(s) for ${layout.id} (${layout.designSize.join('x')}) -> ${outJson}`,
    )
    return 0
  }
  if (action === 'check') {
    const { pos, values } = splitFlags(args, new Set(['--dom', '--overlay']), new Set())
    if (pos.length < 2 || pos.length > 3) throw Error(help)
    const [rulesPath, actualPath, refPath] = pos
    const actualImg = await decode(actualPath)
    const refImg = refPath ? await decode(refPath) : null
    const domFile = values.get('--dom')?.at(-1)
    const dom: DomSnapshot | undefined = domFile
      ? JSON.parse(await fs.readFile(domFile, 'utf8'))
      : undefined
    const rawPlan = JSON.parse(await fs.readFile(rulesPath, 'utf8'))
    const plan = resolvePlanSelectors(rawPlan, [actualImg.width, actualImg.height], dom)
    const findings = analyze(refImg, actualImg, plan)
    const overlayPath = values.get('--overlay')?.at(-1)
    if (overlayPath) {
      await saveImage(overlayPath, renderCirclesOverlay(actualImg, findings))
    }
    console.log(JSON.stringify(findings, null, 2))
    return findings.every((v) => v.status === 'pass') ? 0 : 1
  }
  if (action === 'capture') {
    const { pos, values, bools } = splitFlags(
      args,
      new Set([
        '--storage',
        '--local-storage',
        '--click',
        '--wait-ms',
        '--timeout-ms',
        '--dpr',
        '--dom-out',
        '--selectors',
        '--min-visible',
        '--min-target',
        '--press-selectors',
        '--max-press-shift',
        '--single-row-selectors',
        '--viewports',
        '--out-dir',
        '--ready',
      ]),
      new Set(['--overwrite', '--audit', '--audit-bands', '--audit-backdrop', '--check-press']),
    )
    const storageArg = values.get('--storage')?.at(-1) ?? values.get('--local-storage')?.at(-1)
    const opts: CaptureOptions = {
      overwrite: bools.has('--overwrite'),
      clicks: values.get('--click'),
      waitMs: values.has('--wait-ms') ? Number(values.get('--wait-ms')!.at(-1)) : undefined,
      timeoutMs: values.has('--timeout-ms')
        ? Number(values.get('--timeout-ms')!.at(-1))
        : undefined,
      dpr: values.has('--dpr') ? Number(values.get('--dpr')!.at(-1)) : undefined,
      domOut: values.get('--dom-out')?.at(-1),
      selectors: values
        .get('--selectors')
        ?.flatMap((s) => s.split(','))
        .map((s) => s.trim())
        .filter(Boolean),
      minVisible: values.has('--min-visible')
        ? Number(values.get('--min-visible')!.at(-1))
        : undefined,
      minTarget: values.has('--min-target')
        ? Number(values.get('--min-target')!.at(-1))
        : undefined,
      auditBands: bools.has('--audit-bands'),
      auditBackdrop: bools.has('--audit-backdrop'),
      checkPress: bools.has('--check-press'),
      pressSelectors: values
        .get('--press-selectors')
        ?.flatMap((s) => s.split(','))
        .map((s) => s.trim())
        .filter(Boolean),
      maxPressShift: values.has('--max-press-shift')
        ? Number(values.get('--max-press-shift')!.at(-1))
        : undefined,
      singleRowSelectors: values
        .get('--single-row-selectors')
        ?.flatMap((s) => s.split(','))
        .map((s) => s.trim())
        .filter(Boolean),
      localStorage: storageArg ? await parseStorage(storageArg) : undefined,
    }
    const vpArg = values.get('--viewports')?.at(-1)
    if (vpArg) {
      const outDir = values.get('--out-dir')?.at(-1)
      if (pos.length !== 1 || !outDir) throw Error(help)
      const items = await captureBatch(
        pos[0],
        parseViewports(vpArg),
        outDir,
        values.get('--ready')?.at(-1),
        { ...opts, writeDom: bools.has('--audit') || Boolean(opts.selectors?.length) },
      )
      console.log(
        JSON.stringify(
          items.map((it) => ({
            viewport: it.viewport,
            file: it.file,
            domFile: it.domFile,
            audit: it.dom?.audit,
          })),
          null,
          2,
        ),
      )
      if (bools.has('--audit') && items.some((it) => it.dom?.audit.status === 'fail')) return 1
      return 0
    }
    if (pos.length < 4 || pos.length > 5) throw Error(help)
    const [url, w, h, outFile, readySel] = pos
    if (bools.has('--audit') && !opts.domOut) {
      opts.domOut = outFile.replace(/\.png$/i, '') + '.dom.json'
    }
    const snap = await capture(
      url,
      Number(w),
      Number(h),
      outFile,
      readySel ?? values.get('--ready')?.at(-1),
      opts,
    )
    if (snap && bools.has('--audit')) {
      console.log(JSON.stringify(snap.audit, null, 2))
      return snap.audit.status === 'pass' ? 0 : 1
    }
    return 0
  }
  if (action === 'triage') {
    const { pos, values, bools } = splitFlags(
      args,
      new Set(['--goal-mean', '--baseline', '--repeat']),
      new Set(['--json']),
    )
    const goal = values.get('--goal-mean') ?? [],
      base = values.get('--baseline') ?? [],
      repeats = values.get('--repeat') ?? []
    if (
      pos.length !== 1 ||
      goal.length !== 1 ||
      !goal[0].trim() ||
      base.length > 1 ||
      repeats.length > 8 ||
      (repeats.length && !base.length) ||
      (base.length && !base[0])
    )
      throw Error(help)
    const read = async (file: string) => JSON.parse(await fs.readFile(file, 'utf8'))
    const result = triage(
      await read(pos[0]),
      Number(goal[0]),
      base.length ? await read(base[0]) : undefined,
      await Promise.all(repeats.map(read)),
    )
    console.log(bools.has('--json') ? JSON.stringify(result, null, 2) : formatTriage(result))
    return result.status === 'pass' ? 0 : result.status === 'blocked' ? 2 : 1
  }
  if (action === 'suite') {
    const { pos, values, bools } = splitFlags(args, new Set(['--only']), new Set(['--overwrite']))
    if (pos.length !== 2) throw Error(help)
    const [manifestPath, outDir] = pos
    const only = values
      .get('--only')
      ?.flatMap((s) => s.split(','))
      .map((s) => s.trim())
      .filter(Boolean)
    const summary = await runSuite(manifestPath, outDir, {
      only,
      overwrite: bools.has('--overwrite'),
    })
    console.log(formatSuiteMarkdown(summary))
    return summary.status === 'pass' ? 0 : 1
  }
  if (action === 'loop' && args.length === 1) {
    const result = await loop(args[0])
    console.log(JSON.stringify(result, null, 2))
    return result.status === 'pass' ? 0 : 1
  }
  throw Error(help)
}
try {
  process.exitCode = await main(process.argv.slice(2))
} catch (e) {
  console.error(e instanceof Error ? e.message : String(e))
  process.exitCode = 2
}
