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
export interface ComponentFinding {
  selector: string
  box: Box
  actual: Box
  mean: number
  edgeIou: number
  chroma: number
  limit: number
  status: 'pass' | 'fail'
  note?: string
}
export interface AlignmentHint {
  dx: number
  dy: number
  actualDx: number
  actualDy: number
  alignedMean: number
  improvement: number
}
export interface Options {
  tile?: number
  limits?: Partial<Limits>
  rules?: Plan
  exactSize?: boolean
  roi?: Box
  ignore?: Box[]
  shift?: number
  alignSearch?: number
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
  components?: ComponentFinding[]
  roi?: Box
  ignore?: Box[]
  shift?: number
  masked?: number
  alignmentHint?: AlignmentHint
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
  kind:
    | 'touch-target'
    | 'text-overflow'
    | 'text-bleed'
    | 'viewport-overflow'
    | 'clipped'
    | 'broken-image'
    | 'broken-asset'
    | 'duplicate-icon'
    | 'unexpected-wrap'
    | 'baked-text-leak'
    | 'press-shift'
  selector: string
  detail: string
  box?: Box
}
export interface DomSnapshot {
  url: string
  viewport: Size
  dpr: number
  elements: Record<string, DomRectInfo>
  errors?: string[]
  audit: {
    status: 'pass' | 'fail'
    minTarget: number
    horizontalOverflow: boolean
    issues: DomAuditIssue[]
  }
}
export interface SuiteScreen {
  id: string
  url: string
  viewport?: Size
  viewports?: Size[]
  dpr?: number
  ready?: string
  clicks?: string[]
  waitMs?: number
  timeoutMs?: number
  storage?: Record<string, unknown>
  selectors?: string[]
  audit?: boolean
  auditBackdrop?: boolean
  checkPress?: boolean
  pressSelectors?: string[]
  maxPressShift?: number
  singleRowSelectors?: string[]
  minTarget?: number
  reference?: string
  roi?: Box
  ignore?: Box[]
  ignoreSelectors?: string[]
  ignorePad?: number
  componentSelectors?: string[]
  componentLimit?: number
  shift?: number
  alignSearch?: number
  limits?: Partial<Limits>
  rules?: string | Plan
}
export interface SuiteManifest {
  baseUrl?: string
  viewport?: Size
  dpr?: number
  waitMs?: number
  timeoutMs?: number
  minTarget?: number
  auditBackdrop?: boolean
  checkPress?: boolean
  maxPressShift?: number
  shift?: number
  alignSearch?: number
  limits?: Partial<Limits>
  screens: SuiteScreen[]
}
export interface SuiteItemResult {
  id: string
  viewport: Size
  status: 'pass' | 'fail' | 'error'
  renderFile?: string
  triptychFile?: string
  domFile?: string
  reportDir?: string
  auditStatus?: 'pass' | 'fail'
  auditIssues?: number
  auditSummary?: string[]
  runtimeErrors?: number
  mean?: number
  peak?: number
  hotCount?: number
  alignmentHint?: AlignmentHint
  checksPassed?: number
  checksTotal?: number
  componentsPassed?: number
  componentsTotal?: number
  error?: string
}
export interface SuiteSummary {
  status: 'pass' | 'fail'
  total: number
  passed: number
  failed: number
  durationMs: number
  galleryFile?: string
  items: SuiteItemResult[]
}
