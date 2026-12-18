export type Pixels = Uint8Array | Uint8ClampedArray
export interface Raster {
  width: number
  height: number
  data: Pixels
}
export type Size = [number, number]
export type Box = [number, number, number, number]
export type RuleKind = 'circle' | 'pixels' | 'scale'
export interface Rule {
  name: string
  kind: RuleKind
  box: Box
  actual?: Box
  limit: number
}
export interface Plan {
  size: Size
  checks: Rule[]
}
export interface Fit {
  cx: number
  cy: number
  width: number
  height: number
  distortion: number
  coverage: number
}
export interface Finding {
  name: string
  kind: RuleKind
  box: Box
  shape?: Fit
  reference?: Fit
  value: number
  limit: number
  status: 'pass' | 'fail' | 'review'
}
export interface Limits {
  mean: number
  peak: number
  aspect: number
}
export interface Options {
  tile?: number
  limits?: Partial<Limits>
  rules?: Plan
  exactSize?: boolean
}
export interface Report {
  status: 'pass' | 'fail'
  target: Size
  actual: Size
  exactSize: boolean
  dimensionsMatch: boolean
  mean: number
  peak: number
  aspect: number
  changed: number
  tile: number
  hotCount: number
  limits: Limits
  regions: { box: Box; actual: Box; error: number }[]
  checks?: Finding[]
}
