import type { Pixels } from '../shared/types.js'
// Take the larger visible difference on black and white per channel.
export function pixelDifference(a: Pixels, i: number, b: Pixels, j: number) {
  const aa = a[i + 3],
    ba = b[j + 3]
  let d = 0
  for (let k = 0; k < 3; k++) {
    const black = (a[i + k] * aa - b[j + k] * ba) / 255
    d += Math.max(Math.abs(black), Math.abs(black - aa + ba))
  }
  d /= 3
  return d
}
