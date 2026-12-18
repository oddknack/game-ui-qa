import { chromium } from 'playwright'
import { writeFile } from 'node:fs/promises'

export async function capture(
  address: string,
  width: number,
  height: number,
  file: string,
  selector?: string,
) {
  const url = new URL(address)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password
  )
    throw Error('Use an HTTP preview on localhost without credentials')
  if (
    ![width, height].every((v) => Number.isInteger(v) && v > 0 && v <= 16000) ||
    width * height > 16000000
  )
    throw Error('Invalid viewport')
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    const page = await browser.newPage({
      viewport: { width, height },
      deviceScaleFactor: 1,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    })
    const response = await page.goto(url.href, { waitUntil: 'load' })
    if (!response?.ok() || new URL(page.url()).origin !== url.origin)
      throw Error('Preview failed or redirected to a different origin')
    if (selector) await page.locator(selector).waitFor({ state: 'visible' })
    await page.evaluate(async () => {
      await document.fonts.ready
    })
    const png = await page.screenshot({ animations: 'disabled', caret: 'hide', fullPage: false })
    await writeFile(file, png, { flag: 'wx' })
  } finally {
    await browser.close()
  }
}
