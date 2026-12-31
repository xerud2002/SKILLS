import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { CodeChallengeMethod } from 'google-auth-library'
import { z } from 'zod'
import { bingAuthorization, bingOAuth, bingScope } from './bing.ts'
import { analyticsScope, bingCallbackPath, searchScope } from './contracts.ts'
import type { DailySource } from './contracts.ts'
import { UserError } from './errors.ts'
import type { GoogleSettings } from './googleSettings.ts'
import { privateJson } from './providerSettings.ts'
import { pendingGrants, providerJson } from './providers.ts'
import { googleClient, googleReader } from './search.ts'

export type Consent = {
  ownerId: number; teamId: number; siteId: number; url: string; source: DailySource
  target: string | null; inspections: number; grantId: string
}
const secret = z.string().min(1).max(16384)
const grant = z.object({
  access_token: secret, refresh_token: secret.optional(), token_type: z.string().toLowerCase().pipe(z.literal('bearer')),
  scope: z.string().optional(),
})
const sealed = z.object({ nonce: z.base64(), tag: z.base64(), data: z.base64() })
const scopeFor = (source: DailySource) => source === 'bing' ? bingScope : source === 'ga4' ? analyticsScope : searchScope

export function syncKey(env: NodeJS.ProcessEnv) {
  const path = env.SITEFOLD_SYNC_KEY_FILE
  if (!path) return null
  const key = z.string().regex(/^[0-9a-f]{64}$/).safeParse(privateJson(path, 'daily sync key'))
  if (!key.success) throw new UserError('Invalid daily sync key. Use a private JSON string containing 32 random bytes in hex.')
  return { key: Buffer.from(key.data, 'hex'), directory: dirname(path) }
}

async function detectAnalytics(read: ReturnType<typeof googleReader>, hostname: string) {
  const base = 'https://analyticsadmin.googleapis.com/v1beta/'
  const manual = 'Introdu ID-ul numeric GA4. Detectarea necesită o singură proprietate cu un flux web pentru acest domeniu.'
  const accounts = z.object({
    accountSummaries: z.array(z.object({
      propertySummaries: z.array(z.object({ property: z.string().regex(/^properties\/[1-9]\d{0,19}$/) })).optional(),
    })).optional(), nextPageToken: z.string().optional(),
  }).parse(await read(base + 'accountSummaries?pageSize=200&fields=nextPageToken,accountSummaries(propertySummaries(property))', 'Google Analytics Admin'))
  const properties = accounts.accountSummaries?.flatMap(a => a.propertySummaries ?? []) ?? []
  if (accounts.nextPageToken || properties.length > 20) throw new UserError(manual)
  const matches: string[] = []
  for (const { property } of properties) {
    const result = z.object({
      dataStreams: z.array(z.object({ webStreamData: z.object({ defaultUri: z.string().optional() }).optional() })).optional(),
      nextPageToken: z.string().optional(),
    }).parse(await read(`${base}${property}/dataStreams?pageSize=200&fields=nextPageToken,dataStreams(webStreamData(defaultUri))`, 'Google Analytics Admin'))
    if (result.nextPageToken) throw new UserError(manual)
    if (result.dataStreams?.some(stream => URL.parse(stream.webStreamData?.defaultUri ?? '')?.hostname === hostname)) {
      matches.push(property.slice('properties/'.length))
    }
  }
  if (matches.length !== 1) throw new UserError(manual)
  return matches[0]!
}

