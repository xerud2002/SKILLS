import type { SeoReport } from './seo.ts'
import type { FirebaseEngine, TrafficReport } from './traffic.ts'

export const googleCallbackPath = '/api/google/callback'
export const bingCallbackPath = '/api/bing/callback'
export const googleSource = 'Google OAuth'
export const inspectionLimit = 2_000
export const searchScope = 'https://www.googleapis.com/auth/webmasters.readonly'
export const analyticsScope = 'https://www.googleapis.com/auth/analytics.readonly'
export const businessScope = 'https://www.googleapis.com/auth/business.manage'
export const dailySources = ['search', 'ga4', 'bing', 'pageSpeed', 'crux', 'firestore', 'realtime'] as const
export type DailySource = typeof dailySources[number]
export type DailyStatus = {
  source: DailySource; available: boolean; nextRun: string | null; lastRun: string | null
  running: boolean; error: string | null; summary: string | null; evidenceId: number | null; indexId: number | null
  target: string | null; inspections: number
}
export function offsetDay(date: string, count: number) {
  const day = new Date(date)
  day.setUTCDate(day.getUTCDate() + count)
  return day.toISOString().slice(0, 10)
}
export function latestGoogleEnd() {
  return offsetDay(new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Los_Angeles' }), -3)
}
export const plans = {
  Starter: { sites: 3, runs: 20, pages: 5, seats: 1 },
  Studio: { sites: 20, runs: 200, pages: 100, seats: 5 },
}
export const pageLimits = [1, 5, 10, 20, 50, 100]
export const fullLimit = 5_000
export const localPageLimits = [...pageLimits, 1_000, fullLimit]
export function auditMode(limit: number) {
  if (limit === fullLimit) return 'Full website'
  if (limit === 1_000) return 'Deep'
  if (limit === 100) return 'Standard'
  if (limit === 5) return 'Quick'
  return 'Sample'
}
export const activeMinutes = (limit: number) => limit <= 100 ? 15 : limit <= 1_000 ? 120 : 600
export const assetLimit = 10
export const sitemapLimit = 6
export type Plan = keyof typeof plans
export type Role = 'owner' | 'editor' | 'viewer'
export type Schedule = 'off' | 'daily' | 'weekly'
export type Providers = { search: boolean; pageSpeed: boolean; crux: boolean; localAI: boolean; browser: boolean }
export type Membership = { id: number; name: string; role: Role }
export type Session = {
  account: { name: string; workspaces: Membership[] } | null
  providers: Providers; registration: boolean
  verified?: { teamId: number; siteId: number; property: string; checked: string }
}
export type Site = {
  id: number; url: string; limitPages: number; schedule: Schedule
  nextRun: string | null; scheduleError: string | null; archived: boolean; tracked?: number; openAlerts?: number; indexReports?: number
}
export type AuditChange = {
  previous: number; comparable: number; added: number; notSeen: number; responses: number; newErrors: number
  newBlocks: number; newNoindex: number; priorPages: number; priorHtml: number; html: number; priorLimit: number; limit: number
}
export type AuditAlert = {
  id: number; siteId: number; runId: number | null; created: string; message: string; reviewed: string | null
}
export type CrawlCounts = {
  discovered: number; queued: number; checked: number; skipped: number; blocked: number; failed: number; elapsedMs: number
}
export type Run = {
  id: number; siteId: number; created: string; source: 'manual' | 'schedule'
  state: 'queued' | 'running' | 'pausing' | 'paused' | 'cancelling' | 'cancelled' | 'complete' | 'partial' | 'failed'
  progress: string; pages: number | null; findings: number | null; high: number | null
  crawl?: { counts: CrawlCounts; limitPages: number; ownerOnly: boolean; finishing: boolean }
  change?: AuditChange
}
export const pendingRun = (r: Run) => ['queued', 'running', 'pausing', 'paused', 'cancelling'].includes(r.state)
export const evidenceNames = {
  inventory: 'Index & migration',
  search: 'Search Console',
  inspection: 'URL Inspection',
  analytics: 'Google Analytics 4',
  traffic: 'Traffic & conversions',
  seo: 'SEO intelligence',
  citations: 'AI citations',
  vitals: 'Performance',
}
export type EvidenceKind = keyof typeof evidenceNames
export type EvidenceItem = {
  id: number; siteId: number; kind: EvidenceKind; created: string; source: string
}
export type Workspace = Membership & {
  plan: Plan; brand: string; used: number; members: { name: string; role: Role }[]
  sites: Site[]; runs: Run[]; evidence: EvidenceItem[]
  localAudits?: boolean
  localTools?: boolean
  windowsGoogle?: Pick<Providers, 'search' | 'pageSpeed' | 'crux'>
  windowsInstance?: string
  trafficSetup?: { instance: string; bing: boolean; firebase: { siteId: number; engine: FirebaseEngine }[] }
  seoSetup?: { instance: string; windows: boolean; maxCostUsd: number | null }
}

export const categories = ['Technical SEO', 'On-page SEO', 'Accessibility', 'Structured data', 'Performance', 'Experience'] as const
export const severities = ['High', 'Medium', 'Review'] as const
export type Finding = {
  code: string; category: typeof categories[number]; severity: typeof severities[number]
  title: string; evidence: string; fix: string; verify: string
}
export const shareFields = ['title', 'type', 'url', 'image'] as const
export const singleText = (count: number, text: string) => count === 1 && !!text.trim()
export const sizedImage = (width: string | undefined, height: string | undefined) =>
  [width, height].every(value => /^0*[1-9]\d*$/.test(value?.trim() ?? ''))
export const hasNoindex = (value: string) => value.toLowerCase().split(/[\s,]+/).some(token => token === 'noindex' || token === 'none')
export const simpleNoindex = (value: string) => value.length <= 64 &&
  /^ *(?:noindex(?: *, *(?:no)?follow)?|(?:no)?follow *, *noindex) *$/i.test(value)

export function viewportFlags(viewport: string) {
  const deviceWidth = /(?:^|[,;\s])width\s*=\s*device-width(?:$|[,;\s])/i.test(viewport)
  const restrictsZoom = /(?:^|[,;\s])user-scalable\s*=\s*(?:no|0)(?:$|[,;\s])/i.test(viewport) ||
    [...viewport.matchAll(/(?:^|[,;\s])maximum-scale\s*=\s*(\d+(?:\.\d+)?|\.\d+)(?=$|[,;\s])/gi)].some(m => Number(m[1]) < 2)
  return { deviceWidth, restrictsZoom }
}
export type PageSignals = {
  deviceWidth: boolean; restrictsZoom: boolean; unsizedImages: number; blockingScripts: number
  sharing: typeof shareFields[number][]; forms: number; contactForms: number; callLinks: number; mailLinks: number
  products: number; withOffers: number; article: boolean; onwardLinks: number
}
export type PageObservation = {
  url: string; status: number | null; robots: 'allow' | 'block' | 'unknown'
  noindex: 'yes' | 'no' | 'unknown'; canonical: string | null; redirect: string | null
  noindexSource?: 'meta' | 'header' | 'both'
  sitemap: 'yes' | 'no' | 'unknown'; inlinks: number; ttfbMs: number | null
  bytes: number | null; findings: Finding[]; inlinkRecords?: number[]
  html: {
    title: string; description: string; h1: string[]; headings: number[]; noindexMeta?: string
    images: number; missingAlt: number; internal: number; external: number
    schemas: string[]; blocks: number; accessibilityChecked: boolean; signals?: PageSignals
    content?: {
      paragraphs: number; words: number; actions: number; genericLinks: number; fields: number; required: number
      largestForm: number; formsWithoutSubmit: number
    }
  } | null
}
export function canRepairNoindex(page: PageObservation) {
  return page.status === 200 && page.robots === 'allow' && page.noindex === 'yes' && page.noindexSource === 'meta' &&
    page.canonical === page.url && !!page.html?.noindexMeta && simpleNoindex(page.html.noindexMeta)
}
export type Layout = {
  width: number; height: number; layoutWidth: number; overflow: number
  targets: number; smallTargets: number; smallText: number; textBlocks: number; truncated: boolean
  regions: { kind: 'heading' | 'action' | 'image' | 'text'; x: number; y: number; width: number; height: number }[]
}
export type Lab = {
  device: string; measured: string; performance: number | null; accessibility: number | null
  lcpMs: number | null; cls: number | null; tbtMs: number | null
  opportunities?: { title: string; ms: number }[]
}
export type FieldData = {
  device: string; period: string; lcpMs: number | null; cls: number | null; inpMs: number | null
}
export const goodP75 = { lcpMs: 2500, inpMs: 200, cls: 0.1 }
export type Vitals = {
  lab: Lab | null; field: FieldData | null; notes: string[]
}
export type BrowserCheck = Pick<PageObservation, 'canonical' | 'noindex' | 'findings'> & {
  html: NonNullable<PageObservation['html']>
  lab: Lab | null; assets: number; omitted: number; blocked: number; scriptErrors: number
  layouts?: Layout[]
}
export type Suggestion = { code: string; action: string; verify: string }
export const assistantModes = ['explain', 'implement', 'verify', 'prioritize'] as const
export type AssistantFocus = { mode: typeof assistantModes[number]; code: string }
export type IndexResult = {
  records: number
  inspection_known: number
  coverage: { intent: Record<string, number>; expected_target: { matched: number; mismatched: number; unobserved: number } }
  target_blockers: { distinct_targets: number }
  findings: { template: string; code: string; level: string; count: number; examples: { record: number; target_record: number | null }[] }[]
}
type SearchMetrics = { clicks: number; impressions: number; ctr_pct: number | null }
type SearchChange = { clicks: number; impressions: number; ctr_pp: number | null }
export type PageTraffic = {
  record: number
  prior: Pick<SearchMetrics, 'clicks' | 'impressions'>
  current: Pick<SearchMetrics, 'clicks' | 'impressions'>
}
export type SearchResult = {
  dates: { current: string[]; prior: string[] }
  originOnly?: boolean
  linked?: { runId: number; pages: PageTraffic[] }
  totals: { prior: SearchMetrics; current: SearchMetrics; delta: SearchChange }
  dimensions: string[]; by: string; segment_count: number
  segments: {
    prior_record: number | null; current_record: number | null
    prior: SearchMetrics | null; current: SearchMetrics | null; delta: SearchChange | null
    bridge?: { overlap: string; matched_totals: SearchResult['totals'] | null } | undefined
  }[]
  quality: { prior: { at_row_limit: boolean | null }; current: { at_row_limit: boolean | null } }
  bridge: {
    overlap: string; matched_keys: number; matched_gains: number; matched_losses: number
    prior_only_clicks: number; current_only_clicks: number
  }
}
export type CitationResult = {
  runs: number
  groups: {
    engine: string; market: string; date: string; assessed: number; cited: number; mention_only: number
    excluded: number; citation_pct: number | null; prompts: { equal_weight_citation_pct: number | null }
  }[]
  comparison?: { shared_prompts: number; delta_pp: number | null } | undefined
}
export type InspectionResult = {
  url: string; verdict: string; coverage: string | null; lastCrawl: string | null
  robots: string | null; indexing: string | null; fetchState: string | null
  googleCanonical: string | null; userCanonical: string | null
}
export const indexStates = ['indexed', 'excluded', 'error', 'unknown', 'failed', 'skipped', 'pending'] as const
export type IndexState = typeof indexStates[number]
export type IndexCapture = {
  id: number; siteId: number; property: string; runId: number | null; evidenceId: number | null
  created: string; finished: string | null; stopped: string | null; total: number
  counts: Record<IndexState, number>
}
export type IndexReading = {
  reportId: number; record: number; url: string; observed: string | null; state: IndexState
  issue: string | null; result: InspectionResult | null
}
export type IndexSample = {
  id: number; siteId: number; property: string
  rows: (IndexReading & { seenBefore: boolean; wasIndexed: boolean })[]
  overlaps: { id: number; shared: number }[]
}
export type AnalyticsResult = {
  host: string; start: string; end: string; timeZone: string
  activeUsers: number; sessions: number; keyEvents: number; warnings: string[]
}
export type Evidence =
  | { kind: 'inventory'; result: IndexResult }
  | { kind: 'search'; result: SearchResult }
  | { kind: 'inspection'; result: InspectionResult }
  | { kind: 'analytics'; result: AnalyticsResult }
  | { kind: 'traffic'; result: TrafficReport }
  | { kind: 'seo'; result: SeoReport }
  | { kind: 'citations'; result: CitationResult }
  | { kind: 'vitals'; result: Vitals }
export type Audit = {
  url: string; captured: string; limitPages: number; pages: PageObservation[]
  robots: string; sitemap: string; notes: string[]; index: IndexResult | null; vitals: Vitals
  browser?: BrowserCheck
  coverage?: CrawlCounts & { reason: string; limitedLinks: boolean; resumed: boolean }
}

export function allFindings(audit: Audit) {
  return audit.pages.flatMap(page => page.findings.map(finding => ({ ...finding, url: page.url })))
    .sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity))
}

