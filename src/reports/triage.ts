import type { SuiteItemResult, SuiteSummary } from '../shared/types.js'

const pct = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100
function index(summary: SuiteSummary) {
  if (
    !Array.isArray(summary?.items) ||
    !summary.items.length ||
    summary.items.length !== summary.total
  )
    throw Error('Incomplete suite summary')
  const rows = new Map<string, SuiteItemResult>()
  for (const item of summary.items) {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !/^[a-zA-Z0-9_.-]+$/.test(item.id) ||
      rows.has(item.id) ||
      !['pass', 'fail', 'error'].includes(item.status) ||
      !Array.isArray(item.viewport) ||
      item.viewport.length !== 2 ||
      !item.viewport.every((n) => Number.isInteger(n) && n > 0)
    )
      throw Error('Invalid or duplicate suite item')
    if (
      item.status !== 'error' &&
      (!['frame', 'partial', 'no-reference'].includes(item.coverage ?? '') ||
        !/^[a-f0-9]{64}$/.test(item.contractId ?? '') ||
        (item.coverage === 'no-reference' ? item.mean !== undefined : !pct(item.mean)) ||
        !Array.isArray(item.failures) ||
        !item.failures.every((x) => typeof x === 'string'))
    )
      throw Error(
        'Missing or invalid comparison metadata for ' +
          item.id +
          '. Recapture with the current suite command.',
      )
    rows.set(item.id, item)
  }
  return rows
}

function difference(a: string[], b: string[]) {
  const counts = new Map<string, number>()
  for (const id of b) counts.set(id, (counts.get(id) ?? 0) + 1)
  return a.filter((id) => {
    const n = counts.get(id) ?? 0
    if (!n) return true
    counts.set(id, n - 1)
    return false
  })
}

function blockReason(
  current: SuiteItemResult | undefined,
  previous: SuiteItemResult | undefined,
  comparing: boolean,
) {
  if (!current) return 'missing'
  if (current.status === 'error') return 'capture-error'
  if (!comparing) return
  if (!previous) return 'added'
  if (previous.status === 'error') return 'baseline-error'
  if (
    previous.contractId !== current.contractId ||
    previous.coverage !== current.coverage ||
    previous.viewport.join() !== current.viewport.join()
  )
    return 'contract-changed'
}

function rank(
  item: SuiteItemResult | undefined,
  blocked: boolean,
  regressed: boolean,
  met?: boolean,
) {
  if (blocked) return 0
  if (regressed) return 1
  if (item?.auditStatus === 'fail') return 2
  if (met === false) return 3
  if (item?.status === 'fail') return 4
  return met === undefined ? 5 : 6
}

export function triage(
  current: SuiteSummary,
  goal: number,
  baseline?: SuiteSummary,
  repeats: SuiteSummary[] = [],
) {
  if (!pct(goal)) throw Error('Expected a mean goal from 0 to 100')
  if (repeats.length && !baseline) throw Error('Repeated captures require a baseline')
  if (repeats.length > 8) throw Error('Expected at most eight repeat baselines')
  const extra = repeats.map(index)
  const now = index(current),
    old = baseline && index(baseline)
  const ids = new Set([
    ...now.keys(),
    ...(old?.keys() ?? []),
    ...extra.flatMap((m) => [...m.keys()]),
  ])
  const rows = [...ids]
    .map((id) => {
      const a = old?.get(id),
        b = now.get(id)
      const samples = extra.map((m) => m.get(id))
      const blocked =
        blockReason(b, a, !!old) ??
        (samples.some((item) => blockReason(b, item, true)) ? 'incompatible-repeat' : undefined)
      const frame = b?.coverage === 'frame' && b.status !== 'error'
      const delta =
        !blocked && frame && a?.mean !== undefined ? +(b.mean! - a.mean).toFixed(6) : undefined
      const means =
        delta !== undefined && samples.length ? [a!.mean!, ...samples.map((x) => x!.mean!)] : []
      const range = means.length
        ? { min: Math.min(...means), max: Math.max(...means), count: means.length }
        : undefined
      const inRange = range && b!.mean! >= range.min && b!.mean! <= range.max
      const failures = b?.failures ?? []
      const newFailures = !blocked && a ? difference(failures, a.failures ?? []) : []
      const cleared = !blocked && a ? difference(a.failures ?? [], failures) : []
      const met = frame ? b.mean! <= goal : undefined
      const regressed =
        !blocked &&
        !!a &&
        (newFailures.length > 0 ||
          (a.status === 'pass' && b?.status !== 'pass') ||
          (met === false && a.mean !== undefined && a.mean <= goal) ||
          ((delta ?? 0) > 0 && !inRange))
      const priority = rank(b, !!blocked, regressed, met)
      return {
        id,
        priority,
        blocked,
        regressed,
        status: b?.status,
        coverage: b?.coverage,
        before: !blocked && frame ? a?.mean : undefined,
        mean: frame ? b.mean : undefined,
        met,
        delta,
        range,
        inRange,
        newFailures,
        cleared,
        failures,
        hotspots: b?.hotspots ?? [],
      }
    })
    .sort(
      (a, b) =>
        a.priority - b.priority ||
        (b.delta ?? 0) - (a.delta ?? 0) ||
        (b.mean ?? 0) - (a.mean ?? 0) ||
        a.id.localeCompare(b.id),
    )
  const frame = rows.filter((x) => x.met !== undefined)
  const met = frame.filter((x) => x.met).length
  const blocked = rows.filter((x) => x.blocked).length
  const regressions = rows.filter((x) => x.regressed).length
  const status = blocked
    ? 'blocked'
    : regressions || met !== rows.length || rows.some((x) => x.status !== 'pass')
      ? 'review'
      : 'pass'
  return {
    status,
    goal,
    met,
    frames: frame.length,
    unscored: rows.length - frame.length,
    blocked,
    regressions,
    rows,
  }
}

export function formatTriage(result: ReturnType<typeof triage>) {
  const num = (n?: number) => (n === undefined ? '—' : n.toFixed(4))
  const clean = (v: string) => v.replace(/[|<>\r\n`]/g, ' ')
  const lines = [
    '# Visual review · ' + result.status,
    '',
    `Full frames at or below ${result.goal}% · ${result.met}/${result.frames}. Unscored · ${result.unscored}. Blocked comparisons · ${result.blocked}. Regressions · ${result.regressions}.`,
    '',
    '| Screen | Strict | Before % | Current % | Change (pp) | Review | Largest region (pp) |',
    '| --- | --- | --- | --- | --- | --- | --- |',
  ]
  for (const r of result.rows) {
    const h = r.hotspots[0]
    const action =
      r.blocked ??
      [
        r.regressed ? 'regression' : '',
        r.range
          ? (r.inRange ? 'within ' : 'outside ') +
            'baseline [' +
            num(r.range.min) +
            ', ' +
            num(r.range.max) +
            ']'
          : '',
        r.met === false ? 'over goal' : r.met === undefined ? r.coverage : '',
        ...r.newFailures.map((f) => 'new ' + f),
        ...r.failures.filter((f) => !r.newFailures.includes(f)),
      ]
        .filter(Boolean)
        .join(', ')
    lines.push(
      `| ${r.id} | ${r.status ?? '—'} | ${num(r.before)} | ${num(r.mean)} | ${num(r.delta)} | ${clean(action)} | ${h ? clean(h.selector ?? 'outside') + ' ' + num(h.framePoints) : '—'} |`,
    )
  }
  return lines.join('\n')
}
