import { z } from 'zod'
import { UserError } from './errors.ts'
import { privateJson, windowsReader } from './providerSettings.ts'
import { providerJson } from './providers.ts'
import { isMarket, labsLimits, markets, seoTarget, supportsChatGPT, supportsYahoo } from './seo.ts'
import type { KeywordHint, Market, SeoReport } from './seo.ts'

const credential = z.string().max(512).regex(/^[!-~]+$/)
const settings = z.strictObject({
  login: credential.refine(login => !login.includes(':')), password: credential, maxCostUsd: z.number().positive().max(1),
})
export type DataForSeoSettings = z.infer<typeof settings>
export const windowsDataForSeo = (port: number, env: NodeJS.ProcessEnv = process.env) =>
  windowsReader('dataforseo', port, settings, env)

export function dataForSeoBindings(env: NodeJS.ProcessEnv) {
  if (!env.SITEFOLD_DATAFORSEO_CONFIG) return []
  const binding = settings.extend({ instance: z.string().regex(/^[a-f0-9]{24}$/), workspace: z.int().positive() })
  const parsed = z.array(binding).min(1).max(100).safeParse(privateJson(env.SITEFOLD_DATAFORSEO_CONFIG, 'DataForSEO configuration'))
  if (!parsed.success || new Set(parsed.data.map(b => `${b.instance}:${b.workspace}`)).size !== parsed.data.length) {
    throw new UserError('Use one private DataForSEO binding per instance and workspace with API credentials and a positive USD ceiling up to 1.')
  }
  return parsed.data
}

const market = z.custom<Market>(isMarket)
// No search operators or URL escapes: they can change the query or multiply the price.
const topic = z.string().min(1).max(80).regex(/^\p{L}[\p{L}\p{M}0-9 '-]*$/u).refine(s => !/\d{5}|  | $/.test(s))
const selection = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['visibility', 'keywords', 'competitors']), market }),
  z.strictObject({ kind: z.literal('backlinks') }),
  z.strictObject({ kind: z.literal('serp'), market, engine: z.enum(['google', 'bing', 'yahoo']),
    device: z.enum(['desktop', 'mobile']), term: topic }),
  z.strictObject({ kind: z.literal('ai'), market, platform: z.enum(['google', 'chat_gpt']) }),
])
const labs = { visibility: 'domain_rank_overview', keywords: 'ranked_keywords', competitors: 'competitors_domain' }
const depthFor = (engine: string) => engine === 'yahoo' ? 6 : 10

export function planSeo(url: string, body: unknown) {
  const options = selection.parse(body)
  const target = seoTarget(url, options.kind)
  if (options.kind === 'backlinks') {
    return { options, target, estimateUsd: 0.024036, path: 'backlinks/summary/live',
      task: { target, include_subdomains: true, exclude_internal_backlinks: true, include_indirect_links: true,
        backlinks_status_type: 'live', internal_list_limit: 1 } }
  }
  const { location, language } = markets[options.market]
  const geo = { location_code: location, language_code: language }
  if (options.kind === 'ai') {
    if (target.length > 63) throw new UserError('AI domain targets are limited to 63 characters.')
    if (options.platform === 'chat_gpt' && !supportsChatGPT(options.market)) {
      throw new UserError('ChatGPT coverage is unavailable for this market.')
    }
    return { options, target, estimateUsd: 0.101, path: 'ai_optimization/llm_mentions/target_metrics/live',
      task: { ...geo, platform: options.platform, internal_list_limit: 1,
        target: [{ domain: target, search_scope: ['sources'], include_subdomains: true }] } }
  }
  if (options.kind === 'serp') {
    if (options.engine === 'yahoo' && !supportsYahoo(options.market)) throw new UserError('Yahoo is unavailable for this market.')
    return { options, target, estimateUsd: options.engine === 'google' ? 0.004 : 0.002,
      path: `serp/${options.engine}/organic/live/regular`,
      task: { ...geo, keyword: options.term, device: options.device, depth: depthFor(options.engine) } }
  }
  const limit = labsLimits[options.kind]
  const filters = options.kind === 'visibility' ? {} : options.kind === 'keywords' ?
    { item_types: ['organic'], historical_serp_mode: 'live', order_by: ['keyword_data.keyword_info.search_volume,desc'] } :
    { item_types: ['organic'], exclude_domains: [target], order_by: ['intersections,desc'] }
  return { options, target, estimateUsd: (12_000 + 120 * limit) / 1_000_000,
    path: `dataforseo_labs/google/${labs[options.kind]}/live`, task: { target, ...geo, limit, ...filters } }
}