const signalRules = new Set(['viewport', 'zoom', 'image-size', 'sync-script', 'share-tags', 'article-links', 'dead-link'])
const fieldRules = new Map<string, keyof typeof goodP75>([
  ['field-LCP (ms)', 'lcpMs'], ['field-INP (ms)', 'inpMs'], ['field-CLS', 'cls'],
])

function freshPageOrRemoval(page: PageObservation) {
  return page.robots === 'allow' && ((page.status === 200 && page.html !== null) || page.status === 404 || page.status === 410)
}

export function recheckIndex(before: Audit, after: Audit) {
  const pages = new Map(after.pages.map(page => [page.url, page]))
  const titles = new Map<string, string>()
  const incomplete = new Set<string>()
  const verifiedLinks = new Map<string, boolean>()
  for (const page of before.pages) {
    const next = pages.get(page.url)
    if (page.html?.title) {
      titles.set(page.url, page.html.title)
      if (!next?.html?.title) incomplete.add(page.html.title)
    }
    if (page.status !== 404 && page.status !== 410) continue
    for (const record of page.inlinkRecords ?? []) {
      const source = before.pages[record - 1]
      if (source && verifiedLinks.get(source.url) !== false) {
        verifiedLinks.set(source.url, !!next?.inlinkRecords && freshPageOrRemoval(next))
      }
    }
  }
  return { pages, titles, incomplete, verifiedLinks }
}

