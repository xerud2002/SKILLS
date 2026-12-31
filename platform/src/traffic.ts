import { latestGoogleEnd, offsetDay } from './contracts.ts'
import { UserError } from './errors.ts'

export const firebaseEngines = ['firestore', 'realtime'] as const
export type FirebaseEngine = typeof firebaseEngines[number]
export const fileSources = ['bing', 'yahoo', 'googleAds', 'microsoftAds', 'metaAds', 'tiktokAds', 'linkedinAds',
  'youtube', 'email', 'crm', 'firebase', 'other'] as const
export const trafficNames = {
  ga4: 'GA4 acquisition', bing: 'Bing Webmaster Tools', yahoo: 'Yahoo',
  firestore: 'Cloud Firestore', realtime: 'Realtime Database', firebase: 'Firebase export',
  googleAds: 'Google Ads', microsoftAds: 'Microsoft Ads', metaAds: 'Meta Ads', tiktokAds: 'TikTok Ads',
  linkedinAds: 'LinkedIn Ads', youtube: 'YouTube', email: 'Email', crm: 'CRM / sales', other: 'Other source',
  business: 'Google Business Profile',
}
export const aggregateMetrics = {
  impressions: 'Impressions', clicks: 'Clicks', views: 'Views', sessions: 'Sessions',
  convertedSessions: 'Converted sessions', conversions: 'Conversions', leads: 'Leads',
  signUps: 'Sign-ups', bookings: 'Bookings', purchases: 'Purchases', calls: 'Calls',
}
export const profileMetrics = {
  WEBSITE_CLICKS: 'Website clicks', CALL_CLICKS: 'Call button clicks', BUSINESS_DIRECTION_REQUESTS: 'Direction requests',
  BUSINESS_BOOKINGS: 'Bookings', MESSAGING_CLICKS: 'Message button clicks',
  BUSINESS_IMPRESSIONS_DESKTOP_MAPS: 'Maps / desktop', BUSINESS_IMPRESSIONS_MOBILE_MAPS: 'Maps / mobile',
  BUSINESS_IMPRESSIONS_DESKTOP_SEARCH: 'Search / desktop', BUSINESS_IMPRESSIONS_MOBILE_SEARCH: 'Search / mobile',
}
export const metricLabels = {
  ...aggregateMetrics, activeUsers: 'Active users', engagedSessions: 'Engaged sessions', eventCount: 'Event count',
  keyEvents: 'Key events', sessionKeyEventRate: 'Session key event rate', clickEvents: 'GA4 click events',
  ctr: 'Click-through rate', convertedRate: 'Converted session rate', ...profileMetrics,
}
export type Metric = keyof typeof metricLabels
export type Metrics = Partial<Record<Metric, number>>
export type Period = { end: string; days: 7 | 28; compare: boolean }
export type Dates = { start: string; end: string }
export type TrafficRow = {
  kind: 'day' | 'source' | 'event' | 'device'; label: string; channel?: string; metrics: Metrics
}
export type TrafficWindow = Dates & { metrics: Metrics; rows: TrafficRow[]; incomplete?: boolean }
export type TrafficReport = {
  provider: Exclude<keyof typeof trafficNames, 'business'>; host: string; timeZone: string
  current: TrafficWindow; prior: TrafficWindow | null; warnings: string[]
}
export type BusinessReport = Dates & { host: string; rows: { date: string; metrics: Metrics }[] }
export const aiLabels = ['ChatGPT', 'Perplexity', 'Gemini', 'Copilot', 'Claude', 'Grok', 'DeepSeek'] as const

export function windowsFor({ end, days, compare }: Period) {
  const window = (last: string) => ({ start: offsetDay(last, 1 - days), end: last })
  return { current: window(end), prior: compare ? window(offsetDay(end, -days)) : null }
}

export function validTimeZone(timeZone: string) {
  if (!/^[A-Za-z][A-Za-z0-9_+/-]{0,79}$/.test(timeZone)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone })
    return true
  } catch (error) {
    if (error instanceof RangeError) return false
    throw error
  }
}

export function checkTrafficEnd(end: string) {
  if (end < '2000-01-01' || end > latestGoogleEnd()) {
    throw new UserError('Use a reporting end date from 2000 and at least three days ago (PT).')
  }
}

export function isRate(key: Metric) {
  return key === 'ctr' || key === 'convertedRate' || key === 'sessionKeyEventRate'
}

export function aggregateWindow(dates: Dates, counts: Metrics): TrafficWindow {
  if (!Object.keys(counts).length) throw new UserError('Supply at least one observed metric per selected period.')
  const { impressions, clicks, sessions, convertedSessions } = counts
  if (convertedSessions !== undefined && (sessions === undefined || convertedSessions > sessions)) {
    throw new UserError('Converted sessions must be a subset of measured sessions in the same period.')
  }
  const metrics = { ...counts }
  if (impressions && clicks !== undefined) metrics.ctr = clicks / impressions
  if (sessions && convertedSessions !== undefined) metrics.convertedRate = convertedSessions / sessions
  return { ...dates, metrics, rows: [] }
}

export const csvHeader = 'metric,current,previous'
export function countsTemplate(profile: boolean) {
  const keys = Object.keys(profile ? profileMetrics : aggregateMetrics)
  return [csvHeader, ...keys.map(key => `${key},,`), ''].join('\r\n')
}

// This template deliberately accepts no free text, arbitrary columns or formula cells.
export function readCounts(text: string, profile: boolean, period: Period) {
  const allowed = profile ? profileMetrics : aggregateMetrics
  const lines = text.replace(/^\uFEFF/, '').replace(/\r?\n$/, '').split(/\r?\n/)
  if (new TextEncoder().encode(text).byteLength > 8192 || lines.shift() !== csvHeader || lines.length > Object.keys(allowed).length) {
    throw new UserError(`Use the unmodified ${csvHeader} template, up to 8 KiB.`)
  }
  const current: Metrics = {}, prior: Metrics = {}
  const seen = new Set<string>()
  for (const [i, line] of lines.entries()) {
    const cells = line.split(',')
    const [key, now, before] = cells
    if (!key || !Object.hasOwn(allowed, key) || seen.has(key) || cells.length !== 3 ||
        now === undefined || before === undefined || (!period.compare && before)) {
      throw new UserError(`Check the metric, columns or previous period on line ${i + 2}. Use each metric once.`)
    }
    seen.add(key)
    function count(raw: string) {
      const number = Number(raw)
      if (!/^\d+$/.test(raw) || !Number.isSafeInteger(number)) {
        throw new UserError(`Use non-negative whole counts or leave the cell empty on line ${i + 2}.`)
      }
      return number
    }
    if (now) current[key as Metric] = count(now)
    if (before) prior[key as Metric] = count(before)
  }
  const dates = windowsFor(period)
  return {
    current: aggregateWindow(dates.current, current),
    prior: dates.prior && aggregateWindow(dates.prior, prior),
  }
}
