export type Pixels = Uint8Array | Uint8ClampedArray
export interface Raster {
  width: number
  height: number
  data: Pixels
}
export type Size = [number, number]
export type Box = [number, number, number, number]
export type RuleKind = 'circle' | 'pixels' | 'scale' | 'concentric'
export type EdgePolarity = 'auto' | 'same' | 'any'
export type PseudoKind = '::before' | '::after'
export interface Rule {
  name: string
  kind: RuleKind
  box: Box
  actual?: Box
  inner?: Box
  actualInner?: Box
  polarity?: EdgePolarity
  selector?: string
  pseudo?: PseudoKind
  innerSelector?: string
  innerPseudo?: PseudoKind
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
  quadrants?: [number, number, number, number]
}
export interface Finding {
  name: string
  kind: RuleKind
  box: Box
  shape?: Fit
  innerShape?: Fit
  offsetPx?: number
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
  roi?: Box
  ignore?: Box[]
  shift?: number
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
  roi?: Box
  ignore?: Box[]
  shift?: number
  masked?: number
}
export interface DomRectInfo {
  selector: string
  box: Box
  visible: boolean
  overflowX: boolean
  overflowY: boolean
  pseudoBefore?: Box
  pseudoAfter?: Box
}
export interface DomAuditIssue {
  kind: 'touch-target' | 'text-overflow' | 'viewport-overflow' | 'clipped'
  selector: string
  detail: string
  box?: Box
}
export interface DomSnapshot {
  url: string
  viewport: Size
  dpr: number
  elements: Record<string, DomRectInfo>
  audit: {
    status: 'pass' | 'fail'
    minTarget: number
    horizontalOverflow: boolean
    issues: DomAuditIssue[]
  }
}
