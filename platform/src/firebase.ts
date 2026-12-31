import { isAbsolute } from 'node:path'
import { JWT } from 'google-auth-library'
import { z } from 'zod'
import { UserError } from './errors.ts'
import { privateJson } from './providerSettings.ts'
import { providerJson, trafficRead, zone } from './providers.ts'
import { aggregateMetrics, aggregateWindow, checkTrafficEnd, firebaseEngines, windowsFor } from './traffic.ts'
import type { Dates, TrafficReport } from './traffic.ts'
import { startUrl } from './transport.ts'

const common = {
  instance: z.string().regex(/^[a-f0-9]{24}$/), workspace: z.int().positive(), site: z.int().positive(),
  url: z.string().max(2048), project: z.string().regex(/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/),
  series: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,47}$/), keyFile: z.string().min(1).max(4096),
}
const bindings = z.array(z.discriminatedUnion('engine', [
  z.strictObject({ ...common, engine: z.literal('firestore') }),
  z.strictObject({ ...common, engine: z.literal('realtime'),
    databaseHost: z.string().regex(/^[a-z][a-z0-9-]{0,61}[a-z0-9]\.(?:firebaseio\.com|(?:europe-west1|asia-southeast1)\.firebasedatabase\.app)$/) }),
])).min(1).max(100)
type Binding = z.infer<typeof bindings>[number]
const credentials = z.object({
  type: z.literal('service_account'), project_id: common.project,
  client_email: z.string().regex(/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/),
  private_key: z.string().min(1),
})
export const firebaseRequest = z.strictObject({ engine: z.enum(firebaseEngines), ...trafficRead })

export function firebaseBindings(env: NodeJS.ProcessEnv) {
  if (!env.SITEFOLD_FIREBASE_CONFIG) return []
  const config = bindings.safeParse(privateJson(env.SITEFOLD_FIREBASE_CONFIG, 'Firebase configuration'))
  if (!config.success) throw new UserError('Invalid Firebase reporting configuration. Check the binding fields.')
  const seen = new Set<string>()
  for (const entry of config.data) {
    const key = `${entry.instance}:${entry.workspace}:${entry.site}:${entry.engine}`
    let url: URL
    try { url = startUrl(entry.url) } catch (error) {
      if (error instanceof UserError) throw new UserError(`Invalid Firebase website. ${error.message}`)
      throw error
    }
    if (seen.has(key) || url.href !== entry.url || !isAbsolute(entry.keyFile)) {
      throw new UserError('Use one Firebase binding per database, workspace, site and engine, with an exact public URL and absolute key path.')
    }
    seen.add(key)
  }
  return config.data
}

const metric = z.custom<keyof typeof aggregateMetrics>(key => typeof key === 'string' && Object.hasOwn(aggregateMetrics, key))
const aggregate = z.strictObject({
  site: z.string(), start: z.iso.date(), end: z.iso.date(), timeZone: zone,
  metrics: z.record(metric, z.int().nonnegative()),
})
const text = z.object({ stringValue: z.string() }).transform(v => v.stringValue)
const integer = z.object({ integerValue: z.string().regex(/^\d+$/) }).transform(v => Number(v.integerValue))
const document = z.object({
  name: z.string(), fields: z.strictObject({
    site: text, start: text, end: text, timeZone: text,
    metrics: z.object({ mapValue: z.object({ fields: z.record(metric, integer) }) }).transform(v => v.mapValue.fields),
  }),
})

async function readWindow(binding: Binding, dates: Dates, days: number, token: string, request: typeof fetch) {
  const path = `sitefoldReports/${binding.series}/windows/${dates.end}-${days}`
  const name = `projects/${binding.project}/databases/(default)/documents/${path}`
  const firestore = binding.engine === 'firestore'
  const url = new URL(firestore ? `https://firestore.googleapis.com/v1/${name}` : `https://${binding.databaseHost}/${path}.json`)
  if (firestore) {
    for (const field of ['site', 'start', 'end', 'timeZone', ...Object.keys(aggregateMetrics).map(key => `metrics.${key}`)]) {
      url.searchParams.append('mask.fieldPaths', field)
    }
  }
  const response = await request(url.href, {
    method: 'GET', headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(30_000),
  })
  let result = await providerJson(response, 'Firebase reporting database', 32768)
  if (firestore) {
    const doc = document.safeParse(result)
    if (!doc.success || doc.data.name !== name) throw new UserError('Unexpected Firestore report document or fields.')
    result = doc.data.fields
  }
  const report = aggregate.safeParse(result)
  if (!report.success || report.data.site !== binding.url || report.data.start !== dates.start || report.data.end !== dates.end) {
    throw new UserError('No matching aggregate Firebase report. Check the exact website, dates and metric schema.')
  }
  return report.data
}

export async function readFirebase(binding: Binding, options: z.infer<typeof firebaseRequest>, request: typeof fetch,
  checkOwner: () => void): Promise<TrafficReport> {
  checkTrafficEnd(options.end)
  const key = credentials.safeParse(privateJson(binding.keyFile, 'Firebase reporting identity'))
  if (!key.success || key.data.project_id !== binding.project || !key.data.client_email.endsWith(`@${binding.project}.iam.gserviceaccount.com`) ||
      key.data.client_email.startsWith('firebase-adminsdk-')) {
    throw new UserError('Use a dedicated reporting service account in the bound project, not the default Admin SDK identity.', 409)
  }
  // Only use the explicit reporting identity, never ambient workstation credentials or a configurable token endpoint.
  const client = new JWT({
    email: key.data.client_email, key: key.data.private_key,
    scopes: binding.engine === 'firestore' ? ['https://www.googleapis.com/auth/datastore'] :
      ['https://www.googleapis.com/auth/userinfo.email', 'https://www.googleapis.com/auth/firebase.database'],
    transporterOptions: { fetchImplementation: request, timeout: 30_000, redirect: 'error' },
  })
  const { access_token } = await client.authorize()
  if (!access_token) throw new UserError('The Firebase reporting identity could not be authorized.')
  const dates = windowsFor(options)
  checkOwner()
  const current = await readWindow(binding, dates.current, options.days, access_token, request)
  let prior = null
  if (dates.prior) {
    checkOwner()
    const previous = await readWindow(binding, dates.prior, options.days, access_token, request)
    if (previous.timeZone !== current.timeZone) throw new UserError('Firebase reporting time zones do not match.')
    prior = aggregateWindow(dates.prior, previous.metrics)
  }
  return {
    provider: binding.engine, host: new URL(binding.url).hostname, timeZone: current.timeZone,
    current: aggregateWindow(dates.current, current.metrics), prior, warnings: [],
  }
}
