import { randomBytes } from 'node:crypto'
import { stringify } from 'csv-stringify/sync'
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library'
import { z } from 'zod'
import { googleCallbackPath } from './contracts.ts'
import type { Evidence } from './contracts.ts'
import { UserError } from './errors.ts'
import { checkProperty } from './evidence.ts'
import { compare } from './skills.ts'

const scope = 'https://www.googleapis.com/auth/webmasters.readonly'
const rowLimit = 25_000
const property = z.string().trim().min(1).max(2048)
const windows = z.object({ property, checkOnly: z.literal(false).optional(), end: z.iso.date(), days: z.union([z.literal(7), z.literal(28)]) })
const requestSchema = z.union([z.object({ property, checkOnly: z.literal(true) }), windows])
const propertyAccess = z.object({
  siteUrl: z.string(), permissionLevel: z.enum(['siteOwner', 'siteFullUser', 'siteRestrictedUser']),
})
const rowsSchema = z.object({
  responseAggregationType: z.literal('byPage'),
  rows: z.array(z.object({
    keys: z.tuple([z.string().min(1)]), clicks: z.int().nonnegative(), impressions: z.int().nonnegative(),
  })).min(1).max(rowLimit),
})
type SearchOptions = z.infer<typeof windows>
type SearchWindow = { startDate: string; endDate: string }

function offset(day: string, count: number) {
  const date = new Date(day)
  date.setUTCDate(date.getUTCDate() + count)
  return date.toISOString().slice(0, 10)
}

export async function compareWindows(options: SearchOptions, load: (period: SearchWindow) => Promise<unknown>): Promise<Evidence> {
  const { property, end, days } = options
  async function window(endDate: string) {
    const startDate = offset(endDate, 1 - days)
    const result = rowsSchema.safeParse(await load({ startDate, endDate }))
    if (!result.success) throw new UserError('Search Console returned empty or incompatible by-page observations. No comparison saved.')
    return {
      csv: stringify(result.data.rows.map(row => ({ Page: row.keys[0], Clicks: row.clicks, Impressions: row.impressions })), { header: true }),
      receipt: {
        property, type: 'web', scope: 'overall', state: 'final', timezone: 'PT', filters: {},
        aggregation: result.data.responseAggregationType, start: startDate, end: endDate, row_limit: rowLimit,
      },
    }
  }
  const prior = await window(offset(end, -days))
  const current = await window(end)
  return { kind: 'search', result: await compare(prior.csv, current.csv,
    JSON.stringify({ prior: prior.receipt, current: current.receipt })) }
}

type Pending = {
  state: string; verifier: string; options: z.infer<typeof requestSchema>; expires: number
  teamId: number; siteId: number
}

export function searchConnector(origin: string, clientId = '', clientSecret = '', request = fetch) {
  const pending = new Map<string, Pending>()
  const client = () => new OAuth2Client({
    clientId, clientSecret, redirectUri: origin + googleCallbackPath,
    transporterOptions: { fetchImplementation: request, timeout: 30_000, redirect: 'error' },
  })
  const configured = Boolean(clientId && clientSecret)
  return {
    configured,
    async start(session: string, teamId: number, siteId: number, url: URL, body: unknown) {
      if (!configured) throw new UserError('Search Console OAuth is not configured. Use the CSV import instead.', 409)
      const options = requestSchema.parse(body)
      checkProperty(url, options.property)
      const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Los_Angeles' })
      if (!options.checkOnly && options.end > offset(today, -3)) throw new UserError('Select a final PT date at least three days ago.')
      const oauth = client()
      const state = randomBytes(32).toString('hex')
      const pkce = await oauth.generateCodeVerifierAsync()
      if (!pkce.codeChallenge) throw new UserError('Unable to start read-only authorization.', 503)
      pending.set(session, { state, options, verifier: pkce.codeVerifier, expires: Date.now() + 600_000, teamId, siteId })
      setTimeout(() => {
        if (pending.get(session)?.state === state) pending.delete(session)
      }, 600_000).unref()
      return oauth.generateAuthUrl({
        scope: [scope], state, access_type: 'online', code_challenge_method: CodeChallengeMethod.S256,
        code_challenge: pkce.codeChallenge,
      })
    },
    take(session: string, state: unknown) {
      const flow = pending.get(session)
      if (!flow || flow.state !== state || flow.expires <= Date.now()) {
        throw new UserError('Authorization expired or did not match this session. Start again.')
      }
      pending.delete(session)
      return flow
    },
    async finish(flow: Pending, code: string) {
      const { tokens } = await client().getToken({ code, codeVerifier: flow.verifier })
      if (!tokens.access_token || (tokens.scope && !tokens.scope.split(' ').includes(scope))) {
        throw new UserError('Google did not grant read access to Search Console.')
      }
      const endpoint = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(flow.options.property)}`
      const headers = { Authorization: `Bearer ${tokens.access_token}` }
      const site = await request(endpoint, { headers, redirect: 'error', signal: AbortSignal.timeout(30_000) })
      if (!site.ok) throw new UserError(`Search Console property check returned HTTP ${site.status}. Check access and API configuration.`)
      const access = propertyAccess.safeParse(await site.json())
      if (!access.success || access.data.siteUrl !== flow.options.property) {
        throw new UserError('Google did not confirm access to that exact property. Check its spelling and permissions.')
      }
      if (flow.options.checkOnly) return null
      return compareWindows(flow.options, async period => {
        const response = await request(`${endpoint}/searchAnalytics/query`, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...period, type: 'web', dimensions: ['page'], dataState: 'final', aggregationType: 'byPage', rowLimit,
          }),
        })
        if (!response.ok) throw new UserError(`Search Console returned HTTP ${response.status}. Check property access and quotas.`)
        return response.json()
      })
    },
  }
}
