import type { Raster } from '../core/types.js'
import sharp from 'sharp'
import { readFile } from 'node:fs/promises'

export async function decode(file: string): Promise<Raster> {
  const input = sharp(await readFile(file), { limitInputPixels: 16000000, failOn: 'error' })
  const meta = await input.metadata()
  if (!['png', 'jpeg', 'webp'].includes(meta.format) || (meta.pages ?? 1) > 1)
    throw Error('Expected a still PNG, JPEG or WebP image')
  const { data, info } = await input
    .autoOrient()
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { width: info.width, height: info.height, data }
}
export function saveImage(file: string, { width, height, data }: Raster) {
  return sharp(data, { raw: { width, height, channels: 4 } })
    .png()
    .toFile(file)
}
