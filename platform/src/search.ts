import { stringify } from 'csv-stringify/sync'
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library'
import { z } from 'zod'
import { readBusiness } from './business.ts'
import { analyticsScope, businessScope, googleCallbackPath, inspectionLimit, latestGoogleEnd, offsetDay, searchScope } from './contracts.ts'
import type { Evidence } from './contracts.ts'
import { UserError } from './errors.ts'
import { checkProperty } from './evidence.ts'
import { inspectIndex, readAcquisition, readAnalytics } from './googleReports.ts'
import type { GoogleSettings } from './googleSettings.ts'
import { pendingGrants, period, providerJson, trafficRead } from './providers.ts'
import { compare } from './skills.ts'
import { checkTrafficEnd } from './traffic.ts'
import { startUrl } from './transport.ts'

const rowLimit = 25_000
const property = z.string().trim().min(1).max(2048)
const propertyId = z.string().regex(/^[1-9]\d{0,19}$/)
const search = { kind: z.literal('search').default('search'), property }
const windows = z.strictObject({ ...search, ...period, checkOnly: z.literal(false).optional() })
const inspectionUrl = z.string().min(1).max(2048)
const batch = z.strictObject({
  kind: z.literal('indexing'), property, runId: z.int().positive().nullable(), authorized: z.literal(true),
  urls: z.array(inspectionUrl).min(1).max(inspectionLimit).transform(urls => [...new Set(urls)]),
})
const requestSchema = z.union([
  z.strictObject({ ...search, checkOnly: z.literal(true) }), windows,
  z.strictObject({ kind: z.literal('inspection'), property, url: inspectionUrl }), batch,
  z.strictObject({ kind: z.literal('analytics'), propertyId, ...period }),
  z.strictObject({ kind: z.literal('acquisition'), propertyId, ...trafficRead }),
  z.strictObject({ kind: z.literal('business'), locationId: propertyId, ...period,
    authorized: z.literal(true), manageConsent: z.literal(true) }),
])
const propertyAccess = z.object({
  siteUrl: z.string(), permissionLevel: z.enum(['siteOwner', 'siteFullUser', 'siteRestrictedUser']),
})
const rowsSchema = z.object({
  responseAggregationType: z.literal('byPage'),
  rows: z.array(z.object({
    keys: z.tuple([z.string().min(1).max(4096)]), clicks: z.int().nonnegative(), impressions: z.int().nonnegative(),
  })).min(1).max(rowLimit),
})
type SearchOptions = z.input<typeof windows>
type SearchWindow = { startDate: string; endDate: string }
type Sample = { runId: number; urls: string[] }

function checkSelection(options: z.infer<typeof requestSchema>, site: URL, sample?: Sample | null) {
  if (options.kind !== 'inspection' && options.kind !== 'indexing') return
  if (options.kind === 'indexing' && options.runId !== (sample?.runId ?? null)) {
    throw new UserError('The latest audit changed. Review the selection again before authorizing.', 409)
  }
  const eligible = new Set([site.href, ...(sample?.urls ?? [])])
  const urls = options.kind === 'inspection' ? [options.url] : options.urls
  for (const url of urls) {
    const page = startUrl(url)
    if (page.origin !== site.origin || page.href !== url || !eligible.has(url)) {
      throw new UserError('Select the starting URL or a page from the latest audit of this website.')
    }
    checkProperty(page, options.property)
  }
}

const originFilter = (origin: string) => `^${origin.replaceAll('.', '\\.')}/`

export async function compareWindows(options: SearchOptions, load: (period: SearchWindow) => Promise<unknown>,
  site?: { origin: string; sample: Sample | null }): Promise<Evidence> {
  const { property, end, days } = options
  const expression = site && originFilter(site.origin)
  const ids = new Map<string, number>()
  async function window(endDate: string) {
    const startDate = offsetDay(endDate, 1 - days)
    const result = rowsSchema.safeParse(await load({ startDate, endDate }))
    if (!result.success) throw new UserError('Search Console returned empty or incompatible by-page observations. No comparison saved.')
    const pages = new Map<string, { clicks: number; impressions: number }>()
    const counts = result.data.rows.map(({ keys: [key], clicks, impressions }) => {
      const page = URL.parse(key)
      if (!page || page.username || page.password || (site && (page.origin !== site.origin || !key.startsWith(site.origin + '/')))) {
        throw new UserError('Search Console returned a page outside the selected website. No comparison saved.')
      }
      checkProperty(page, property)
      pages.set(key, { clicks, impressions })
      // Keep Google's page keys out of the comparator's temporary files, preserving exact identity across windows.
      if (!ids.has(key)) ids.set(key, ids.size + 1)
      return { Page: ids.get(key), Clicks: clicks, Impressions: impressions }
    })
    return {
      pages,
      csv: stringify(counts, { header: true }),
      receipt: {
        property, type: 'web', scope: 'overall', state: 'final', timezone: 'PT',
        filters: expression ? { page: `includingRegex:${expression}` } : {},
        aggregation: result.data.responseAggregationType, start: startDate, end: endDate, row_limit: rowLimit,
      },
    }
  }
  const prior = await window(offsetDay(end, -days))
  const current = await window(end)
  const result = await compare(prior.csv, current.csv, JSON.stringify({ prior: prior.receipt, current: current.receipt }))
  if (site) result.originOnly = true
  if (site?.sample) {
    // Match the original page keys exactly, never a row position, decoded path or redirect.
    result.linked = {
      runId: site.sample.runId,
      pages: site.sample.urls.flatMap((url, i) => {
        const before = prior.pages.get(url), after = current.pages.get(url)
        return before && after ? [{ record: i + 1, prior: before, current: after }] : []
      }),
    }
  }
  return { kind: 'search', result }
}