type Plan = ReturnType<typeof planSeo>
type Reading = { report: SeoReport; hints?: KeywordHint[] }
const count = z.int().nonnegative()
const amount = z.number().nonnegative().max(Number.MAX_SAFE_INTEGER)
const timestamp = z.string().transform(s => s.replace(' ', 'T').replace(/ \+00:00$/, 'Z')).pipe(z.iso.datetime())
const domain = z.string().max(253).toLowerCase().regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*$/)
const mismatch = () => new UserError('DataForSEO returned an unexpected scope or inconsistent data.', 502)
const geoCheck = (id: Market) => ({
  location_code: z.literal(markets[id].location), language_code: z.literal(markets[id].language),
})

function checkStatus(code: number) {
  if (code === 20000) return
  const detail = code === 40203 ? 'Daily spending limit reached (UTC).' : code === 40100 ? 'Check API Access credentials.' :
    code === 40200 ? 'Check account balance.' : code === 40205 || code === 40206 ? 'Duplicate task limit reached.' :
    'Check account access, market coverage and task status.'
  throw new UserError(`DataForSEO code ${code}. ${detail}`, 502)
}

function readTask(value: unknown, plan: Plan) {
  checkStatus(z.object({ status_code: count }).parse(value).status_code)
  const envelope = z.object({ tasks: z.tuple([z.object({ status_code: count })]) }).parse(value)
  checkStatus(envelope.tasks[0].status_code)
  const reply = z.object({ tasks_count: z.literal(1), tasks_error: z.literal(0), cost: amount,
    tasks: z.tuple([z.object({
      cost: amount, path: z.array(z.string()), data: z.record(z.string(), z.unknown()),
      result_count: z.literal(1), result: z.tuple([z.object({}).passthrough()]),
    })]),
  }).parse(value)
  const task = reply.tasks[0]
  if (reply.cost !== task.cost || task.path.join('/') !== `v3/${plan.path}`) throw mismatch()
  const { options, target } = plan
  if (options.kind !== 'backlinks') z.object(geoCheck(options.market)).parse(task.data)
  if (options.kind === 'serp') {
    if (task.data.se !== options.engine || task.data.device !== options.device || task.data.keyword !== options.term) throw mismatch()
    z.object({ se_type: z.literal('organic').optional(), depth: z.literal(depthFor(options.engine)).optional() }).parse(task.data)
  } else if (options.kind === 'ai') {
    z.object({ platform: z.literal(options.platform), target: z.tuple([z.object({
      domain: z.literal(target), search_scope: z.tuple([z.literal('sources')]), include_subdomains: z.literal(true),
    })]) }).parse(task.data)
  } else {
    if (task.data.target !== target) throw mismatch()
    if (options.kind === 'backlinks') {
      z.object({ include_subdomains: z.literal(true).optional(), exclude_internal_backlinks: z.literal(true).optional(),
        include_indirect_links: z.literal(true).optional(), backlinks_status_type: z.literal('live').optional() }).parse(task.data)
    } else {
      z.object({ se_type: z.literal('google').optional(), limit: z.literal(labsLimits[options.kind]).optional(),
        item_types: z.tuple([z.literal('organic')]).optional(), historical_serp_mode: z.literal('live').optional() }).parse(task.data)
    }
  }
  return { result: task.result[0], costUsd: reply.cost }
}

