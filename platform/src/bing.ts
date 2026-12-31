import { z } from 'zod'
import { bingCallbackPath } from './contracts.ts'
import { UserError } from './errors.ts'
import { pendingGrants, providerJson, trafficRead } from './providers.ts'
import { aggregateWindow, checkTrafficEnd, windowsFor } from './traffic.ts'
import type { Dates, Period, TrafficReport, TrafficWindow } from './traffic.ts'

export const bingOAuth = 'https://www.bing.com/webmasters/oauth/'
export const bingScope = 'webmaster.read'
const token = z.object({
  access_token: z.string().min(1).max(16384), token_type: z.string().toLowerCase().pipe(z.literal('bearer')),
  scope: z.string().toLowerCase().pipe(z.literal(bingScope)).optional(),
})
const traffic = z.object({ d: z.array(z.object({
  Date: z.string().max(48), Clicks: z.int().nonnegative(), Impressions: z.int().nonnegative(),
})).min(1).max(10000) })

function bingDay(text: string) {
  if (z.iso.datetime({ offset: true }).safeParse(text).success) return text.slice(0, 10)
  // Bing JSON represents an instant in milliseconds with an optional local UTC offset.
  const value = /^\/Date\((\d{10,13})(?:([+-])(\d\d)(\d\d))?\)\/$/.exec(text)
  if (!value) throw new UserError('Invalid Bing reporting date.')
  const minutes = (value[2] === '-' ? -1 : 1) * (Number(value[3] ?? 0) * 60 + Number(value[4] ?? 0))
  if (Math.abs(minutes) > 14 * 60 || Number(value[4]) > 59) throw new UserError('Invalid Bing date offset.')
  return new Date(Number(value[1]) + minutes * 60_000).toISOString().slice(0, 10)
}

export function bingReport(data: unknown, host: string, options: Period): TrafficReport {
  const parsed = traffic.safeParse(data)
  if (!parsed.success) throw new UserError('Bing returned no usable daily clicks and impressions. No report saved.')
  const { current, prior } = windowsFor(options)
  const dates = new Map<string, { clicks: number; impressions: number }>()
  for (const row of parsed.data.d) {
    const day = bingDay(row.Date)
    if (day < (prior ?? current).start || day > current.end) continue
    if (dates.has(day)) throw new UserError('Bing returned duplicate days. No report saved.')
    dates.set(day, { clicks: row.Clicks, impressions: row.Impressions })
  }
  const warnings: string[] = []
  function summarize(range: Dates): TrafficWindow {
    const result = [...dates].filter(([date]) => date >= range.start && date <= range.end)
      .sort(([a], [b]) => a.localeCompare(b))
    const incomplete = result.length !== options.days
    if (incomplete) warnings.push(`${range.start}: ${result.length}/${options.days} days reported. Totals cover observed days only; no period change calculated.`)
    const totals = { clicks: 0, impressions: 0 }
    const rows = result.map(([label, metrics]) => {
      totals.clicks += metrics.clicks
      totals.impressions += metrics.impressions
      return { kind: 'day' as const, label, metrics }
    })
    if (!Number.isSafeInteger(totals.clicks) || !Number.isSafeInteger(totals.impressions)) throw new UserError('Bing totals exceed the supported range.')
    return { ...range, metrics: rows.length ? aggregateWindow(range, totals).metrics : {}, rows, incomplete }
  }
  const latest = summarize(current)
  if (!latest.rows.length) throw new UserError('No Bing observations for the selected period. Check the verified site and dates.')
  return {
    provider: 'bing', host, timeZone: 'Bing reporting dates', warnings,
    current: latest, prior: prior && summarize(prior),
  }
}

type Flow = { teamId: number; siteId: number; site: URL; options: Period }

export async function readBing(site: URL, options: Period, access: string, request: typeof fetch) {
  const url = new URL('https://www.bing.com/webmaster/api.svc/json/GetRankAndTrafficStats')
  url.searchParams.set('siteUrl', site.origin + '/')
  const result = await request(url.href, {
    method: 'GET', headers: { Authorization: `Bearer ${access}`, Accept: 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(30_000),
  })
  return bingReport(await providerJson(result, 'Bing Webmaster Tools', 2 * 1024 * 1024), site.hostname, options)
}

export function bingAuthorization(id: string, redirect: string, state: string) {
  return bingOAuth + 'authorize?' + new URLSearchParams({
    response_type: 'code', client_id: id, redirect_uri: redirect, scope: bingScope, state,
  })
}

export function bingConnector(origin: string, env: NodeJS.ProcessEnv, request: typeof fetch) {
  const pending = pendingGrants<Flow>()
  const id = env.SITEFOLD_BING_CLIENT_ID, secret = env.SITEFOLD_BING_CLIENT_SECRET
  const redirect = origin + bingCallbackPath
  return {
    configured: !!(id && secret),
    start(session: string, teamId: number, siteId: number, site: URL, body: unknown) {
      if (!id || !secret) throw new UserError('Set up Bing Webmaster OAuth in Connections first.', 409)
      const options = z.strictObject(trafficRead).parse(body)
      checkTrafficEnd(options.end)
      const state = pending.issue(session, { teamId, siteId, site, options })
      return bingAuthorization(id, redirect, state)
    },
    take: pending.take,
    async finish(flow: Flow, code: string, checkOwner: () => void) {
      if (!id || !secret) throw new UserError('Bing OAuth settings unavailable.', 409)
      const response = await request(bingOAuth + 'token', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: id, client_secret: secret, code, redirect_uri: redirect, grant_type: 'authorization_code',
        }),
      })
      const grant = token.safeParse(await providerJson(response, 'Bing authorization', 65536))
      if (!grant.success) throw new UserError('Bing did not confirm the requested read access.')
      checkOwner()
      return readBing(flow.site, flow.options, grant.data.access_token, request)
    },
  }
}
