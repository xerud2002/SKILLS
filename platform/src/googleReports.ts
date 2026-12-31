import { z } from 'zod'
import type { AnalyticsResult, InspectionResult } from './contracts.ts'
import { UserError } from './errors.ts'
import { zone } from './providers.ts'
import { aiLabels, windowsFor } from './traffic.ts'
import type { Dates, Metric, Metrics, Period, TrafficReport, TrafficRow, TrafficWindow } from './traffic.ts'

type Read = (endpoint: string, service: string, body: object) => Promise<unknown>
const state = z.string().regex(/^[A-Z0-9_]{1,64}$/).optional()
const inspection = z.object({
  inspectionResult: z.object({
    indexStatusResult: z.object({
      verdict: z.enum(['PASS', 'FAIL', 'NEUTRAL', 'PARTIAL', 'VERDICT_UNSPECIFIED']),
      coverageState: z.string().trim().min(1).max(250).regex(/^[^@/\\?\x00-\x1f]+$/).optional(),
      robotsTxtState: state, indexingState: state, pageFetchState: state,
      lastCrawlTime: z.iso.datetime({ offset: true }).optional(),
      googleCanonical: z.url().optional(), userCanonical: z.url().optional(),
    }),
  }),
})

export async function inspectIndex(read: Read, property: string, url: string, known: string[]): Promise<InspectionResult> {
  const response = await read('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', 'URL Inspection', {
    siteUrl: property, inspectionUrl: url, languageCode: 'en-US',
  })
  const parsed = inspection.safeParse(response)
  if (!parsed.success) throw new UserError('Google returned no usable index status for this URL. Check it in Search Console.')
  const result = parsed.data.inspectionResult.indexStatusResult
  function canonical(value?: string) {
    if (!value) return null
    if (value === url || known.includes(value)) return value
    return 'Outside the saved URL sample. Check the exact address in Search Console.'
  }
  return {
    url, verdict: result.verdict, coverage: result.coverageState ?? null, lastCrawl: result.lastCrawlTime ?? null,
    robots: result.robotsTxtState ?? null, indexing: result.indexingState ?? null, fetchState: result.pageFetchState ?? null,
    googleCanonical: canonical(result.googleCanonical), userCanonical: canonical(result.userCanonical),
  }
}

const count = z.object({ value: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative()) })
const events = z.object({
  value: z.string().regex(/^\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?$/).transform(Number).pipe(z.number().nonnegative()),
})
const metrics = ['activeUsers', 'sessions', 'keyEvents'] as const
const metadataSchema = z.object({
  timeZone: zone, emptyReason: z.string().optional(),
  subjectToThresholding: z.boolean().optional(), dataLossFromOtherRow: z.boolean().optional(),
  samplingMetadatas: z.array(z.unknown()).optional(), dataTruncationReasons: z.array(z.unknown()).optional(),
  schemaRestrictionResponse: z.object({ activeMetricRestrictions: z.array(z.unknown()).optional() }).optional(),
})
function analyticsWarnings(metadata: z.infer<typeof metadataSchema>) {
  if (metadata.schemaRestrictionResponse?.activeMetricRestrictions?.length) {
    throw new UserError('GA4 restricted the requested metrics. No report saved.')
  }
  const warnings: string[] = []
  if (metadata.subjectToThresholding) warnings.push('Google privacy thresholds may hide data.')
  if (metadata.samplingMetadatas?.length) warnings.push('GA4 reports sampling. Counts may be estimates.')
  if (metadata.dataLossFromOtherRow) warnings.push('Some dimensions were grouped into an “other” row.')
  if (metadata.dataTruncationReasons?.length) warnings.push('GA4 truncated data in this period.')
  return warnings
}
const hostFilter = (host: string) =>
  ({ filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: host, caseSensitive: true } } })
const analytics = z.object({
  dimensionHeaders: z.tuple([z.object({ name: z.literal('hostName') })]),
  metricHeaders: z.tuple([
    z.object({ name: z.literal(metrics[0]) }), z.object({ name: z.literal(metrics[1]) }), z.object({ name: z.literal(metrics[2]) }),
  ]),
  rowCount: z.literal(1),
  rows: z.tuple([z.object({
    dimensionValues: z.tuple([z.object({ value: z.string() })]),
    metricValues: z.tuple([count, count, events]),
  })]),
  metadata: metadataSchema,
})

export async function readAnalytics(read: Read, propertyId: string, host: string, start: string, end: string): Promise<AnalyticsResult> {
  const endpoint = `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`
  const response = await read(endpoint, 'Google Analytics 4', {
    dateRanges: [{ startDate: start, endDate: end }], dimensions: [{ name: 'hostName' }],
    dimensionFilter: hostFilter(host),
    metrics: metrics.map(name => ({ name })), limit: '1',
  })
  const parsed = analytics.safeParse(response)
  if (!parsed.success || parsed.data.rows[0].dimensionValues[0].value !== host || parsed.data.metadata.emptyReason) {
    throw new UserError('No usable GA4 row for this exact hostname. Check the property ID, tag, consent and date range. No report saved.')
  }
  const { rows, metadata } = parsed.data
  const [users, sessions, keyEvents] = rows[0].metricValues
  return {
    host, start, end, timeZone: metadata.timeZone, warnings: analyticsWarnings(metadata),
    activeUsers: users.value, sessions: sessions.value, keyEvents: keyEvents.value,
  }
}

