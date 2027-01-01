import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { readBing } from './bing.ts'
import { dailySources, goodP75, googleSource, latestGoogleEnd } from './contracts.ts'
import type { DailySource, DailyStatus, Evidence, InspectionResult, Site } from './contracts.ts'
import { dailyAccess } from './dailyAccess.ts'
import type { Consent } from './dailyAccess.ts'
import { messageOf, UserError } from './errors.ts'
import { checkProperty } from './evidence.ts'
import { readFirebase } from './firebase.ts'
import type { firebaseBindings } from './firebase.ts'
import { inspectIndex, readAcquisition } from './googleReports.ts'
import type { GoogleSettings } from './googleSettings.ts'
import { compareIndex } from './indexHistory.ts'
import { fetchVitals } from './performance.ts'
import { googleReader, verifiedSearch } from './search.ts'
import type { Store } from './store.ts'
import { trafficNames } from './traffic.ts'
import { startUrl } from './transport.ts'

const source = z.enum(dailySources)
const approve = z.strictObject({
  source, authorized: z.literal(true), target: z.string().trim().max(2048).optional(),
  acceptReadCosts: z.literal(true).optional(),
  inspections: z.union([z.literal(0), z.literal(10), z.literal(100), z.literal(500), z.literal(1500)]).default(0),
})
const row = z.object({
  source, grantId: z.uuid(), teamId: z.int().positive(), siteId: z.int().positive(), ownerId: z.int().positive(),
  url: z.string(), inspections: approve.shape.inspections, cursor: z.int().nonnegative(), target: z.string().nullable(),
  nextRun: z.string(), lastRun: z.string().nullable(), summary: z.string().nullable(), error: z.string().nullable(),
  evidenceId: z.int().positive().nullable(), indexId: z.int().positive().nullable(),
})
type Job = z.infer<typeof row>
function firebaseTarget(config: ReturnType<typeof firebaseBindings>[number]) {
  const { instance, workspace, site, url, engine, project, series } = config
  const host = config.engine === 'realtime' ? config.databaseHost : null
  return createHash('sha256').update(JSON.stringify([instance, workspace, site, url, engine, project, series, host])).digest('hex')
}

type Inspect = (c: Consent, runId: number | null, urls: string[], read: (record: number) => Promise<InspectionResult>,
  check: () => void) => Promise<{ id: number; stopped: string | null }>
const select = `SELECT d.*,s.teamId,s.url FROM daily_sources d JOIN workspace_sites s ON s.id=d.siteId
  WHERE d.grantId IS NOT NULL AND d.nextRun IS NOT NULL AND s.archived=0`

function explain(data: Evidence, urls?: string[]) {
  if (data.kind === 'search') {
    const { totals, linked, quality } = data.result
    const counts = `Google: ${totals.prior.clicks} → ${totals.current.clicks} clicuri și ${totals.prior.impressions} → ${totals.current.impressions} afișări observate.`
    if (quality.current.at_row_limit || quality.prior.at_row_limit) return `${counts} Limita de rânduri a fost atinsă. Verifică acoperirea.`
    const biggest = linked?.pages.filter(p => p.prior.clicks > p.current.clicks)
      .sort((a, b) => (b.prior.clicks - b.current.clicks) - (a.prior.clicks - a.current.clicks))[0]
    const url = biggest && urls?.[biggest.record - 1]
    return biggest && url
      ? `${counts} Verifică ${new URL(url).pathname}: ${biggest.prior.clicks - biggest.current.clicks} clicuri pierdute între perioade. Compară afișările, titlul și indexarea înainte de modificări.`
      : `${counts} ${linked?.pages.length ? 'Compară afișările și rata de clic.' : 'Pentru priorități pe pagini ai nevoie de un audit și pagini observate în ambele perioade.'}`
  }
  if (data.kind === 'traffic') {
    const { current, prior, provider, warnings } = data.result
    const key = provider === 'ga4' ? 'sessions' : provider === 'bing' ? 'clicks' : undefined
    if (!key) {
      const choices = [['leads', 'cereri'], ['purchases', 'achiziții'], ['conversions', 'conversii'], ['sessions', 'sesiuni']] as const
      const metric = choices.find(([name]) => current.metrics[name] !== undefined && prior?.metrics[name] !== undefined)
      const value = metric ? `${prior?.metrics[metric[0]]} → ${current.metrics[metric[0]]} ${metric[1]}.` : 'Totaluri Firebase disponibile.'
      return `${value} Compară cu rapoartele interne, fără a aduna sursele.`
    }
    const unit = key === 'sessions' ? 'sesiuni' : 'clicuri'
    if (!prior || prior.incomplete || current.incomplete || warnings.length) {
      return `${current.metrics[key]} ${unit} observate. Verifică avertismentele și zilele lipsă înainte de comparație.`
    }
    const change = `${prior.metrics[key]} → ${current.metrics[key]} ${unit}.`
    if (provider === 'bing') return `${change} Compară afișările Bing și rata de clic.`
    return `${change} Evenimente cheie: ${prior.metrics.keyEvents} → ${current.metrics.keyEvents}. ` +
      (Number(current.metrics.keyEvents) < Number(prior.metrics.keyEvents)
        ? 'Verifică formularele, măsurarea și sursele de trafic.' : 'Verifică dacă evenimentele corespund cererilor reale.')
  }
  if (data.kind === 'vitals') {
    const { field, lab } = data.result
    const lcp = field ? field.lcpMs : lab?.lcpMs
    const label = field ? 'Vizitatori pe telefon' : 'Simulare mobilă'
    return lcp == null ? `${label}: LCP indisponibil. Consultă celelalte măsurători.` :
      `${label}: LCP ${lcp} ms. ${lcp > goodP75.lcpMs ? 'Verifică imaginea principală și timpul de răspuns.' : 'Verifică și stabilitatea vizuală.'}`
  }
  throw new UserError('Unsupported daily evidence.')
}

