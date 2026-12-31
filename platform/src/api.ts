import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import express from 'express'
import type { Request, Response, ErrorRequestHandler } from 'express'
import { z } from 'zod'
import { auditWebsite } from './audit.ts'
import { bingConnector } from './bing.ts'
import { CrawlInterrupted } from './crawl.ts'
import { assistantModes, bingCallbackPath, googleCallbackPath, googleSource } from './contracts.ts'
import type { AssistantFocus, Audit, InspectionResult, Role, Run, Session } from './contracts.ts'
import { dailyReporting } from './daily.ts'
import { dataForSeoBindings, planSeo, readSeo } from './dataforseo.ts'
import type { DataForSeoSettings } from './dataforseo.ts'
import { messageOf, UserError } from './errors.ts'
import { analyzeEvidence } from './evidence.ts'
import { firebaseBindings, firebaseRequest, readFirebase } from './firebase.ts'
import { googleFlags } from './googleSettings.ts'
import type { GoogleSettings, ProfileReader } from './googleSettings.ts'
import { pdf } from './pdf.ts'
import { liveVitals } from './performance.ts'
import type { WindowsReader } from './providerSettings.ts'
import { importTraffic, pendingGrants } from './providers.ts'
import { checkLocalModel, recommend } from './recommend.ts'
import { dashboard } from './runtime.ts'
import { searchConnector } from './search.ts'
import { seoLabel } from './seo.ts'
import type { SeoQuote } from './seo.ts'
import { inventoryCsv } from './skills.ts'
import { accountName, crawlControl, fixChange, Store, sessionSeconds } from './store.ts'
import { trafficNames } from './traffic.ts'
import type { BusinessReport, TrafficReport } from './traffic.ts'
import { startUrl } from './transport.ts'
import type { Transport } from './transport.ts'

const param = z.coerce.number().int().positive()
const display = z.string().trim().max(60).regex(/^[^\x00-\x1f]*$/)
const options = z.strictObject({
  url: z.string().trim().min(1).max(2048), authorized: z.boolean(),
  limitPages: z.int().positive(), google: z.boolean(), browser: z.boolean().default(false), expand: z.boolean().default(false),
  measurements: z.strictObject({ pageSpeed: z.boolean(), crux: z.boolean() }).optional(),
})

async function download(res: Response, audit: Audit, format: unknown, brand: string, peer?: Audit, history?: Run[]) {
  if (peer && (format !== 'report.pdf' || new URL(peer.url).hostname === new URL(audit.url).hostname)) {
    throw new UserError('Select a report from a different website for a comparison PDF.')
  }
  if (format === 'report.pdf') {
    const data = await pdf(audit, brand, peer, history)
    res.attachment('website-audit.pdf').type('application/pdf').send(data)
  } else if (format === 'inventory.csv') {
    res.attachment('inventory.csv').type('text/csv').send(inventoryCsv(audit.pages))
  } else throw new UserError('Unknown export type.', 404)
}

