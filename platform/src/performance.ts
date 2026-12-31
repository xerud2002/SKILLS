import { z } from 'zod'
import { goodP75 } from './contracts.ts'
import type { FieldData, Lab, PageObservation, Vitals } from './contracts.ts'
import { messageOf, UserError } from './errors.ts'
import { add } from './page.ts'

const metric = z.number().nonnegative()
const opportunities = [
  ['render-blocking-resources', 'Review critical styles and script deferral'],
  ['unused-javascript', 'Split unused scripts by route'],
  ['unused-css-rules', 'Check unused styles at all breakpoints'],
  ['offscreen-images', 'Delay off-screen media, not the LCP image'],
  ['uses-responsive-images', 'Serve a correctly sized image candidate'],
  ['uses-optimized-images', 'Check image encoding and visual quality'],
  ['uses-text-compression', 'Check compression for text responses'],
  ['server-response-time', 'Separate application time from cache misses'],
] as const
const lighthouse = z.object({
  requestedUrl: z.string(), finalDisplayedUrl: z.string().optional(), finalUrl: z.string().optional(),
  fetchTime: z.iso.datetime({ offset: true }), runtimeError: z.unknown().optional(),
  configSettings: z.object({ formFactor: z.string().optional(), emulatedFormFactor: z.string().optional() }).optional(),
  categories: z.record(z.string(), z.object({ score: metric.max(1).nullish() })),
  audits: z.record(z.string(), z.object({ numericValue: z.number().nullish(), details: z.unknown().optional() })),
})

function matchesPage(raw: string, target: string) {
  const url = URL.parse(raw)
  if (!url) return false
  url.hash = ''
  return url.href === target
}

export function readLab(input: unknown, target: string): Lab {
  const parsed = lighthouse.safeParse(input)
  if (!parsed.success || parsed.data.runtimeError) throw new UserError('Expected a completed Lighthouse report.')
  const data = parsed.data
  if (!matchesPage(data.requestedUrl, target) ||
      !matchesPage(data.finalDisplayedUrl ?? data.finalUrl ?? data.requestedUrl, target)) {
    throw new UserError('Lighthouse did not measure this exact project page. Check the final URL.')
  }
  const score = (key: string) => {
    const value = data.categories[key]?.score
    return value == null ? null : Math.round(value * 100)
  }
  const measured = (key: string) => {
    const value = data.audits[key]?.numericValue
    return value != null && value >= 0 ? value : null
  }
  const lab = {
    device: data.configSettings?.formFactor ?? data.configSettings?.emulatedFormFactor ?? 'unspecified',
    measured: data.fetchTime, performance: score('performance'), accessibility: score('accessibility'),
    lcpMs: measured('largest-contentful-paint'), cls: measured('cumulative-layout-shift'),
    tbtMs: measured('total-blocking-time'),
    opportunities: opportunities.flatMap(([id, title]) => {
      const details = z.object({ overallSavingsMs: metric.positive() }).safeParse(data.audits[id]?.details)
      return details.success ? [{ title, ms: details.data.overallSavingsMs }] : []
    }).sort((a, b) => b.ms - a.ms),
  }
  if (lab.performance === null && lab.lcpMs === null && lab.cls === null && lab.tbtMs === null) {
    throw new UserError('No supported Lighthouse performance measurements were supplied.')
  }
  return lab
}

const date = z.object({ year: z.int(), month: z.int().min(1).max(12), day: z.int().min(1).max(31) })
  .transform(d => [d.year, String(d.month).padStart(2, '0'), String(d.day).padStart(2, '0')].join('-'))
  .pipe(z.iso.date())
const p75 = z.object({ percentiles: z.object({
  p75: z.union([metric, z.string().regex(/^\d+(\.\d+)?$/).transform(Number).pipe(metric)]),
}) }).optional()
const record = z.object({
  key: z.object({ url: z.string(), formFactor: z.string().optional() }),
  collectionPeriod: z.object({ firstDate: date, lastDate: date }),
  metrics: z.object({ largest_contentful_paint: p75, cumulative_layout_shift: p75, interaction_to_next_paint: p75 }),
})