const eventNames = new Set([
  'click', 'outbound_click', 'cta_click', 'phone_click', 'click_to_call', 'whatsapp_click', 'email_click',
  'file_download', 'form_start', 'form_submit', 'generate_lead', 'request_quote', 'sign_up', 'book_appointment',
  'view_item', 'add_to_cart', 'begin_checkout', 'purchase', 'refund', 'subscribe',
])
const channels = new Set(['Direct', 'Organic Search', 'Paid Search', 'Referral', 'Organic Social', 'Paid Social',
  'Email', 'Affiliates', 'Display', 'Paid Video', 'Organic Video', 'Audio', 'Paid Other', 'Organic Shopping',
  'Paid Shopping', 'Cross-network', 'Mobile Push Notifications', 'SMS', 'Unassigned', 'AI Assistants'])
const devices = new Set(['desktop', 'mobile', 'tablet', 'smart tv'])
const sources = new Map<string, string>()
for (const [group, ...aliases] of [
  [aiLabels[0], 'chatgpt', 'chatgpt.com', 'chat.openai.com'],
  [aiLabels[1], 'perplexity', 'perplexity.ai', 'www.perplexity.ai'],
  [aiLabels[2], 'gemini', 'gemini.google.com', 'bard.google.com'],
  [aiLabels[3], 'copilot', 'copilot.microsoft.com', 'copilot.cloud.microsoft'],
  [aiLabels[4], 'claude', 'claude.ai'], [aiLabels[5], 'grok', 'grok.com'], [aiLabels[6], 'deepseek', 'chat.deepseek.com'],
  ['Google', 'google', 'google.com', 'www.google.com'], ['Bing', 'bing', 'bing.com', 'www.bing.com'],
  ['Yahoo', 'yahoo', 'yahoo.com', 'search.yahoo.com', 'r.search.yahoo.com', 'uk.search.yahoo.com'],
  ['DuckDuckGo', 'duckduckgo', 'duckduckgo.com'], ['Ecosia', 'ecosia', 'ecosia.org'],
  ['Facebook', 'facebook', 'fb', 'facebook.com', 'l.facebook.com', 'm.facebook.com', 'lm.facebook.com'],
  ['Instagram', 'ig', 'instagram', 'instagram.com', 'l.instagram.com'], ['LinkedIn', 'linkedin', 'linkedin.com', 'lnkd.in'],
  ['YouTube', 'youtube', 'youtube.com', 'www.youtube.com', 'youtu.be'], ['TikTok', 'tiktok', 'tiktok.com', 'www.tiktok.com'],
  ['Reddit', 'reddit', 'reddit.com', 'www.reddit.com'], ['X / Twitter', 'twitter', 'x.com', 'twitter.com', 't.co'],
  ['Pinterest', 'pinterest', 'pinterest.com'], ['Direct', '(direct)'], ['Unassigned', '(not set)', '(other)'],
] as const) for (const alias of aliases) sources.set(alias, group)

type Query = { kind: TrafficRow['kind'] | 'total'; dimensions: string[]; metrics: Metric[]; limit: number }
const queries: Query[] = [
  { kind: 'total', dimensions: [], limit: 1,
    metrics: ['sessions', 'activeUsers', 'engagedSessions', 'views', 'eventCount', 'keyEvents', 'sessionKeyEventRate'] },
  { kind: 'source', dimensions: ['sessionSource', 'sessionDefaultChannelGroup'], metrics: ['sessions', 'engagedSessions', 'keyEvents'], limit: 2500 },
  { kind: 'event', dimensions: ['eventName'], metrics: ['eventCount', 'keyEvents'], limit: eventNames.size },
  { kind: 'day', dimensions: ['date'], metrics: ['sessions', 'views', 'keyEvents'], limit: 28 },
  { kind: 'device', dimensions: ['deviceCategory'], metrics: ['sessions', 'engagedSessions', 'keyEvents'], limit: 16 },
]
const apiMetric = (key: Metric) => key === 'views' ? 'screenPageViews' : key
const headers = z.array(z.object({ name: z.string() }))
const batchResponse = z.object({ reports: z.array(z.object({
  dimensionHeaders: headers, metricHeaders: headers, metadata: metadataSchema,
  rowCount: z.int().nonnegative().optional(),
  rows: z.array(z.object({
    dimensionValues: z.array(z.object({ value: z.string().max(2048) })),
    metricValues: z.array(z.object({ value: z.string().min(1).max(64) })),
  })).max(2500).optional(),
})).length(queries.length) })

