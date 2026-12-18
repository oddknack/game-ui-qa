import type { Rule } from '../src/core/types.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { scan, STRICT } from '../src/core/scan.js'
import { analyze } from '../src/core/regions.js'
import { fixture, samplePlan } from '../src/core/fixture.js'

test('a stretched seat can surround a perfectly round button', () => {
  const [seat, button] = analyze(null, fixture(), samplePlan())
  assert.equal(seat.status, 'fail')
  assert.ok(Math.abs(seat.value - 39.65) < 2)
  assert.equal(button.status, 'pass')
})
test('no edge evidence cannot pass as a circle', () => {
  const blank = fixture()
  blank.data.fill(0)
  assert.equal(analyze(null, blank, samplePlan())[0].status, 'review')
})
test('invalid plan, option and region fail closed', () => {
  const a = fixture(),
    plan = samplePlan()
  assert.throws(() => analyze(null, a, { ...plan, checks: [] }))
  // Exercise an invalid key arriving from an untyped JSON options file.
  assert.throws(() => scan(a, a, JSON.parse('{"limits":{"peaks":3}}')), /Unknown limit/)
  assert.throws(() => scan(a, a, { tile: 0 }))
  plan.checks[0].box = [-1, 2, 3, 4]
  assert.throws(() => analyze(null, a, plan))
})
test('a small change can exceed the local limit without exceeding the global limit', () => {
  const a = fixture(),
    b = fixture()
  for (let y = 0; y < 35; y++) b.data.fill(255, y * 720 * 4, (y * 720 + 35) * 4)
  const r = scan(a, b)
  assert.equal(r.status, 'fail')
  assert.ok(r.mean < 2)
  assert.deepEqual(r.regions[0].box, [0, 0, 35, 35])
})
test('strict mode checks even a single changed channel', () => {
  const a = fixture(),
    b = fixture()
  b.data[0]++
  const r = scan(a, b, STRICT)
  assert.equal(r.changed, 1)
  assert.equal(r.status, 'fail')
  assert.equal(scan(a, a, STRICT).status, 'pass')
})
test('ignore invisible colors and detect alpha changes', () => {
  const a = fixture(),
    b = fixture()
  a.data[3] = b.data[3] = 0
  b.data[0] = 0
  assert.equal(scan(a, b, STRICT).status, 'pass')
  b.data[3] = 255
  assert.equal(scan(a, b, STRICT).status, 'fail')
  const check: Rule = { kind: 'pixels', name: 'alpha', box: [0, 0, 1, 1], limit: 0 }
  assert.equal(analyze(a, b, { size: [720, 420], checks: [check] })[0].status, 'fail')
})
test('uniform resizing differs from aspect distortion', () => {
  const blank = (width: number, height: number) => ({
    width,
    height,
    data: new Uint8Array(width * height * 4),
  })
  const a = blank(10, 10),
    b = blank(20, 20)
  assert.equal(scan(a, b).status, 'pass')
  assert.equal(scan(a, b, STRICT).status, 'fail')
  assert.equal(scan(a, blank(20, 10)).aspect, 100)
  const check: Rule = {
    kind: 'scale',
    name: 'ratio',
    box: [0, 0, 10, 10],
    actual: [0, 0, 12, 10],
    limit: 5,
  }
  assert.equal(analyze(a, b, { size: [10, 10], checks: [check] })[0].value, 20)
})