export function recheckRule(before: Audit, after: Audit, url: string, code: string, index = recheckIndex(before, after)) {
  const page = index.pages.get(url)
  if (!page || before.url !== after.url) return 'unverified'
  const metric = fieldRules.get(code)
  if (metric) {
    const prior = before.vitals.field, current = after.vitals.field
    const end = prior?.period.split(' to ')[1]
    const start = current?.period.split(' to ')[0]
    if (!prior || !current || prior.device !== current.device || !end || !start || start <= end ||
        prior[metric] === null || current[metric] === null) return 'unverified'
    return current[metric] > goodP75[metric] ? 'recurring' : 'notSeen'
  }
  if (page.findings.some(f => f.code === code)) return 'recurring'
  if (before.index?.findings.some(f => f.code === code)) {
    // A capped example list cannot tell us which original sources are now clear.
    if (!after.index || after.index.findings.some(f => f.code === code && f.count > f.examples.length)) return 'unverified'
    if (code === 'sitemap_conflict') {
      return page.sitemap !== 'unknown' && freshPageOrRemoval(page) ? 'notSeen' : 'unverified'
    }
    const target = index.pages.get(page.redirect ?? page.canonical ?? '')
    if (!target || target === page || !target.html || target.status !== 200 || target.robots !== 'allow' ||
        target.noindex !== 'no' || target.canonical !== target.url) return 'unverified'
    return 'notSeen'
  }
  const html = page.html
  if (page.robots !== 'allow' || page.status !== 200 || !html) return 'unverified'
  if (code.startsWith('html-') && !html.accessibilityChecked) return 'unverified'
  if (signalRules.has(code) && !html.signals) return 'unverified'
  if (code === 'share-tags' && html.signals?.sharing.length !== shareFields.length) return 'unverified'
  if (code === 'article-links' && (!html.signals?.article || !html.signals.onwardLinks)) return 'unverified'
  if ((code === 'json-ld' || code === 'schema-profile') && !html.blocks) return 'unverified'
  if (code === 'canonical-other' && !page.canonical) return 'unverified'
  if (code === 'slow-response' && page.ttfbMs === null) return 'unverified'
  if (code === 'duplicate-title') {
    const title = index.titles.get(url)
    if (!title || index.incomplete.has(title)) return 'unverified'
  }
  if (code === 'dead-link') {
    if (before.coverage?.limitedLinks || after.coverage?.limitedLinks) return 'unverified'
    if (!index.verifiedLinks.get(url)) return 'unverified'
  }
  return 'notSeen'
}

export function compareAudits(before: Audit, after: Audit) {
  const responses: string[] = []
  const comparable = new Set<string>()
  const priorPages = new Map(before.pages.map(p => [p.url, p]))
  for (const page of after.pages) {
    const prior = priorPages.get(page.url)
    if (prior?.status && page.status && prior.status !== page.status) {
      responses.push(`${page.url} | HTTP ${prior.status} to ${page.status}`)
    }
    if (page.html?.accessibilityChecked && prior?.html?.accessibilityChecked) comparable.add(page.url)
  }
  const differences = (audit: Audit, other: Audit) => {
    const index = recheckIndex(audit, other)
    return [...new Set(allFindings(audit)
      .filter(f => comparable.has(f.url) && f.category !== 'Performance' &&
        !audit.index?.findings.some(group => group.code === f.code) && recheckRule(audit, other, f.url, f.code, index) === 'notSeen')
      .map(f => `${f.url} | ${f.code}`))]
  }
  return {
    comparable: comparable.size, responses,
    added: differences(after, before),
    removed: differences(before, after),
  }
}
