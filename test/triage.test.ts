import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatTriage, triage } from '../src/reports/triage.js'
import type { SuiteItemResult, SuiteSummary } from '../src/shared/types.js'

function summary(...items: SuiteItemResult[]): SuiteSummary {
  const passed = items.filter((x) => x.status === 'pass').length
  return {
    items,
    total: items.length,
    passed,
    failed: items.length - passed,
    durationMs: 1,
    status: passed === items.length ? 'pass' : 'fail',
  }
}
const item: SuiteItemResult = {
  id: 'title',
  contractId: 'a'.repeat(64),
  status: 'pass',
  mean: 1,
  failures: [],
  coverage: 'frame',
  viewport: [360, 780],
}

test('frame goal is independent of stricter checks and cannot hide new defects', () => {
  const before = summary({ ...item, status: 'fail', failures: ['peak', 'layout:play'], mean: 6 })
  const now = summary({ ...item, status: 'fail', failures: ['peak', 'font-weight:title'], mean: 5 })
  const result = triage(now, 5, before)
  assert.equal(result.status, 'review')
  assert.equal(result.met, 1)
  assert.equal(result.regressions, 1)
  assert.deepEqual(result.rows[0].newFailures, ['font-weight:title'])
  assert.deepEqual(result.rows[0].cleared, ['layout:play'])
  assert.equal(result.rows[0].delta, -1)
  assert.match(formatTriage(result), /new font-weight:title/)
  assert.equal(triage(summary(item), 5).status, 'pass')
  assert.equal(triage(summary(item), 0).status, 'review')
})

test('a new mean increase is visible even when both strict runs pass', () => {
  const result = triage(summary(item), 5, summary({ ...item, mean: 0.9 }))
  assert.equal(result.regressions, 1)
  assert.equal(result.status, 'review')
})

test('missing, changed, added and failed captures cannot yield comparable deltas', () => {
  const before = summary(item, { ...item, id: 'gone' }, { ...item, id: 'error' })
  const now = summary(
    { ...item, contractId: 'b'.repeat(64) },
    { ...item, id: 'added' },
    { ...item, id: 'error', status: 'error' },
  )
  const result = triage(now, 5, before)
  assert.equal(result.status, 'blocked')
  assert.equal(result.blocked, 4)
  assert.deepEqual(result.rows.map((x) => x.blocked).sort(), [
    'added',
    'capture-error',
    'contract-changed',
    'missing',
  ])
  assert.ok(result.rows.every((x) => x.delta === undefined))
})

test('a partial scan and a DOM audit do not count as full frames', () => {
  const result = triage(
    summary(
      { ...item, coverage: 'partial' },
      { ...item, id: 'audit', coverage: 'no-reference', mean: undefined },
    ),
    5,
  )
  assert.equal(result.frames, 0)
  assert.equal(result.unscored, 2)
  assert.equal(result.status, 'review')
})

test('reject malformed summaries, legacy data, duplicate IDs and nonpercent goals', () => {
  assert.throws(() => triage(summary(item, item), 5))
  assert.throws(() => triage(summary({ ...item, contractId: undefined }), 5))
  assert.throws(() => triage(summary({ ...item, mean: NaN }), 5))
  assert.throws(() => triage(summary(item), 101))
  assert.throws(() => triage(summary(), 5))
})

test('repeated baseline range contextualizes fluctuations without hiding a goal crossing or a new failure', () => {
  const ref = summary(item),
    repeats = [summary({ ...item, mean: 1.02 })]
  const current = summary({ ...item, mean: 1.01 })
  const within = triage(current, 5, ref, repeats)
  assert.equal(within.regressions, 0)
  assert.equal(within.rows[0].delta, 0.01)
  assert.deepEqual(within.rows[0].range, { min: 1, max: 1.02, count: 2 })
  assert.equal(within.rows[0].inRange, true)
  assert.equal(triage(current, 1, ref, repeats).regressions, 1)
  assert.equal(triage(summary({ ...item, mean: 1.08 }), 5, ref, repeats).regressions, 1)
  const failure = summary({ ...item, mean: 1.01, status: 'fail', failures: ['layout:play'] })
  assert.equal(triage(failure, 5, ref, repeats).regressions, 1)
  const other = summary({ ...item, contractId: 'b'.repeat(64) })
  assert.equal(triage(current, 5, ref, [other]).status, 'blocked')
  assert.throws(() => triage(current, 5, undefined, repeats), /require a baseline/)
})

test('gallery distinguishes unscored screens and escapes failure labels and selectors', async () => {
  const { formatSuiteGalleryHtml } = await import('../src/reports/gallery.js')
  const html = formatSuiteGalleryHtml(
    summary(
      {
        ...item,
        failures: ['<bad>'],
        hotspots: [
          { selector: '<svg>', id: 'mark', pixels: 200, sharePct: 65, mean: 10, framePoints: 0.15 },
        ],
      },
      { ...item, id: 'partial', coverage: 'partial' },
      { ...item, id: 'no-ref', coverage: 'no-reference', mean: undefined },
    ),
    '.',
  )
  assert.match(html, /No full score \(2\)/)
  assert.match(html, /&lt;bad&gt;/)
  assert.match(html, /&lt;svg&gt;/)
  assert.match(html, /0.150 pp/)
  assert.doesNotMatch(html, /<bad>|<svg>/)
})
