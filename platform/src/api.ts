import express from 'express'
import type { Request, Response, ErrorRequestHandler } from 'express'
import { z } from 'zod'
import { auditWebsite } from './audit.ts'
import { CrawlInterrupted } from './crawl.ts'
import { assistantModes, exampleUrl, googleCallbackPath, isExample, peerUrl } from './contracts.ts'
import type { AssistantFocus, Audit, Role, Run, Session } from './contracts.ts'
import { messageOf, UserError } from './errors.ts'
import { analyzeEvidence } from './evidence.ts'
import { exampleEvidence } from './example.ts'
import { pdf } from './pdf.ts'
import { checkLocalModel, recommend } from './recommend.ts'
import { dashboard } from './runtime.ts'
import { searchConnector } from './search.ts'
import { inventoryCsv } from './skills.ts'
import { accountName, crawlControl, fixChange, Store, sessionSeconds } from './store.ts'
import { startUrl } from './transport.ts'

const param = z.coerce.number().int().positive()
const display = z.string().trim().max(60).regex(/^[^\x00-\x1f]*$/)
const options = z.object({
  url: z.string().trim().min(1).max(2048), authorized: z.boolean(),
  limitPages: z.int().positive(), google: z.boolean(), browser: z.boolean().default(false), expand: z.boolean().default(false),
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

export function createApp(store: Store, origin: string, env: NodeJS.ProcessEnv = process.env, request = fetch) {
  const app = express()
  const host = new URL(origin).host
  const secure = new URL(origin).protocol === 'https:'
  store.localAudits = !secure
  const cookie = secure ? '__Host-sitefold' : `sitefold_${new URL(origin).port}`
  const cookieOptions = { httpOnly: true, secure, sameSite: 'lax' as const, path: secure ? '/' : '/api' }
  const google = searchConnector(origin, env.SITEFOLD_GOOGLE_CLIENT_ID, env.SITEFOLD_GOOGLE_CLIENT_SECRET, request)
  const receipts = new Map<string, NonNullable<Session['verified']>>()
  const model = !secure && env.SITEFOLD_OLLAMA_MODEL
  const providers = {
    search: google.configured, pageSpeed: Boolean(env.SITEFOLD_PAGESPEED_API_KEY), crux: Boolean(env.SITEFOLD_CRUX_API_KEY),
    localAI: Boolean(model), browser: !secure,
  }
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
  let worker = Promise.resolve()
  const waiting = new Map<number, { resume: boolean }>()
  function enqueue(runId: number, resume = false) {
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
        const audit = await auditWebsite(task.url, task.limitPages, task.google, text => store.progress(runId, text), undefined, {
          ...task, resume: entry.resume,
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

  const samples = new Map<string, Promise<Audit>>()
  function example(url = exampleUrl) {
    const cached = samples.get(url)
    if (cached) return cached
    const result = auditWebsite(url, 5, false, () => {}).catch(error => { samples.delete(url); throw error })
    samples.set(url, result)
    return result
  }
  app.get('/api/example', async (_req, res) => { res.json(await example()) })
  app.get('/api/example/peer', async (_req, res) => { res.json(await example(peerUrl)) })
  const examples = new Map<string, Awaited<ReturnType<typeof exampleEvidence>>>()
  app.get('/api/example/evidence/:kind', async (req, res) => {
    const kind = req.params.kind
    if (!examples.has(kind)) examples.set(kind, await exampleEvidence(kind))
    res.json(examples.get(kind))
  })
  app.get('/api/example/:format', async (req, res) => {
    const peer = z.literal('demo').optional().parse(req.query.peer)
    await download(res, await example(), req.params.format, '', peer ? await example(peerUrl) : undefined)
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
    if (previous) store.logout(previous.key)
    res.cookie(cookie, signed, { ...cookieOptions, maxAge: sessionSeconds * 1000 })
    res.json({ name })
  })
  app.post('/api/logout', (req, res) => {
    const user = store.session(token(req))
    if (user) store.logout(user.key)
    res.clearCookie(cookie, cookieOptions).json({ signedOut: true })
  })
  app.get(scope, (req, res) => {
    res.json(store.dashboard(signedIn(req).id, param.parse(req.params.teamId)))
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
    const { url, limitPages, authorized, google, browser, expand } = options.parse(req.body)
    const target = startUrl(url)
    if (!isExample(target.href) && !authorized) throw new UserError('Confirm permission to check this public site.', 403)
    if (browser && (team.role !== 'owner' || !providers.browser)) {
      throw new UserError('Only a local workspace owner may authorize browser replay.', 403)
    }
    if (google && (team.role !== 'owner' || isExample(target.href) || !(providers.pageSpeed || providers.crux))) {
      throw new UserError('Google measurements require an owner, a public page and a configured API key.', 403)
    }
    const job = store.reserve(team.id, target.href, limitPages, google, undefined, { expand, browser })
    enqueue(job.id)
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
    store.archive(access(req, 'owner').id, param.parse(req.params.siteId))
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
  app.post(`${project}/google`, async (req, res) => {
    const user = signedIn(req)
    const team = access(req, 'owner')
    const site = store.site(team.id, param.parse(req.params.siteId))
    if (isExample(site.url)) throw new UserError('Use offline evidence for the sample site.')
    const url = await google.start(user.key, team.id, site.id, new URL(site.url), req.body)
    res.json({ url })
  })
  app.get(googleCallbackPath, async (req, res) => {
    try {
      const user = signedIn(req)
      const flow = google.take(user.key, req.query.state)
      store.access(user.id, flow.teamId, 'owner')
      store.site(flow.teamId, flow.siteId)
      if (req.query.error || typeof req.query.code !== 'string' || !req.query.code) {
        throw new UserError('Google authorization was cancelled or denied.')
      }
      const data = await google.finish(flow, req.query.code)
      store.access(signedIn(req).id, flow.teamId, 'owner')
      if (!data) {
        store.site(flow.teamId, flow.siteId)
        const receipt = { teamId: flow.teamId, siteId: flow.siteId, property: flow.options.property, checked: new Date().toISOString() }
        receipts.set(user.key, receipt)
        setTimeout(() => {
          if (receipts.get(user.key) === receipt) receipts.delete(user.key)
        }, 60_000).unref()
        res.redirect(303, `/#${flow.teamId}/search`)
        return
      }
      const id = store.save(flow.teamId, flow.siteId, data, 'Google OAuth')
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
  return { app, tick: () => { for (const job of store.due()) enqueue(job.id) }, idle: () => worker }
}
