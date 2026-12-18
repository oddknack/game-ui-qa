#!/usr/bin/env node
import fs from 'node:fs/promises'
import { inspect, feedback } from './report.js'
import { analyze, resolvePlanSelectors } from '../core/regions.js'
import { STRICT } from '../core/scan.js'
import { renderCirclesOverlay } from '../core/overlay.js'
import type { Box, DomSnapshot, Options, Size } from '../core/types.js'
import { decode, saveImage } from './images.js'
import { loop } from './loop.js'
import { capture, captureBatch, type CaptureOptions } from './capture.js'

const help = `game-ui-qa
  scan <reference> <render> <directory> [--strict | options.json]
       [--roi x,y,w,h] [--ignore x,y,w,h] [--shift 0..2] [--dom dom.json] [--overwrite]
  check <rules.json> <render> [reference] [--dom dom.json] [--overlay out.png]
  capture <local-url> <width> <height> <out.png> [ready-selector]
          [--storage json-or-file] [--click selector] [--wait-ms n] [--dpr 1..3]
          [--dom-out file.json] [--selectors s1,s2] [--min-target px] [--audit] [--overwrite]
  capture <local-url> --viewports w1xh1,w2xh2 --out-dir <dir> [--ready selector] [capture flags]
  loop <trusted-job.json>

Exit codes: 0 passed, 1 mismatch or review, 2 invalid input or execution error.
Loop jobs can execute local programs. Inspect each job before running it.`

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
  if (action === 'scan') {
    const { pos, values, bools } = splitFlags(
      args,
      new Set(['--roi', '--ignore', '--shift', '--dom']),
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
    const rois = values.get('--roi')
    if (rois?.length) options.roi = parseBox(rois[rois.length - 1], '--roi')
    const ignores = values.get('--ignore')
    if (ignores?.length)
      options.ignore = [...(options.ignore ?? []), ...ignores.map((s) => parseBox(s, '--ignore'))]
    const shifts = values.get('--shift')
    if (shifts?.length) options.shift = Number(shifts[shifts.length - 1])
    const domFile = values.get('--dom')?.at(-1)
    const dom: DomSnapshot | undefined = domFile
      ? JSON.parse(await fs.readFile(domFile, 'utf8'))
      : undefined
    await fs.mkdir(outDir, { recursive: bools.has('--overwrite') })
    const r = await inspect(refPath, actualPath, outDir, options, dom)
    console.log(feedback(r))
    return r.status === 'pass' ? 0 : 1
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
        '--dpr',
        '--dom-out',
        '--selectors',
        '--min-target',
        '--viewports',
        '--out-dir',
        '--ready',
      ]),
      new Set(['--overwrite', '--audit']),
    )
    const storageArg = values.get('--storage')?.at(-1) ?? values.get('--local-storage')?.at(-1)
    const opts: CaptureOptions = {
      overwrite: bools.has('--overwrite'),
      clicks: values.get('--click'),
      waitMs: values.has('--wait-ms') ? Number(values.get('--wait-ms')!.at(-1)) : undefined,
      dpr: values.has('--dpr') ? Number(values.get('--dpr')!.at(-1)) : undefined,
      domOut: values.get('--dom-out')?.at(-1),
      selectors: values
        .get('--selectors')
        ?.flatMap((s) => s.split(','))
        .map((s) => s.trim())
        .filter(Boolean),
      minTarget: values.has('--min-target')
        ? Number(values.get('--min-target')!.at(-1))
        : undefined,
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
