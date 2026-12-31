import { z } from 'zod'
import { offsetDay } from './contracts.ts'
import { UserError } from './errors.ts'
import { profileMetrics } from './traffic.ts'
import type { BusinessReport, Metrics } from './traffic.ts'

const listing = z.object({ name: z.string(), websiteUri: z.string().max(4096) })
const metricSeries = z.object({
  dailyMetric: z.string(), dailySubEntityType: z.never().optional(),
  timeSeries: z.object({ datedValues: z.array(z.object({
    date: z.object({ year: z.int(), month: z.int(), day: z.int() }),
    value: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().nonnegative()).optional(),
  })).max(28).optional() }),
})
const performance = z.object({
  multiDailyMetricTimeSeries: z.array(z.object({
    dailyMetricTimeSeries: z.array(metricSeries).max(Object.keys(profileMetrics).length),
  })).max(Object.keys(profileMetrics).length),
})
const isMetric = (key: string): key is keyof typeof profileMetrics => Object.hasOwn(profileMetrics, key)

export async function readBusiness(read: (url: string, service: string) => Promise<unknown>,
  host: string, locationId: string, end: string, days: number): Promise<BusinessReport> {
  const name = `locations/${locationId}`
  const info = await read(`https://mybusinessbusinessinformation.googleapis.com/v1/${name}?readMask=name,websiteUri`,
    'Business Profile location check')
  const selected = listing.safeParse(info)
  const site = selected.success && URL.parse(selected.data.websiteUri)
  if (!site || !selected.success || selected.data.name !== name || !['http:', 'https:'].includes(site.protocol) ||
      site.username || site.password || site.port || site.hostname !== host) {
    throw new UserError('The selected Business Profile location must list this exact website hostname.')
  }
  const start = offsetDay(end, 1 - days)
  const url = new URL(`https://businessprofileperformance.googleapis.com/v1/${name}:fetchMultiDailyMetricsTimeSeries`)
  for (const metric of Object.keys(profileMetrics)) url.searchParams.append('dailyMetrics', metric)
  for (const [key, date] of Object.entries({ startDate: start, endDate: end })) {
    const parts = date.split('-')
    for (const [i, part] of ['year', 'month', 'day'].entries()) {
      url.searchParams.set(`dailyRange.${key}.${part}`, String(Number(parts[i])))
    }
  }
  const result = performance.safeParse(await read(url.href, 'Business Profile performance'))
  if (!result.success) throw new UserError('Incompatible daily Business Profile report. Check API access and location.')
  const dates = new Map<string, Metrics>()
  for (let n = 0; n < days; n++) dates.set(offsetDay(start, n), {})
  const seen = new Set<string>()
  let observed = false
  for (const group of result.data.multiDailyMetricTimeSeries) {
    for (const { dailyMetric, timeSeries } of group.dailyMetricTimeSeries) {
      if (!isMetric(dailyMetric) || seen.has(dailyMetric)) throw new UserError('Unexpected or repeated Business Profile metric.')
      seen.add(dailyMetric)
      for (const { date, value } of timeSeries.datedValues ?? []) {
        const day = `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`
        const metrics = dates.get(day)
        if (!metrics || metrics[dailyMetric] !== undefined) throw new UserError('Unexpected or repeated Business Profile date.')
        // A DatedValue with no value represents zero. A missing DatedValue is unknown.
        metrics[dailyMetric] = value ?? 0
        observed = true
      }
    }
  }
  if (!observed) throw new UserError('No daily Business Profile observations for this period.')
  return { host, start, end, rows: [...dates].map(([date, metrics]) => ({ date, metrics })) }
}