function rankingTotals(item: unknown, id: Market) {
  const { metrics } = z.object({ ...geoCheck(id), metrics: z.object({
    organic: z.record(z.string(), z.unknown()).nullable(),
  }) }).parse(item)
  const organic = metrics.organic
  const bands = ['1', '2_3', '4_10', '11_20', '21_30', '31_40', '41_50', '51_60', '61_70', '71_80', '81_90', '91_100']
  function sum(n: number) {
    let total = 0
    for (const band of bands.slice(0, n)) {
      const value = count.nullish().parse(organic?.[`pos_${band}`])
      if (value == null) return null
      total += value
    }
    return count.parse(total)
  }
  return { top3: sum(2), top10: sum(3), top100: sum(bands.length), etv: amount.nullish().parse(organic?.etv) ?? null }
}

function publicPage(address: string, target: string, exact: boolean) {
  const page = URL.parse(address)
  if (!page || !['http:', 'https:'].includes(page.protocol) ||
      (page.hostname !== target && (exact || !page.hostname.endsWith(`.${target}`)))) throw mismatch()
  if (page.username || page.password || page.port || page.search || /@|%40/i.test(page.pathname)) return null
  page.hash = ''
  return page
}

function searchPosition(result: unknown, options: Extract<Plan['options'], { kind: 'serp' }>, target: string, pages: Set<string>) {
  const { market, engine, device } = options
  const depth = depthFor(engine)
  const data = z.object({ ...geoCheck(market), keyword: z.literal(options.term), type: z.literal('organic'),
    datetime: timestamp, spell: z.object({}).nullish(), items: z.array(z.looseObject({ type: z.string() })).nullable(),
  }).parse(result)
  const hits = new Map<number, string | null>()
  const positions = new Set<number>()
  for (const item of data.items ?? []) {
    if (item.type !== 'organic') continue
    const row = z.object({ rank_group: count.positive(), domain, url: z.string(), page: count.positive().optional() }).parse(item)
    if (row.rank_group > depth || (row.page && row.page !== 1)) continue
    if (positions.has(row.rank_group)) throw mismatch()
    positions.add(row.rank_group)
    if (row.domain === target) hits.set(row.rank_group, publicPage(row.url, target, true)?.href ?? null)
  }
  const rank = hits.size && !data.spell ? Math.min(...hits.keys()) : null
  const page = rank && hits.get(rank)
  return { kind: options.kind, market, engine, device, depth, observed: data.datetime, corrected: !!data.spell,
    organic: positions.size, rank, page: page && pages.has(page) ? page : null }
}

