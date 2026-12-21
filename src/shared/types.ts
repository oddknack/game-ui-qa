export type Pixels = Uint8Array | Uint8ClampedArray
export interface Raster {
  width: number
  height: number
  data: Pixels
}
export type Size = [number, number]
export type Box = [number, number, number, number]
export type RuleKind =
  'circle' | 'pixels' | 'scale' | 'concentric' | 'contour' | 'font-weight' | 'highlight'
export type EdgePolarity = 'auto' | 'same' | 'any'
export type PseudoKind = '::before' | '::after'
export type DetailMetrics =
  | {
      kind: 'contour'
      threshold: number
      tolerancePx: number
      edgeSource: 'visible' | 'alpha'
      referenceBounds: Box | null
      actualBounds: Box | null
      referenceEdges: number
      actualEdges: number
      missingPct: number
      extraPct: number
    }
  | {
      kind: 'font-weight'
      threshold: number
      ink: 'light' | 'dark'
      referenceWidth: number
      actualWidth: number
      referenceCoverage: number
      actualCoverage: number
    }
  | {
      kind: 'highlight'
      threshold: number
      referenceCenter: Size | null
      actualCenter: Size | null
      referenceEnergy: number
      actualEnergy: number
      referencePeak: number
      actualPeak: number
    }
export interface Rule {
  threshold?: number
  tolerancePx?: number
  edgeSource?: 'visible' | 'alpha'
  ink?: 'light' | 'dark'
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
  metrics?: DetailMetrics
  referenceBox?: Box
  note?: string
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
  changedPct?: number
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
export const typographyKeys = [
  'fontFamily',
  'fontWeight',
  'fontSize',
  'lineHeight',
  'letterSpacing',
  'webkitTextStrokeWidth',
] as const
export type Typography = Record<(typeof typographyKeys)[number], string>
export interface LayoutElementSpec {
  noOverflow?: 'x' | 'y' | 'both'
  typography?: Partial<Typography>
  avoidOverlapWith?: string[]
  id: string
  selector: string
  box: Box
  role?:
    'header' | 'title' | 'badge' | 'button' | 'card' | 'panel' | 'stage' | 'row' | 'text' | 'icon'
  tolerancePx?: number
  required?: boolean
  singleRow?: boolean
  visualLimit?: number
}
export interface ScreenLayout {
  id: string
  designSize: Size
  tolerancePx?: number
  elements: LayoutElementSpec[]
}
export interface LayoutFinding {
  id: string
  selector: string
  expected: Box
  actual?: Box
  dx?: number
  dy?: number
  dw?: number
  dh?: number
  maxError: number
  tolerance: number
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
export interface SeamOptions {
  minLength: number
  contrast: number
}
export interface SeamFinding {
  axis: 'horizontal' | 'vertical'
  box: Box
  length: number
  meanExcess: number
}
export interface SeamReport extends SeamOptions {
  count: number
  findings: SeamFinding[]
}
export interface Options {
  seams?: SeamOptions
  tile?: number
  limits?: Partial<Limits>
  rules?: Plan
  exactSize?: boolean
  roi?: Box
  ignore?: Box[]
  shift?: number
  alignSearch?: number
}
export interface Contribution {
  alignmentHint?: AlignmentHint
  id: string | null
  selector: string | null
  pixels: number
  mean: number
  framePoints: number
  sharePct: number
}
export interface Report {
  contributions?: Contribution[]
  seams?: SeamReport
  audit?: DomSnapshot['audit']
  status: 'pass' | 'fail'
  target: Size
  actual: Size
  exactSize: boolean
  dimensionsMatch: boolean
  mean: number
  peak: number
  aspect: number
  changedPct: number
  changed: number
  tile: number
  hotCount: number
  limits: Limits
  regions: { box: Box; actual: Box; error: number }[]
  checks?: Finding[]
  components?: ComponentFinding[]
  layout?: LayoutFinding[]
  roi?: Box
  ignore?: Box[]
  shift?: number
  masked?: number
  alignmentHint?: AlignmentHint
}
export interface DomRectInfo {
  paint?: Record<string, string>
  typography?: Typography
  selector: string
  box: Box
  visible: boolean
  intersectionRatio?: number
  overflowPx?: Size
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
    | 'viewport-bands'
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
export interface Frame {
  epochMs: number
  seed: number
  advanceMs: number
  stepMs?: number
  boot?: string
}

export interface SuiteScreen {
  frame?: Frame
  referenceSha256?: string
  exactSize?: boolean
  seams?: SeamOptions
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
  auditBands?: boolean
  auditBackdrop?: boolean
  checkPress?: boolean
  pressSelectors?: string[]
  maxPressShift?: number
  singleRowSelectors?: string[]
  minVisible?: number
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
  layout?: string | ScreenLayout
}
export interface SuiteManifest {
  exactSize?: boolean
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
  frame?: Frame
  changedPct?: number
  contractId?: string
  coverage?: 'frame' | 'partial' | 'no-reference'
  failures?: string[]
  hotspots?: Contribution[]
  id: string
  viewport: Size
  status: 'pass' | 'fail' | 'error'
  renderFile?: string
  triptychFile?: string
  detailFile?: string
  feedbackFile?: string
  seamCount?: number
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
  layoutPassed?: number
  layoutTotal?: number
  layoutOverlayFile?: string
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