export function dailyAccess(origin: string, env: NodeJS.ProcessEnv, google: GoogleSettings, instance: string, request: typeof fetch) {
  const vault = syncKey(env)
  const pending = pendingGrants<Consent & { verifier: string }>()
  const generation = new Map<number, number>()
  const bingId = env.SITEFOLD_BING_CLIENT_ID
  const redirect = origin + bingCallbackPath
  function context(c: Consent) {
    if (!vault) throw new UserError('Configure the private daily sync key first.', 409)
    const path = join(vault.directory, `${z.uuid().parse(c.grantId)}.json`)
    const aad = Buffer.from(JSON.stringify([origin, instance, c.teamId, c.siteId, c.url, c.ownerId,
      c.source, c.target, c.inspections, c.grantId, c.source === 'bing' ? bingId : google.clientId]))
    return { path, aad, key: vault.key }
  }
  function seal(c: Consent, value: string) {
    const { path, key, aad } = context(c)
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(aad)
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    const temporary = `${path}.${randomUUID()}.tmp`
    writeFileSync(temporary, JSON.stringify({
      nonce: nonce.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64'),
    }), { mode: 0o600, flag: 'wx' })
    renameSync(temporary, path)
  }
  function open(c: Consent) {
    const { path, key, aad } = context(c)
    const file = sealed.parse(privateJson(path, 'daily authorization'))
    const cipher = createDecipheriv('aes-256-gcm', key, Buffer.from(file.nonce, 'base64'), { authTagLength: 16 })
    cipher.setAAD(aad)
    cipher.setAuthTag(Buffer.from(file.tag, 'base64'))
    return secret.parse(Buffer.concat([cipher.update(Buffer.from(file.data, 'base64')), cipher.final()]).toString('utf8'))
  }
  async function exchange(source: DailySource, fields: Record<string, string>) {
    const bing = source === 'bing'
    const id = bing ? bingId : google.clientId
    const password = bing ? env.SITEFOLD_BING_CLIENT_SECRET : google.clientSecret
    if (!id || !password) throw new UserError('OAuth settings unavailable.', 409)
    const response = await request(bing ? bingOAuth + 'token' : 'https://oauth2.googleapis.com/token', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: id, client_secret: password, ...fields }),
    })
    const result = grant.safeParse(await providerJson(response, 'Daily OAuth', 65536))
    if (!result.success || (result.data.scope !== undefined && result.data.scope !== scopeFor(source))) {
      throw new UserError('Furnizorul nu a confirmat accesul doar pentru citire. Reconectează sursa.')
    }
    return result.data
  }
  return {
    configured: !!vault,
    matches: pending.matches,
    reset(teamId: number) {
      pending.reset(teamId)
      generation.set(teamId, (generation.get(teamId) ?? 0) + 1)
    },
    discard: pending.discard,
    async start(session: string, consent: Consent) {
      if (!vault) throw new UserError('Daily OAuth access is not configured.', 409)
      if (consent.source === 'bing' && bingId) {
        return bingAuthorization(bingId, redirect, pending.issue(session, { ...consent, verifier: '' }))
      }
      const client = googleClient(origin, google, request)
      const pkce = await client.generateCodeVerifierAsync()
      if (!pkce.codeChallenge) throw new UserError('Could not start Google authorization.', 503)
      return client.generateAuthUrl({
        state: pending.issue(session, { ...consent, verifier: pkce.codeVerifier }),
        scope: [scopeFor(consent.source)], access_type: 'offline', prompt: 'consent',
        code_challenge_method: CodeChallengeMethod.S256, code_challenge: pkce.codeChallenge,
      })
    },
    async finish(session: string, state: unknown, code: unknown, bing: boolean, verify: (c: Consent) => void) {
      const flow = pending.take(session, state)
      if (bing !== (flow.source === 'bing') || typeof code !== 'string' || !code) {
        throw new UserError('Conectarea zilnică a fost anulată sau refuzată.')
      }
      const version = generation.get(flow.teamId)
      const check = () => {
        if (version !== generation.get(flow.teamId)) throw new UserError('Autorizația a fost anulată.', 409)
        verify(flow)
      }
      check()
      let refresh: string
      if (bing) {
        const tokens = await exchange('bing', { grant_type: 'authorization_code', code, redirect_uri: redirect })
        if (!tokens.refresh_token) throw new UserError('Bing did not grant daily access.')
        refresh = tokens.refresh_token
      } else {
        const { tokens } = await googleClient(origin, google, request).getToken({ code, codeVerifier: flow.verifier })
        if (!tokens.access_token || !tokens.refresh_token || tokens.scope !== scopeFor(flow.source)) {
          throw new UserError('Google nu a acordat acces zilnic doar pentru citire. Reconectează sursa.')
        }
        refresh = secret.parse(tokens.refresh_token)
        if (flow.source === 'ga4' && !flow.target) {
          flow.target = await detectAnalytics(googleReader(tokens.access_token, check, request, true), new URL(flow.url).hostname)
        }
      }
      check()
      seal(flow, refresh)
      return flow
    },
    async renew(c: Consent, check: () => void) {
      const result = await exchange(c.source, { grant_type: 'refresh_token', refresh_token: open(c) })
      check()
      if (result.refresh_token) seal(c, result.refresh_token)
      return result.access_token
    },
    forget(c: Consent) {
      if (c.source !== 'search' && c.source !== 'ga4' && c.source !== 'bing') return
      if (!vault) throw new UserError('Colectarea s-a oprit. Cheia serverului lipsește. Revocă accesul la furnizor și cere eliminarea fișierului de autorizare.', 409)
      const { path } = context(c)
      if (existsSync(path)) unlinkSync(path)
    },
  }
}
