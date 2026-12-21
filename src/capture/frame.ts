import type { Page } from 'playwright'
import type { Frame } from '../shared/types.js'

// A frame is opt-in. Native network and decode deadlines stay on the host clock.
export function validateFrame(frame: Frame) {
  if (
    !frame ||
    typeof frame !== 'object' ||
    Object.keys(frame).some(
      (k) => !['epochMs', 'seed', 'advanceMs', 'stepMs', 'boot'].includes(k),
    ) ||
    !Number.isSafeInteger(frame.epochMs) ||
    frame.epochMs < 60000 ||
    frame.epochMs > 8640000000000000 - 120000 ||
    !Number.isInteger(frame.seed) ||
    frame.seed < 0 ||
    frame.seed > 0xffffffff ||
    (frame.boot !== undefined && (typeof frame.boot !== 'string' || !frame.boot.trim())) ||
    ![frame.advanceMs, frame.stepMs === undefined ? 0 : frame.stepMs].every(
      (n) => Number.isInteger(n) && n >= 0 && n <= 30000,
    )
  )
    throw Error('Invalid frame: expected epochMs, uint32 seed, advanceMs and optional stepMs/boot')
}

export async function setFrameClock(page: Page, frame: Frame) {
  validateFrame(frame)
  await page.clock.install({ time: new Date(frame.epochMs - 60000) })
  await page.clock.pauseAt(new Date(frame.epochMs))
  await page.addInitScript((seed: number) => {
    Math.random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 4294967296
    }
  }, frame.seed)
}

export async function pauseAnimations(page: Page, elapsed: number) {
  await page.evaluate(async (ms) => {
    const animations = document.getAnimations()
    for (const anim of animations) anim.pause()
    // CSS pauses finish on a rendering tick, independently of the virtual JS clock.
    await Promise.all(animations.map((anim) => anim.ready))
    for (const anim of animations) anim.currentTime = ms
  }, elapsed)
}

export async function deadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('Frame capture timed out')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