export function createApp(store: Store, origin: string, env: NodeJS.ProcessEnv = process.env, request = fetch,
  readProfile?: ProfileReader, readSeoProfile?: WindowsReader<DataForSeoSettings>, transport?: Transport) {
  const app = express()
  const host = new URL(origin).host
  const secure = new URL(origin).protocol === 'https:'
  store.localAudits = !secure || env.SITEFOLD_CRAWL_PROFILE === 'extended'
  store.localTools = !secure
  const cookie = secure ? '__Host-sitefold' : `sitefold_${new URL(origin).port}`
  const cookieOptions = { httpOnly: true, secure, sameSite: 'lax' as const, path: secure ? '/' : '/api' }
  const serverKeys: GoogleSettings = {
    clientId: env.SITEFOLD_GOOGLE_CLIENT_ID, clientSecret: env.SITEFOLD_GOOGLE_CLIENT_SECRET,
    pageSpeedKey: env.SITEFOLD_PAGESPEED_API_KEY, cruxKey: env.SITEFOLD_CRUX_API_KEY,
  }
  const local = !secure && new URL(origin).hostname === '127.0.0.1'
  const guided = local && !Object.values(serverKeys).some(Boolean) ? readProfile : undefined
  const guidedSeo = local && !env.SITEFOLD_DATAFORSEO_CONFIG ? readSeoProfile : undefined
  const instance = store.windowsInstance()
  const seoKeys = new Map<number, DataForSeoSettings>(dataForSeoBindings(env)
    .filter(b => b.instance === instance).map(b => [b.workspace, b]))
  const quotes = pendingGrants<{ teamId: number; siteId: number; url: string; plan: ReturnType<typeof planSeo> }>()
  const readingSeo = new Set<number>()
  const profiles = new Map<number, GoogleSettings>()
  const keysFor = (id: number) => profiles.get(id) ?? serverKeys
  const google = searchConnector(origin, keysFor, request)
  const bing = bingConnector(origin, env, request)
  const bindings = firebaseBindings(env).filter(binding => binding.instance === instance)
  const previews = new Map<string, { teamId: number; siteId: number; ref: string; expires: number; report: BusinessReport }>()
  type Batch = Extract<Awaited<ReturnType<typeof google.finish>>, { kind: 'indexing' }>
  const receipts = new Map<string, NonNullable<Session['verified']>>()
  const model = !secure && env.SITEFOLD_OLLAMA_MODEL
  const providers = { ...googleFlags(serverKeys), localAI: Boolean(model), browser: !secure }
  const scope = '/api/workspaces/:teamId'
  const project = `${scope}/sites/:siteId`
  const token = (req: Request) => req.headers.cookie?.split(';').map(c => c.trim())
    .find(c => c.startsWith(`${cookie}=`))?.slice(cookie.length + 1) ?? ''
  function signedIn(req: Request) {
    const user = store.session(token(req))
    if (!user) throw new UserError('Sign in to your local account.', 401)
    return user
  }
  function access(req: Request, role?: Role) {
    return store.access(signedIn(req).id, param.parse(req.params.teamId), role)
  }
  function ownerCheck(session: string, teamId: number, siteId: number) {
    return () => {
      const user = store.session(session)
      if (!user) throw new UserError('Local session ended. Sign in before starting a new report.', 401)
      store.access(user.id, teamId, 'owner')
      store.site(teamId, siteId)
    }
  }
  function reportingSite(req: Request) {
    const team = access(req, 'owner')
    const site = store.site(team.id, param.parse(req.params.siteId))
    return { team, site }
  }
  function saveTraffic(teamId: number, siteId: number, result: TrafficReport, via: string) {
    return store.save(teamId, siteId, { kind: 'traffic', result }, `${trafficNames[result.provider]} / ${via}`)
  }
  let indexWorker = Promise.resolve()
  let authorizingInspection = false
  let closing = false
  let indexStorageError = ''
  let indexing: { reportId: number; siteId: number; stop: string | null } | undefined
  function checkInspectionSlot() {
    if (closing) throw new UserError('The server is stopping. Authorize again after restarting.', 503)
    if (indexStorageError) throw new UserError(indexStorageError, 503)
    if (authorizingInspection || indexing) throw new UserError('An inspection is already running. Wait for it to finish.', 409)
  }
  async function collectIndex(batch: Pick<Batch, 'urls' | 'inspect'>, verifyOwner: () => void, job: NonNullable<typeof indexing>) {
    const deadline = Date.now() + 45 * 60_000
    try {
      for (let record = 1; record <= batch.urls.length; record++) {
        // Sequential calls with headroom below Google's 600 inspections per site per minute.
        if (record > 1) await wait(125)
        if (job.stop) break
        if (Date.now() >= deadline) throw new UserError('Inspection time limit reached. Review the remaining URLs before another grant.')
        verifyOwner()
        store.attemptIndex(job.reportId, record)
        let result: InspectionResult
        try {
          result = await batch.inspect(record)
          verifyOwner()
        } catch (error) {
          job.stop = messageOf(error, 'URL Inspection failed. Check the connection, response and Google quota.')
          store.recordIndex(job.reportId, record, job.stop)
          break
        }
        store.recordIndex(job.reportId, record, result)
      }
    } catch (error) {
      job.stop = messageOf(error, 'Collection interrupted. Check the local database before starting a new report.')
    } finally {
      indexing = undefined
      store.finishIndex(job.reportId, job.stop)
    }
  }
  const daily = dailyReporting(store, origin, env, serverKeys, instance, request, bindings, async (c, runId, urls, inspect, check) => {
    checkInspectionSlot()
    check()
    if (!c.target) throw new UserError('Missing Search Console property.')
    const { reportId } = store.beginIndex(c.teamId, c.siteId, c.target, runId, urls)
    const job: NonNullable<typeof indexing> = { reportId, siteId: c.siteId, stop: null }
    indexing = job
    await collectIndex({ urls, inspect }, check, job)
    return { id: reportId, stopped: job.stop }
  })
  let worker = Promise.resolve()
  const waiting = new Map<number, { resume: boolean }>()
  function enqueue(runId: number, resume = false, keys?: GoogleSettings) {
    // A pause and resume can both happen before the worker claims the original queue entry.
    const queued = waiting.get(runId)
    if (queued) {
      queued.resume = resume
      return
    }
    const entry = { resume }
    waiting.set(runId, entry)
    worker = worker.then(async () => {
      waiting.delete(runId)
      try {
        const task = store.claim(runId)
        if (!task) return
        const audit = await auditWebsite(task.url, task.limitPages, task.google, text => store.progress(runId, text), transport, {
          ...task, resume: entry.resume,
          ...(keys && { measure: (page, check) => liveVitals(page, keys.pageSpeedKey, keys.cruxKey, check, request) }),
        })
        store.complete(runId, audit)
      } catch (error) {
        if (error instanceof CrawlInterrupted) store.stopped(runId)
        else store.fail(runId, messageOf(error, 'Audit stopped. Check public access, DNS and response limits.'))
      }
    })
  }

  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.set({
      'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
      'Cross-Origin-Resource-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
      'Content-Security-Policy': "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data:",
    })
    if (req.headers.host !== host) throw new UserError('Use the configured Sitefold address.', 403)
    if (secure) {
      if (req.headers['x-forwarded-proto'] !== 'https') throw new UserError('HTTPS proxy required.', 403)
      res.set('Strict-Transport-Security', 'max-age=31536000')
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' &&
        (req.headers.origin !== origin || !req.is('application/json'))) {
      throw new UserError('Only same-origin JSON requests are accepted.', 403)
    }
    next()
  })
  app.use('/api', express.json({ limit: '12mb', inflate: false }))
  app.get('/api/health', (_req, res) => {
    store.db.prepare('SELECT id FROM workspaces LIMIT 0').get()
    res.json({ status: 'ready' })
  })

  app.get('/api/session', (req, res) => {
    const user = store.session(token(req))
    const data: Session = { account: user && { name: user.name, workspaces: store.memberships(user.id) }, providers, registration: !secure }
    if (user) {
      const verified = receipts.get(user.key)
      if (verified) {
        receipts.delete(user.key)
        data.verified = verified
      }
    }
    res.json(data)
  })
  let authTimes: number[] = []
  app.post('/api/session', async (req, res) => {
    authTimes = authTimes.filter(t => t > Date.now() - 60_000)
    if (authTimes.length >= 15) throw new UserError('Too many local sign-in attempts. Wait one minute.', 429)
    authTimes.push(Date.now())
    const data = z.object({ name: accountName, create: z.boolean(), password: z.string().min(12).max(128) }).safeParse(req.body)
    if (!data.success) throw new UserError('Use a 3–32 character username (letters, digits, _ or -) and a 12–128 character password.')
    const { create, name, password } = data.data
    if (create && secure) throw new UserError('Registration is disabled on this server.', 403)
    const signed = await store.authenticate(create, name, password)
    const previous = store.session(token(req))
    if (previous) {
      daily.discard(previous.key)
      quotes.discard(previous.key)
      previews.delete(previous.key)
      store.logout(previous.key)
    }
    res.cookie(cookie, signed, { ...cookieOptions, maxAge: sessionSeconds * 1000 })
    res.json({ name })
  })
  app.post('/api/logout', (req, res) => {
    const user = store.session(token(req))
    if (user) {
      daily.discard(user.key)
      quotes.discard(user.key)
      previews.delete(user.key)
      store.logout(user.key)
    }
    res.clearCookie(cookie, cookieOptions).json({ signedOut: true })
  })
  app.get(scope, (req, res) => {
    const team = store.dashboard(signedIn(req).id, param.parse(req.params.teamId))
    if (guided) team.windowsGoogle = googleFlags(keysFor(team.id))
    if (guided && team.role === 'owner') team.windowsInstance = instance
    if (team.role === 'owner') team.seoSetup = {
      instance, windows: !!guidedSeo, maxCostUsd: seoKeys.get(team.id)?.maxCostUsd ?? null,
    }
    if (team.role === 'owner') team.trafficSetup = {
      instance, bing: bing.configured,
      firebase: bindings.filter(b => b.workspace === team.id &&
        team.sites.some(s => s.id === b.site && s.url === b.url && !s.archived)).map(b => ({ siteId: b.site, engine: b.engine })),
    }
    res.json(team)
  })
  app.post(`${scope}/connections/dataforseo`, async (req, res) => {
    const team = access(req, 'owner')
    z.strictObject({}).parse(req.body)
    if (!guidedSeo) throw new UserError('Use a private server binding for DataForSEO on this instance.', 409)
    const settings = await guidedSeo(team.id, instance)
    access(req, 'owner')
    quotes.reset(team.id)
    if (settings) seoKeys.set(team.id, settings)
    else seoKeys.delete(team.id)
    res.json({ loaded: !!settings })
  })
  app.post(`${scope}/connections/windows`, async (req, res) => {
    const team = access(req, 'owner')
    z.strictObject({}).parse(req.body)
    if (!guided || !instance) throw new UserError('Windows setup is unavailable. Use the server environment for this instance.', 409)
    const settings = await guided(team.id, instance)
    access(req, 'owner')
    google.reset(team.id)
    if (settings) profiles.set(team.id, settings)
    else profiles.delete(team.id)
    res.json({ loaded: !!settings })
  })
  app.post(`${scope}/sites`, (req, res) => {
    const team = access(req, 'editor')
    const { url } = z.strictObject({ url: z.string().trim().min(1).max(2048), authorized: z.literal(true) }).parse(req.body)
    const target = startUrl(url)
    res.status(201).json({ id: store.addSite(team.id, target.href) })
  })
  app.get(`${scope}/alerts`, (req, res) => {
    res.json(store.alerts(access(req).id))
  })
  app.post(`${scope}/alerts/:id/review`, (req, res) => {
    const team = access(req, 'editor')
    z.strictObject({}).parse(req.body)
    store.reviewAlert(team.id, param.parse(req.params.id))
    res.json({ saved: true })
  })
  app.post(`${scope}/settings`, (req, res) => {
    const team = access(req, 'owner')
    const data = z.object({ name: display.min(1), plan: z.enum(['Starter', 'Studio']), brand: display }).parse(req.body)
    store.settings(team.id, data.name, data.plan, data.brand)
    res.json({ saved: true })
  })
  app.post(`${scope}/members`, (req, res) => {
    const team = access(req, 'owner')
    const { name, role } = z.object({ name: accountName, role: z.enum(['viewer', 'editor', 'remove']) }).parse(req.body)
    store.setMember(team.id, team.plan, name, role)
    res.json({ saved: true })
  })
  app.post(`${scope}/audits`, (req, res) => {
    const team = access(req, 'editor')
    const { url, limitPages, authorized, google, browser, expand, measurements } = options.parse(req.body)
    const target = startUrl(url)
    if (!authorized) throw new UserError('Confirm permission to check this public site.', 403)
    if (browser && (team.role !== 'owner' || !providers.browser)) {
      throw new UserError('Only a local workspace owner may authorize browser replay.', 403)
    }
    const keys = keysFor(team.id)
    if (google && (team.role !== 'owner' || !(keys.pageSpeedKey || keys.cruxKey))) {
      throw new UserError('Google measurements require an owner, a public page and a configured API key.', 403)
    }
    if (google !== !!(measurements?.pageSpeed || measurements?.crux) ||
        (measurements?.pageSpeed && !keys.pageSpeedKey) || (measurements?.crux && !keys.cruxKey)) {
      throw new UserError('Check the selected Google services and refresh Connections before starting this audit.')
    }
    const job = store.reserve(team.id, target.href, limitPages, google, undefined, { expand, browser })
    enqueue(job.id, false, google ? {
      pageSpeedKey: measurements?.pageSpeed ? keys.pageSpeedKey : undefined,
      cruxKey: measurements?.crux ? keys.cruxKey : undefined,
    } : undefined)
    res.status(202).json({ id: job.id })
  })
  app.post(`${scope}/audits/:id/control`, (req, res) => {
    const team = access(req, 'editor')
    const id = param.parse(req.params.id)
    const data = crawlControl.parse(req.body)
    store.control(team.id, team.role, id, data)
    if (data.command === 'resume') enqueue(id, true)
    res.status(202).json({ id })
  })
  app.post(`${project}/schedule`, (req, res) => {
    const team = access(req, 'owner')
    const { schedule, authorized, limitPages } = z.object({
      schedule: z.enum(['off', 'daily', 'weekly']), authorized: z.boolean(), limitPages: z.int().positive().optional(),
    }).parse(req.body)
    if (schedule !== 'off' && !authorized) throw new UserError('Confirm permission for recurring checks.', 403)
    store.schedule(team.id, param.parse(req.params.siteId), schedule, limitPages)
    res.json({ saved: true })
  })
  app.post(`${project}/archive`, (req, res) => {
    const { team, site } = reportingSite(req)
    daily.archive(team.id, site)
    quotes.reset(team.id)
    res.json({ archived: true })
  })
  app.get(`${project}/fixes`, (req, res) => {
    res.json(store.fixes(access(req).id, param.parse(req.params.siteId), param.parse(req.query.runId)))
  })
  app.post(`${project}/fixes`, (req, res) => {
    store.changeFix(access(req, 'editor').id, param.parse(req.params.siteId), fixChange.parse(req.body))
    res.json({ saved: true })
  })
  app.get(`${scope}/audits/:id`, (req, res) => {
    res.json(store.report(access(req).id, param.parse(req.params.id)))
  })
  app.get(`${scope}/audits/:id/:format`, async (req, res) => {
    const team = access(req)
    const runId = param.parse(req.params.id)
    const peer = req.query.peer === undefined ? undefined : store.report(team.id, param.parse(req.query.peer))
    const audit = store.report(team.id, runId)
    const history = req.params.format === 'report.pdf' ? store.reportHistory(team.id, runId) : undefined
    await download(res, audit, req.params.format, team.brand, peer, history)
  })
  let modelBusy = false
  async function localAI(req: Request, audit?: Audit, focus?: AssistantFocus) {
    if (secure) throw new UserError('Local AI is disabled on private HTTPS servers.', 403)
    if (!model) throw new UserError('Local AI is not configured. Use the action plan instead.', 409)
    if (modelBusy) throw new UserError('The local model is busy. Try again shortly.', 429)
    modelBusy = true
    try {
      await checkLocalModel(model, request)
      access(req, 'owner')
      if (!audit) return { checked: new Date().toISOString() }
      const suggestions = await recommend(audit, model, request, focus)
      access(req, 'owner')
      return suggestions
    } finally { modelBusy = false }
  }
  app.post(`${scope}/connections/model`, async (req, res) => {
    access(req, 'owner')
    z.strictObject({}).parse(req.body)
    res.json(await localAI(req))
  })
  app.post(`${scope}/audits/:id/suggestions`, async (req, res) => {
    const team = access(req, 'owner')
    const { focus } = z.strictObject({
      focus: z.strictObject({ code: z.string().min(1).max(100), mode: z.enum(assistantModes) }).optional(),
    }).parse(req.body)
    const audit = store.report(team.id, param.parse(req.params.id))
    res.json(await localAI(req, audit, focus))
  })
  app.post(`${project}/evidence`, async (req, res) => {
    const team = access(req, 'editor')
    const site = store.site(team.id, param.parse(req.params.siteId))
    const data = await analyzeEvidence(req.body, new URL(site.url))
    const source = req.body.kind === 'answers' ? 'Manual ledger' : 'Local import'
    const current = access(req, 'editor')
    res.status(201).json({ id: store.save(current.id, site.id, data, source) })
  })
  app.get(`${scope}/evidence/:id`, (req, res) => {
    res.json(store.evidence(access(req).id, param.parse(req.params.id)))
  })
  app.post(`${project}/dataforseo/quote`, (req, res) => {
    const { team, site } = reportingSite(req)
    const { key } = signedIn(req)
    quotes.discard(key)
    if (readingSeo.has(team.id)) throw new UserError('Wait for the current DataForSEO request to finish.', 409)
    const plan = planSeo(site.url, req.body)
    const maxCostUsd = seoKeys.get(team.id)?.maxCostUsd ?? null
    const state = maxCostUsd !== null && plan.estimateUsd <= maxCostUsd ?
      quotes.issue(key, { teamId: team.id, siteId: site.id, url: site.url, plan }) : null
    res.json({ target: plan.target, estimateUsd: plan.estimateUsd, maxCostUsd, state } satisfies SeoQuote)
  })
  app.post(`${project}/dataforseo`, async (req, res) => {
    const { team, site } = reportingSite(req)
    const { state, estimateUsd } = z.strictObject({
      state: z.string().regex(/^[0-9a-f]{64}$/), estimateUsd: z.number().positive(), authorized: z.literal(true),
    }).parse(req.body)
    const keys = seoKeys.get(team.id)
    if (!keys) throw new UserError('Set up DataForSEO for this workspace in Connections.', 409)
    const quote = quotes.take(signedIn(req).key, state)
    if (quote.teamId !== team.id || quote.siteId !== site.id || quote.url !== site.url || quote.plan.estimateUsd !== estimateUsd) {
      throw new UserError('The project or price does not match the preview. Check the cost again.', 409)
    }
    if (closing || readingSeo.has(team.id)) throw new UserError('DataForSEO is busy or stopping. Check report history before starting again.', 409)
    const checkOwner = ownerCheck(token(req), team.id, site.id)
    const { kind } = quote.plan.options
    const sample = kind === 'keywords' || kind === 'serp' ? store.latestUrls(team.id, site.id) : null
    const pages = new Set([site.url, ...sample?.urls ?? []])
    readingSeo.add(team.id)
    try {
      checkOwner()
      const { report, hints } = await readSeo(quote.plan, keys, pages, request)
      checkOwner()
      const id = store.save(team.id, site.id, { kind: 'seo', result: report }, `DataForSEO / ${seoLabel(report)}`)
      res.status(201).json({ id, hints })
    } finally { readingSeo.delete(team.id) }
  })
  app.post(`${project}/traffic`, (req, res) => {
    const { team, site } = reportingSite(req)
    const report = importTraffic(req.body, new URL(site.url).hostname)
    res.status(201).json({ id: saveTraffic(team.id, site.id, report, 'Owner CSV') })
  })
  app.post(`${project}/firebase`, async (req, res) => {
    const { team, site } = reportingSite(req)
    const options = firebaseRequest.parse(req.body)
    const binding = bindings.find(b => b.workspace === team.id && b.site === site.id && b.url === site.url && b.engine === options.engine)
    if (!binding) throw new UserError('No Firebase reporting binding for this exact website and database.', 409)
    const checkOwner = ownerCheck(token(req), team.id, site.id)
    const report = await readFirebase(binding, options, request, checkOwner)
    checkOwner()
    res.status(201).json({ id: saveTraffic(team.id, site.id, report, 'Firebase API') })
  })
  app.get(`${project}/daily`, (req, res) => {
    const { team, site } = reportingSite(req)
    res.json(daily.status(team.id, site))
  })
  app.post(`${project}/daily`, async (req, res) => {
    const { team, site } = reportingSite(req)
    res.json(await daily.start(signedIn(req), team.id, site, req.body))
  })
  app.post(`${project}/daily/stop`, (req, res) => {
    const { team, site } = reportingSite(req)
    daily.stop(team.id, site, req.body)
    res.json({ stopped: true })
  })
  app.get([googleCallbackPath, bingCallbackPath], async (req, res, next) => {
    const session = token(req)
    const user = store.session(session)
    if (!user || !daily.matches(user.key, req.query.state)) return next()
    try {
      const destination = await daily.finish(user.key, req.query.state, req.query.error ? null : req.query.code,
        req.path === bingCallbackPath, c => {
          ownerCheck(session, c.teamId, c.siteId)()
          if (user.id !== c.ownerId || store.site(c.teamId, c.siteId).url !== c.url) throw new UserError('Website changed.', 409)
        })
      res.redirect(303, destination)
    } catch (error) {
      const message = messageOf(error, 'Autorizarea zilnică a eșuat. Verifică accesul la furnizor.')
      res.redirect(303, `/#error/${encodeURIComponent(message)}`)
    }
  })
  app.post(`${project}/bing`, (req, res) => {
    const { team, site } = reportingSite(req)
    res.json({ url: bing.start(signedIn(req).key, team.id, site.id, new URL(site.url), req.body) })
  })
  app.get(bingCallbackPath, async (req, res) => {
    try {
      const flow = bing.take(signedIn(req).key, req.query.state)
      const checkOwner = ownerCheck(token(req), flow.teamId, flow.siteId)
      checkOwner()
      if (req.query.error || typeof req.query.code !== 'string' || !req.query.code) {
        throw new UserError('Bing authorization was cancelled or denied.')
      }
      const report = await bing.finish(flow, req.query.code, checkOwner)
      checkOwner()
      const id = saveTraffic(flow.teamId, flow.siteId, report, 'Bing OAuth')
      res.redirect(303, `/#${flow.teamId}/evidence/${id}`)
    } catch (error) {
      const message = messageOf(error, 'Bing authorization failed. Check the callback and Webmaster Tools access.')
      res.redirect(303, `/#error/${encodeURIComponent(message)}`)
    }
  })
  app.get(`${project}/business-preview/:ref`, (req, res) => {
    const { team, site } = reportingSite(req)
    const { key } = signedIn(req)
    const item = previews.get(key)
    if (!item || item.teamId !== team.id || item.siteId !== site.id || item.ref !== req.params.ref || item.expires <= Date.now()) {
      throw new UserError('This private Business Profile preview expired or was already opened. Authorize a new read.', 404)
    }
    previews.delete(key)
    res.json(item.report)
  })
  const indexPath = `${project}/index-history`
  app.get(indexPath, (req, res) => {
    const reports = store.indexReports(access(req).id, param.parse(req.params.siteId))
    if (indexStorageError && reports.some(r => !r.finished)) throw new UserError(indexStorageError, 503)
    res.json(reports)
  })
  app.get(`${indexPath}/:id`, (req, res) => {
    res.json(store.indexSample(access(req).id, param.parse(req.params.siteId), param.parse(req.params.id)))
  })
  app.get(`${indexPath}/:id/urls/:record`, (req, res) => {
    res.json(store.indexTimeline(access(req).id, param.parse(req.params.siteId), param.parse(req.params.id), param.parse(req.params.record)))
  })
  app.post(`${indexPath}/:id/stop`, (req, res) => {
    const site = store.site(access(req, 'owner').id, param.parse(req.params.siteId))
    z.strictObject({}).parse(req.body)
    if (!indexing || indexing.siteId !== site.id || indexing.reportId !== param.parse(req.params.id)) {
      throw new UserError('No matching inspection is running. Refresh the history.', 409)
    }
    indexing.stop = 'Stopped by the owner. Remaining URLs were not inspected.'
    res.status(202).json({ stopping: true })
  })
  app.post(`${project}/google`, async (req, res) => {
    const user = signedIn(req)
    const team = access(req, 'owner')
    const site = store.site(team.id, param.parse(req.params.siteId))
    const inspect = req.body?.kind === 'inspection' || req.body?.kind === 'indexing'
    if (inspect) checkInspectionSlot()
    const sample = inspect ? store.latestUrls(team.id, site.id) : null
    const url = await google.start(user.key, team.id, site.id, new URL(site.url), req.body, sample)
    receipts.delete(user.key)
    res.json({ url })
  })
  app.get(googleCallbackPath, async (req, res) => {
    try {
      const user = signedIn(req)
      const flow = google.take(user.key, req.query.state)
      const checkOwner = ownerCheck(token(req), flow.teamId, flow.siteId)
      checkOwner()
      if (req.query.error || typeof req.query.code !== 'string' || !req.query.code) {
        throw new UserError('Google authorization was cancelled or denied.')
      }
      const inspect = flow.options.kind === 'inspection' || flow.options.kind === 'indexing'
      const sample = inspect || (flow.options.kind === 'search' && !flow.options.checkOnly)
        ? store.latestUrls(flow.teamId, flow.siteId) : null
      if (inspect) {
        checkInspectionSlot()
        authorizingInspection = true
      }
      const data = await google.finish(flow, req.query.code, sample, checkOwner).finally(() => {
        if (inspect) authorizingInspection = false
      })
      checkOwner()
      if (data?.kind === 'business') {
        const preview = {
          teamId: flow.teamId, siteId: flow.siteId, ref: randomUUID(), expires: Date.now() + 60_000, report: data.result,
        }
        previews.set(user.key, preview)
        setTimeout(() => {
          if (previews.get(user.key) === preview) previews.delete(user.key)
        }, 60_000).unref()
        res.redirect(303, `/#${flow.teamId}/traffic/${flow.siteId}/profile/${preview.ref}`)
        return
      }
      if (data?.kind === 'indexing') {
        checkInspectionSlot()
        const { reportId } = store.beginIndex(flow.teamId, flow.siteId, data.property, data.runId, data.urls)
        indexing = { reportId, siteId: flow.siteId, stop: null }
        indexWorker = collectIndex(data, checkOwner, indexing).catch(error => {
          indexStorageError = messageOf(error, 'Could not finalize the inspection. Check local storage and restart Sitefold before another Google read.')
        })
        res.redirect(303, `/#${flow.teamId}/indexing/${flow.siteId}/${reportId}`)
        return
      }
      if (!data) {
        if (flow.options.kind !== 'search' || !flow.options.checkOnly) throw new UserError('Google returned no report.')
        store.site(flow.teamId, flow.siteId)
        const receipt = { teamId: flow.teamId, siteId: flow.siteId, property: flow.options.property, checked: new Date().toISOString() }
        receipts.set(user.key, receipt)
        setTimeout(() => {
          if (receipts.get(user.key) === receipt) receipts.delete(user.key)
        }, 60_000).unref()
        res.redirect(303, `/#${flow.teamId}/search/${flow.siteId}`)
        return
      }
      const id = data.kind === 'traffic' ? saveTraffic(flow.teamId, flow.siteId, data.result, googleSource)
        : data.kind === 'inspection' && flow.options.kind === 'inspection'
        ? store.beginIndex(flow.teamId, flow.siteId, flow.options.property, sample?.runId ?? null, data.result).evidenceId
        : store.save(flow.teamId, flow.siteId, data, googleSource)
      res.redirect(303, `/#${flow.teamId}/evidence/${id}`)
    } catch (error) {
      const message = messageOf(error, 'Google authorization failed. Check the callback address and API access.')
      res.redirect(303, `/#error/${encodeURIComponent(message)}`)
    }
  })
  app.use('/api', (_req, res) => { res.status(404).json({ error: 'API route not found.' }) })
  app.use(express.static(dashboard, { cacheControl: false }))
  const onError: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof UserError) res.status(error.status).json({ error: error.message })
    else if (error instanceof z.ZodError) res.status(400).json({ error: `Check the value for ${error.issues[0]?.path.join('.') || 'the requested field'}.` })
    else if (error?.type === 'entity.too.large') res.status(413).json({ error: 'Request exceeds 12 MiB.' })
    else if (error?.type === 'entity.parse.failed') res.status(400).json({ error: 'Invalid JSON request.' })
    else res.status(500).json({ error: messageOf(error, 'Local operation failed. Check the server console.') })
  }
  app.use(onError)
  return {
    app, tick: () => {
      for (const job of store.due()) enqueue(job.id)
      daily.tick()
    },
    stopInspections() {
      closing = true
      daily.close()
      if (indexing) indexing.stop = 'Server stopping. Authorize a new report for remaining URLs.'
    },
    idle: () => Promise.all([worker, indexWorker, daily.idle()]),
  }
}