function summarize(value: unknown, plan: Plan, pages: Set<string>): Reading {
  const { result, costUsd } = readTask(value, plan)
  const { options, target, estimateUsd } = plan
  const base = { target, estimateUsd, costUsd }
  const { kind } = options
  if (kind === 'backlinks') {
    const data = z.object({ target: z.literal(target), backlinks: count.nullable(), referring_domains: count.nullable(),
      referring_main_domains: count.nullish(), broken_backlinks: count.nullish() }).parse(result)
    return { report: { ...base, kind, links: data.backlinks, domains: data.referring_domains,
      roots: data.referring_main_domains ?? null, broken: data.broken_backlinks ?? null } }
  }
  const { market } = options
  if (kind === 'serp') return { report: { ...base, ...searchPosition(result, options, target, pages) } }
  if (kind === 'ai') {
    // Target Metrics returns its summary separately; items_count can be zero for non-zero mentions.
    const { platform } = options
    const group = (key: string | number) => z.array(z.object({ key: z.literal(key) })).max(1).nullish()
    const { aggregated_metrics: metrics } = z.object({ aggregated_metrics: z.object({
      platform: group(platform), location: group(markets[market].location), language: group(markets[market].language),
      total: z.object({ mentions: count.nullable(), ai_search_volume: count.nullish() }),
    }) }).parse(result)
    return { report: { ...base, kind, market, platform, mentions: metrics.total.mentions, volume: metrics.total.ai_search_volume ?? null } }
  }
  const geo = geoCheck(market)
  const data = z.object({ ...geo, target: z.literal(target), se_type: z.literal('google'), total_count: count,
    items_count: count, items: z.array(z.unknown()).max(labsLimits[kind]).nullable() }).parse(result)
  const items = data.items ?? [], total = data.total_count
  if (items.length !== data.items_count || total < items.length || (total && !items.length)) throw mismatch()
  if (kind === 'visibility') {
    const metrics = items.length ? rankingTotals(items[0], market) : { top3: null, top10: null, top100: null, etv: null }
    return { report: { ...base, kind, market, ...metrics } }
  }
  if (kind === 'competitors') {
    const rows = items.map(item => {
      const row = z.object({ domain, intersections: count, avg_position: amount.nullish(),
        full_domain_metrics: z.object({ organic: z.object({ etv: amount.nullish() }).nullish() }).nullish(),
      }).parse(item)
      if (row.domain.replace(/^www\./, '') === target) throw mismatch()
      return { domain: row.domain, shared: row.intersections, average: row.avg_position ?? null,
        etv: row.full_domain_metrics?.organic?.etv ?? null }
    })
    if (new Set(rows.map(r => r.domain)).size !== rows.length) throw mismatch()
    return { report: { ...base, kind, market, total, rows } }
  }
  const hints: KeywordHint[] = []
  const rows = items.map(item => {
    const { keyword_data: keyword, ranked_serp_element: hit } = z.object({
      keyword_data: z.object({ ...geo, keyword: z.string().min(1),
        keyword_info: z.object({ search_volume: count.nullish() }).nullish(),
        keyword_properties: z.object({ keyword_difficulty: count.max(100).nullish() }).nullish() }),
      ranked_serp_element: z.object({ is_lost: z.literal(false).nullish(), last_updated_time: timestamp.nullish(),
        serp_item: z.object({ type: z.literal('organic'), rank_group: count.positive(), url: z.string() }) }),
    }).parse(item)
    const page = publicPage(hit.serp_item.url, target, false)
    const matched = page && pages.has(page.href) ? page.href : null
    // Outside the approved inventory, show only short, unencoded public slugs in the owner's preview.
    const preview = page && /^\/[a-z0-9/._-]{0,179}$/i.test(page.pathname) &&
      !/\d{5}|[a-z0-9]{32}/i.test(page.pathname) ? page.href : null
    const label = keyword.keyword.normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ')
    hints.push({ label: topic.safeParse(label).success ? label : null, page: matched ?? preview })
    return { page: matched, rank: hit.serp_item.rank_group,
      volume: keyword.keyword_info?.search_volume ?? null, difficulty: keyword.keyword_properties?.keyword_difficulty ?? null,
      updated: hit.last_updated_time ?? null }
  })
  return { report: { ...base, kind, market, total, rows }, hints }
}

export async function readSeo(plan: Plan, keys: DataForSeoSettings, pages: Set<string>, request: typeof fetch) {
  if (plan.estimateUsd > keys.maxCostUsd) throw new UserError('Estimate exceeds the configured per-report ceiling.', 409)
  const authorization = Buffer.from(`${keys.login}:${keys.password}`, 'utf8').toString('base64')
  const signal = AbortSignal.timeout(plan.options.kind === 'ai' ? 130_000 : 30_000)
  let payload: unknown
  try {
    const response = await request(`https://api.dataforseo.com/v3/${plan.path}`, {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: `Basic ${authorization}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([plan.task]),
    })
    payload = await providerJson(response, 'DataForSEO', 4 * 1024 * 1024)
  } catch (error) {
    if (error instanceof UserError) throw new UserError(error.message, 502)
    if (signal.aborted || (error instanceof DOMException && error.name === 'TimeoutError')) {
      throw new UserError('DataForSEO timed out. A charge may still apply.', 502)
    }
    if (error instanceof TypeError) throw new UserError('DataForSEO connection failed. A charge may still apply.', 502)
    throw error
  }
  try {
    return summarize(payload, plan, pages)
  } catch (error) {
    if (error instanceof z.ZodError) throw new UserError('DataForSEO returned an incomplete or unexpected report.', 502)
    throw error
  }
}