export function dailyReporting(store: Store, origin: string, env: NodeJS.ProcessEnv, google: GoogleSettings,
  instance: string, request: typeof fetch, bindings: ReturnType<typeof firebaseBindings>, inspect: Inspect) {
  const db = store.db
  const auth = dailyAccess(origin, env, google, instance, request)
  const binding = (teamId: number, siteId: number, url: string, engine: DailySource) =>
    bindings.find(b => b.workspace === teamId && b.site === siteId && b.url === url && b.engine === engine)
  function available(teamId: number, site: Site, source: DailySource) {
    if (source === 'search' || source === 'ga4') return auth.configured && !!(google.clientId && google.clientSecret)
    if (source === 'bing') return auth.configured && !!(env.SITEFOLD_BING_CLIENT_ID && env.SITEFOLD_BING_CLIENT_SECRET)
    if (source === 'pageSpeed') return !!google.pageSpeedKey
    if (source === 'crux') return !!google.cruxKey
    return !!binding(teamId, site.id, site.url, source)
  }
  let closing = false
  let worker: Promise<void> | undefined
  let active: string | undefined
  const readJobs = (siteId: number) => z.array(row).parse(db.prepare(`${select} AND d.siteId=?`).all(siteId))
  function check(c: Consent) {
    if (closing || !db.prepare('SELECT 1 FROM daily_sources WHERE siteId=? AND source=? AND grantId=? AND ownerId=?')
      .get(c.siteId, c.source, c.grantId, c.ownerId)) throw new UserError('Colectarea a fost oprită.', 409)
    store.access(c.ownerId, c.teamId, 'owner')
    const site = store.site(c.teamId, c.siteId)
    if (site.url !== c.url || !available(c.teamId, site, c.source)) throw new UserError('Sursa nu mai este configurată. Verifică setările.')
  }
  function save(job: Job, data: Evidence, via: string, urls?: string[]) {
    check(job)
    const summary = explain(data, urls)
    store.transaction(() => {
      const id = store.save(job.teamId, job.siteId, data, via)
      db.prepare('UPDATE daily_sources SET evidenceId=?,summary=? WHERE grantId=?').run(id, summary, job.grantId)
    })
  }
  async function collect(job: Job) {
    const { source, teamId, siteId, target, inspections, grantId } = job
    const verify = () => check(job)
    verify()
    const site = startUrl(job.url)
    const period = { days: 7, end: latestGoogleEnd(), compare: true } as const
    if (source === 'pageSpeed' || source === 'crux') {
      const result = await fetchVitals(job.url, source === 'pageSpeed' ? google.pageSpeedKey : undefined,
        source === 'crux' ? google.cruxKey : undefined, verify, request)
      if (!result.field && !result.lab) throw new UserError(result.notes.join(' ') || 'Măsurători indisponibile.')
      return save(job, { kind: 'vitals', result }, source === 'crux' ? 'CrUX / daily' : 'PageSpeed / daily')
    }
    if (source === 'firestore' || source === 'realtime') {
      const config = binding(teamId, siteId, job.url, source)
      if (!config) throw new UserError('Firebase configuration unavailable.')
      if (target !== firebaseTarget(config)) {
        throw new UserError('Configurarea Firebase s-a schimbat. Oprește sursa și autorizează din nou înainte de citire.')
      }
      const result = await readFirebase(config, { ...period, engine: source, authorized: true }, request, verify)
      return save(job, { kind: 'traffic', result }, `${trafficNames[source]} / daily`)
    }
    const token = await auth.renew(job, verify)
    if (source === 'bing') {
      const result = await readBing(site, period, token, request)
      return save(job, { kind: 'traffic', result }, 'Bing Webmaster Tools / daily')
    }
    const read = googleReader(token, verify, request, source === 'ga4')
    if (!target) throw new UserError('Reconectează proprietatea Google.')
    if (source === 'ga4') {
      const result = await readAcquisition(read, target, site.hostname, period)
      return save(job, { kind: 'traffic', result }, 'GA4 acquisition / daily')
    }
    const compare = await verifiedSearch(read, site, target)
    const sample = store.latestUrls(teamId, siteId)
    const problems: string[] = []
    try {
      const result = await compare({ property: target, days: period.days, end: period.end }, sample)
      save(job, result, googleSource, sample?.urls)
    } catch (error) {
      problems.push(messageOf(error, 'Nu am putut compara perioadele Google.'))
    }
    if (inspections) {
      verify()
      const all = [...new Set([site.href, ...sample?.urls ?? []])]
      const cursor = job.cursor % all.length
      const urls = all.slice(cursor).concat(all.slice(0, cursor)).slice(0, inspections)
      for (const url of urls) {
        const page = startUrl(url)
        if (page.href !== url || page.origin !== site.origin) throw new UserError('URL în afara site-ului autorizat.')
        checkProperty(page, target)
      }
      const report = await inspect(job, sample?.runId ?? null, urls,
        record => inspectIndex(read, target, urls[record - 1]!, all), verify)
      verify()
      const after = store.indexSample(teamId, siteId, report.id)
      const prior = after.overlaps[0]?.id
      const rows = compareIndex(prior ? store.indexSample(teamId, siteId, prior) : null, after)
      const lost = rows.filter(r => r.change === 'lost')
      const indexed = after.rows.filter(r => r.state === 'indexed').length
      const missing = after.rows.filter(r => ['unknown', 'failed', 'skipped'].includes(r.state)).length
      const message = lost.length ? `Verifică ${new URL(lost[0]!.url).pathname}: ${lost.length} pierderi de indexare observate față de raportul #${prior}.` :
        `Indexare: ${indexed} URL-uri indexate, ${urls.length - indexed - missing} excluse sau cu erori, ${missing} fără confirmare.`
      db.prepare(`UPDATE daily_sources SET indexId=?, cursor=?, summary=trim(coalesce(summary,'') || ' ' || ?) WHERE grantId=?`)
        .run(report.id, report.stopped ? cursor : (cursor + urls.length) % all.length, message, grantId)
      if (report.stopped) problems.push(report.stopped)
    }
    if (problems.length) throw new UserError(problems.join(' '))
  }
  async function drain() {
    while (!closing) {
      const now = new Date()
      const next = db.prepare(`${select} AND d.nextRun<=? ORDER BY d.nextRun,d.siteId,d.source LIMIT 1`).get(now.toISOString())
      if (!next) return
      const job = row.parse(next)
      active = job.grantId
      // Reserve the full interval before any external request, even if the process restarts.
      db.prepare(`UPDATE daily_sources SET nextRun=?,lastRun=?,error=?,summary=NULL,evidenceId=NULL,indexId=NULL WHERE grantId=?`)
        .run(new Date(now.getTime() + 86_400_000).toISOString(), now.toISOString(), 'Verificare întreruptă. Consultă istoricul.', active)
      let error: string | null = null
      try { await collect(job) }
      catch (cause) { error = messageOf(cause, 'Colectare nereușită. Verifică permisiunile și setările sursei.') }
      db.prepare('UPDATE daily_sources SET error=? WHERE grantId=?').run(error, active)
      active = undefined
    }
  }
  function tick() {
    if (worker || closing) return
    worker = drain().catch(error => {
      console.error(messageOf(error, 'Daily reporting stopped. Check the private database.'))
    }).finally(() => { active = undefined; worker = undefined })
  }
  function enable(c: Consent) {
    try {
      const saved = db.prepare(`INSERT INTO daily_sources (siteId,source,ownerId,target,inspections,grantId,nextRun)
        VALUES (?,?,?,?,?,?,?) ON CONFLICT(siteId,source) DO UPDATE SET grantId=excluded.grantId,
        ownerId=excluded.ownerId,target=excluded.target,inspections=excluded.inspections,nextRun=excluded.nextRun,
        cursor=0,lastRun=NULL,error=NULL,summary=NULL,evidenceId=NULL,indexId=NULL WHERE daily_sources.grantId IS NULL`)
        .run(c.siteId, c.source, c.ownerId, c.target, c.inspections, c.grantId, new Date().toISOString())
      if (!saved.changes) throw new UserError('Sursa este deja activă.', 409)
    } catch (error) {
      auth.forget(c)
      throw error
    }
    tick()
  }
  function stop(siteId: number, job: Job) {
    db.prepare('DELETE FROM daily_sources WHERE siteId=? AND grantId=?').run(siteId, job.grantId)
    auth.forget(job)
  }
  return {
    tick, idle: () => worker, close() { closing = true },
    matches: auth.matches, discard: auth.discard,
    status(teamId: number, site: Site): DailyStatus[] {
      const jobs = readJobs(site.id)
      return dailySources.map(source => {
        const job = jobs.find(j => j.source === source)
        const running = !!job && job.grantId === active
        return {
          source, available: available(teamId, site, source), running, nextRun: job?.nextRun ?? null,
          lastRun: job?.lastRun ?? null, error: running ? null : job?.error ?? null, summary: job?.summary ?? null,
          evidenceId: job?.evidenceId ?? null, indexId: job?.indexId ?? null,
          target: source === 'search' || source === 'ga4' ? job?.target ?? null : null,
          inspections: job?.inspections ?? 0,
        }
      })
    },
    async start(user: { id: number; key: string }, teamId: number, site: Site, body: unknown) {
      const { source, target, inspections, acceptReadCosts } = approve.parse(body)
      if (closing || !available(teamId, site, source)) throw new UserError('Configurează sursa înainte de activare.', 409)
      if (readJobs(site.id).some(j => j.source === source)) throw new UserError('Sursa este deja activă.', 409)
      if (source !== 'search' && inspections) throw new UserError('Indexarea necesită Search Console.')
      const config = binding(teamId, site.id, site.url, source)
      if (config && !acceptReadCosts) throw new UserError('Confirmă separat costurile posibile ale citirilor zilnice Firebase.')
      if (source === 'search') {
        if (!target || (!target.startsWith('sc-domain:') && target !== new URL(site.url).origin + '/')) {
          throw new UserError('Selectează proprietatea de domeniu sau originea exactă.')
        }
        checkProperty(startUrl(site.url), target)
      } else if (target && (source !== 'ga4' || !/^[1-9]\d{0,19}$/.test(target))) throw new UserError('Verifică ID-ul GA4.')
      const consent = { ownerId: user.id, teamId, siteId: site.id, url: site.url, source, inspections,
        target: config ? firebaseTarget(config) : target || null, grantId: randomUUID() }
      if (source === 'search' || source === 'ga4' || source === 'bing') return { url: await auth.start(user.key, consent) }
      enable(consent)
      return { url: null }
    },
    async finish(session: string, state: unknown, code: unknown, bing: boolean, check: (consent: Consent) => void) {
      const flow = await auth.finish(session, state, code, bing, c => {
        check(c)
        if (closing || readJobs(c.siteId).some(j => j.source === c.source)) throw new UserError('Verifică sursele deja active.', 409)
      })
      enable(flow)
      return `/#${flow.teamId}/connections/${flow.siteId}`
    },
    stop(teamId: number, site: Site, body: unknown) {
      const data = z.strictObject({ source }).parse(body)
      auth.reset(teamId)
      const job = readJobs(site.id).find(j => j.source === data.source)
      if (!job) throw new UserError('Sursa nu este activă.', 409)
      stop(site.id, job)
    },
    archive(teamId: number, site: Site) {
      const jobs = readJobs(site.id)
      store.archive(teamId, site.id)
      auth.reset(teamId)
      for (const job of jobs) auth.forget(job)
    },
  }
}
