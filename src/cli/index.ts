#!/usr/bin/env node
import fs from 'node:fs/promises'
import { inspect, feedback } from './report.js'
import { analyze } from '../core/regions.js'
import { STRICT } from '../core/scan.js'
import { decode } from './images.js'
import { loop } from './loop.js'
import { capture } from './capture.js'

const help = `game-ui-qa
  scan <reference> <render> <new-directory> [--strict | options.json]
  check <rules.json> <render> [reference]
  capture <local-url> <width> <height> <new.png> [ready-selector]
  loop <trusted-job.json>

Exit codes: 0 passed, 1 mismatch or review, 2 invalid input or execution error.
Loop jobs can execute local programs. Inspect each job before running it.`
async function main([action, ...args]: string[]) {
  const [a, b, c, d, e] = args
  if (!action || action === '--help') {
    console.log(help)
    return 0
  }
  if (action === 'scan' && [3, 4].includes(args.length)) {
    const options = d === '--strict' ? STRICT : d ? JSON.parse(await fs.readFile(d, 'utf8')) : {}
    await fs.mkdir(c)
    const r = await inspect(a, b, c, options)
    console.log(feedback(r))
    return r.status === 'pass' ? 0 : 1
  }
  if (action === 'check' && [2, 3].includes(args.length)) {
    const findings = analyze(
      c ? await decode(c) : null,
      await decode(b),
      JSON.parse(await fs.readFile(a, 'utf8')),
    )
    console.log(JSON.stringify(findings, null, 2))
    return findings.every((v) => v.status === 'pass') ? 0 : 1
  }
  if (action === 'capture' && [4, 5].includes(args.length)) {
    await capture(a, Number(b), Number(c), d, e)
    return 0
  }
  if (action === 'loop' && args.length === 1) {
    const result = await loop(a)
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