function groupLabel(kind: TrafficRow['kind'], value: string, range: Dates) {
  if (kind === 'source') return sources.get(value.toLowerCase()) ?? 'Other sources'
  if (kind === 'device') return devices.has(value) ? value : 'Other devices'
  if (kind === 'event' && eventNames.has(value)) return value
  if (kind === 'day' && /^\d{8}$/.test(value)) {
    const date = `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6)}`
    if (z.iso.date().safeParse(date).success && date >= range.start && date <= range.end) return date
  }
  throw new UserError('GA4 returned a date or event outside the requested selection.')
}

export async function readAcquisition(read: Read, propertyId: string, host: string, options: Period): Promise<TrafficReport> {
  const endpoint = `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:batchRunReports`
  const warnings = new Set<string>()
  let timeZone = ''
  async function period(range: Dates): Promise<TrafficWindow> {
    const requests = queries.map(query => ({
      dateRanges: [{ startDate: range.start, endDate: range.end }],
      dimensions: ['hostName', ...query.dimensions].map(name => ({ name })),
      metrics: query.metrics.map(key => ({ name: apiMetric(key) })), limit: String(query.limit),
      dimensionFilter: query.kind === 'event' ? { andGroup: { expressions: [hostFilter(host), {
        filter: { fieldName: 'eventName', inListFilter: { values: [...eventNames], caseSensitive: true } },
      }] } } : hostFilter(host),
    }))
    const parsed = batchResponse.safeParse(await read(endpoint, 'Google Analytics 4', { requests }))
    if (!parsed.success) throw new UserError('GA4 returned incompatible acquisition reports. No report saved.')
    const totals: Metrics = {}
    const groups = new Map<string, TrafficRow>()
    let incomplete = false
    for (const [i, report] of parsed.data.reports.entries()) {
      const { kind, metrics, limit } = queries[i]!
      const { metadata, rows = [], rowCount } = report
      timeZone ||= metadata.timeZone
      if (rowCount && rowCount > limit) {
        throw new UserError(`GA4 exceeded the ${limit} ${kind} row limit. Use a shorter period. No partial report saved.`)
      }
      if (timeZone !== metadata.timeZone || (rowCount ?? 0) !== rows.length || rows.length > limit ||
          (metadata.emptyReason && rows.length) ||
          report.dimensionHeaders.length !== requests[i]!.dimensions.length ||
          report.dimensionHeaders.some(({ name }, j) => name !== requests[i]!.dimensions[j]!.name) ||
          report.metricHeaders.length !== metrics.length ||
          report.metricHeaders.some(({ name }, j) => name !== apiMetric(metrics[j]!))) {
        throw new UserError('GA4 rows, headers or time zones do not match. Check report size and property settings.')
      }
      for (const warning of analyticsWarnings(metadata)) warnings.add(`${range.start}: ${warning}`)
      if (metadata.dataTruncationReasons?.length) incomplete = true
      if (!rows.length) {
        if (kind === 'total') throw new UserError('No GA4 totals for this hostname and period. Check tag coverage or try one period.')
        warnings.add(`${range.start}: no ${kind} rows returned. Missing observations are not zeros.`)
      }
      if (kind === 'day' && rows.length < options.days) {
        incomplete = true
        warnings.add(`${range.start}: ${rows.length}/${options.days} GA4 days reported. Missing days are unknown.`)
      }
      const seen = new Set<string>()
      for (const { dimensionValues, metricValues } of rows) {
        const dimensions = dimensionValues.map(d => d.value)
        const identity = JSON.stringify(dimensions)
        if (dimensions.length !== report.dimensionHeaders.length || dimensions[0] !== host || seen.has(identity) ||
            metricValues.length !== metrics.length) throw new UserError('GA4 returned duplicate or mismatched observations.')
        seen.add(identity)
        let target = totals
        if (kind !== 'total') {
          const label = groupLabel(kind, dimensions[1]!, range)
          const channel = kind === 'source' ? (channels.has(dimensions[2]!) ? dimensions[2]! : 'Other channels') : undefined
          const key = `${kind}:${label}:${channel ?? ''}`
          const group = groups.get(key) ?? { kind, label, ...(channel && { channel }), metrics: {} }
          groups.set(key, group)
          target = group.metrics
        }
        for (const [j, key] of metrics.entries()) {
          const decimal = key === 'keyEvents' || key === 'sessionKeyEventRate'
          const reading = (decimal ? events : count).safeParse(metricValues[j])
          if (!reading.success) throw new UserError('GA4 returned an invalid metric.')
          const value = (target[key] ?? 0) + reading.data.value
          if (value > Number.MAX_SAFE_INTEGER || (key === 'sessionKeyEventRate' && value > 1)) {
            throw new UserError('GA4 metric outside its supported range.')
          }
          target[key] = value
        }
        if (kind === 'event' && dimensions[1] === 'click') totals.clickEvents = target.eventCount!
      }
    }
    if (!totals.sessions) delete totals.sessionKeyEventRate
    return { ...range, metrics: totals, rows: [...groups.values()], incomplete }
  }
  const dates = windowsFor(options)
  const current = await period(dates.current)
  const prior = dates.prior && await period(dates.prior)
  return { provider: 'ga4', host, timeZone, current, prior, warnings: [...warnings] }
}