type Pending = {
  verifier: string; options: z.infer<typeof requestSchema>
  teamId: number; siteId: number; site: URL; scope: string
}

export function googleClient(origin: string, { clientId, clientSecret }: GoogleSettings, request: typeof fetch) {
  if (!clientId || !clientSecret) throw new UserError('Google OAuth is not configured. Open Connections to set up the web client.', 409)
  return new OAuth2Client({
    clientId, clientSecret, redirectUri: origin + googleCallbackPath,
    transporterOptions: { fetchImplementation: request, timeout: 30_000, redirect: 'error' },
  })
}

export function googleReader(token: string, checkOwner: () => void, request: typeof fetch, bounded: boolean) {
  return async (endpoint: string, service: string, body?: object): Promise<unknown> => {
    checkOwner()
    const response = await request(endpoint, {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      redirect: 'error', signal: AbortSignal.timeout(30_000),
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    })
    if (bounded) return providerJson(response, service, 2 * 1024 * 1024)
    if (!response.ok) throw new UserError(`${service} returned HTTP ${response.status}. Check property access, enabled APIs and quota.`)
    return response.json()
  }
}

export async function verifiedSearch(read: ReturnType<typeof googleReader>, site: URL, property: string) {
  checkProperty(site, property)
  const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(property)}`
  const access = propertyAccess.safeParse(await read(endpoint, 'Search Console property check'))
  if (!access.success || access.data.siteUrl !== property) {
    throw new UserError('Google did not confirm access to that exact property. Check its spelling and permissions.')
  }
  return (options: SearchOptions, sample: Sample | null) =>
    compareWindows(options, dates => read(`${endpoint}/searchAnalytics/query`, 'Search Console', {
      ...dates, type: 'web', dimensions: ['page'], dataState: 'final', aggregationType: 'auto', rowLimit,
      dimensionFilterGroups: [{ filters: [{
        dimension: 'page', operator: 'includingRegex', expression: originFilter(site.origin),
      }] }],
    }), { origin: site.origin, sample })
}

export function searchConnector(origin: string, settings: (teamId: number) => GoogleSettings, request = fetch) {
  const pending = pendingGrants<Pending>()
  const client = (teamId: number) => googleClient(origin, settings(teamId), request)
  return {
    reset: pending.reset,
    take: pending.take,
    async start(session: string, teamId: number, siteId: number, site: URL, body: unknown, sample?: Sample | null) {
      const oauth = client(teamId)
      const options = requestSchema.parse(body)
      if ('property' in options) {
        checkProperty(site, options.property)
        if (!options.property.startsWith('sc-domain:') &&
            (!options.property.endsWith('/') || URL.parse(options.property)?.href !== options.property)) {
          throw new UserError('Use the exact URL-prefix property including its trailing slash.')
        }
      }
      checkSelection(options, site, sample)
      if ('end' in options && options.end > latestGoogleEnd()) throw new UserError('Select an end date at least three days ago (PT).')
      if (options.kind === 'business' || options.kind === 'acquisition') checkTrafficEnd(options.end)
      const scope = options.kind === 'business' ? businessScope : 'propertyId' in options ? analyticsScope : searchScope
      const pkce = await oauth.generateCodeVerifierAsync()
      if (!pkce.codeChallenge) throw new UserError('Unable to start authorization.', 503)
      const state = pending.issue(session, { options, verifier: pkce.codeVerifier, teamId, siteId, site, scope })
      return oauth.generateAuthUrl({
        scope: [scope], state, access_type: 'online', code_challenge_method: CodeChallengeMethod.S256,
        code_challenge: pkce.codeChallenge, ...(scope === businessScope && { prompt: 'consent' }),
      })
    },
    async finish(flow: Pending, code: string, sample: Sample | null, checkOwner: () => void) {
      const { options, site, scope } = flow
      // The latest audit can change while the owner is at Google.
      checkSelection(options, site, sample)
      const { tokens } = await client(flow.teamId).getToken({ code, codeVerifier: flow.verifier })
      if (!tokens.access_token || (tokens.scope !== undefined && !tokens.scope.split(' ').includes(scope)) ||
          (scope === businessScope && tokens.scope !== businessScope)) {
        throw new UserError('Google did not grant the requested access.')
      }
      const read = googleReader(tokens.access_token, checkOwner, request, options.kind === 'acquisition' || options.kind === 'business')
      if (options.kind === 'business') {
        return { kind: 'business' as const, result: await readBusiness(read, site.hostname, options.locationId, options.end, options.days) }
      }
      if (options.kind === 'acquisition') {
        return { kind: 'traffic' as const, result: await readAcquisition(read, options.propertyId, site.hostname, options) }
      }
      if (options.kind === 'analytics') {
        const start = offsetDay(options.end, 1 - options.days)
        return { kind: 'analytics' as const, result: await readAnalytics(read, options.propertyId, site.hostname, start, options.end) }
      }
      const report = await verifiedSearch(read, site, options.property)
      if (options.kind === 'inspection') {
        return { kind: 'inspection' as const, result: await inspectIndex(read, options.property, options.url, sample?.urls ?? []) }
      }
      if (options.kind === 'indexing') {
        const { property, urls, runId } = options
        return {
          kind: 'indexing' as const, property, urls, runId,
          inspect(record: number) {
            const url = urls[record - 1]
            if (!url) throw new UserError('URL not in the authorized selection.')
            return inspectIndex(read, property, url, sample?.urls ?? [])
          },
        }
      }
      if (options.checkOnly) return null
      return report(options, sample)
    },
  }
}