export function readField(input: unknown, target: string): FieldData {
  const result = record.safeParse(input)
  if (!result.success || !matchesPage(result.data.key.url, target)) {
    throw new UserError('Expected a CrUX URL record for this exact page, not origin data.')
  }
  const { key, collectionPeriod, metrics } = result.data
  if (!Object.values(metrics).some(Boolean) || collectionPeriod.firstDate > collectionPeriod.lastDate) {
    throw new UserError('No valid Core Web Vitals period was supplied.')
  }
  return {
    device: key.formFactor ?? 'all devices', period: `${collectionPeriod.firstDate} to ${collectionPeriod.lastDate}`,
    lcpMs: metrics.largest_contentful_paint?.percentiles.p75 ?? null,
    cls: metrics.cumulative_layout_shift?.percentiles.p75 ?? null,
    inpMs: metrics.interaction_to_next_paint?.percentiles.p75 ?? null,
  }
}

export function importVitals(data: unknown, target: string): Vitals {
  if (typeof data !== 'object' || !data) throw new UserError('Supply a Lighthouse, PageSpeed or CrUX JSON file.')
  if ('record' in data) return { lab: null, field: readField(data.record, target), notes: [] }
  return { lab: readLab('lighthouseResult' in data ? data.lighthouseResult : data, target), field: null, notes: [] }
}

async function query(request: typeof fetch, url: URL, provider: string, key: string, body?: object) {
  const response = await request(url, {
    headers: { 'X-Goog-Api-Key': key, 'Content-Type': 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(65_000),
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
  })
  if (!response.ok) {
    if (provider === 'CrUX' && response.status === 404) throw new UserError('CrUX: no public field record for this URL.')
    throw new UserError(`${provider} returned HTTP ${response.status}. Check authorization and quota.`)
  }
  return response.json()
}

export async function fetchVitals(target: string, pageSpeedKey?: string, cruxKey?: string, check?: () => void,
  request = fetch): Promise<Vitals> {
  const vitals: Vitals = { lab: null, field: null, notes: [] }
  if (pageSpeedKey) {
    const url = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed')
    url.searchParams.set('url', target)
    url.searchParams.set('strategy', 'mobile')
    for (const category of ['performance', 'accessibility']) url.searchParams.append('category', category)
    try {
      const data = await query(request, url, 'PageSpeed', pageSpeedKey)
      const lab = readLab(data.lighthouseResult, target)
      if (lab.device !== 'mobile') throw new UserError('PageSpeed did not confirm a mobile lab run.')
      vitals.lab = lab
    } catch (error) {
      vitals.notes.push(messageOf(error, 'PageSpeed did not return usable lab measurements.'))
    }
  }
  if (cruxKey) {
    check?.()
    const url = new URL('https://chromeuxreport.googleapis.com/v1/records:queryRecord')
    try {
      const data = await query(request, url, 'CrUX', cruxKey, { url: target, formFactor: 'PHONE',
        metrics: ['largest_contentful_paint', 'interaction_to_next_paint', 'cumulative_layout_shift'] })
      const field = readField(data.record, target)
      if (field.device !== 'PHONE') throw new UserError('CrUX did not confirm phone measurements.')
      vitals.field = field
    } catch (error) {
      vitals.notes.push(messageOf(error, 'CrUX did not return usable field data.'))
    }
  }
  return vitals
}

export async function liveVitals(page: PageObservation, pageSpeedKey?: string, cruxKey?: string, check?: () => void,
  request = fetch): Promise<Vitals> {
  const vitals = await fetchVitals(page.url, pageSpeedKey, cruxKey, check, request)
  const field = vitals.field
  if (field) {
    for (const [key, value, good, fix] of [
      ['LCP (ms)', field.lcpMs, goodP75.lcpMs, 'Inspect the largest element and its request delay.'],
      ['INP (ms)', field.inpMs, goodP75.inpMs, 'Profile long interaction handlers and reduce main-thread work.'],
      ['CLS', field.cls, goodP75.cls, 'Identify unstable elements and reserve space for media.'],
    ] as const) {
      if (value !== null && value > good) add(page, 'Performance', 'Medium', `field-${key}`,
        `${key} above the good threshold`, `CrUX phone p75: ${value}; threshold ${good}.`, fix,
        'Repeat with the same device and URL after a new field collection period.')
    }
  }
  return vitals
}
