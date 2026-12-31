import assert from 'node:assert/strict'
import test from 'node:test'
import { bingReport } from '../src/bing.ts'
import type { InspectionResult } from '../src/contracts.ts'
import { CrawlInterrupted } from '../src/crawl.ts'
import { planSeo, readSeo } from '../src/dataforseo.ts'
import { analyzeEvidence } from '../src/evidence.ts'
import { exampleEvidence, fixtureAudit } from '../src/preflightFixtures.ts'
import { readAnalytics } from '../src/googleReports.ts'
import { indexPlan, indexVerdict } from '../src/indexHistory.ts'
import { trafficByFinding } from '../src/insights.ts'
import { liveVitals, readField, readLab } from '../src/performance.ts'
import { auditWebsite } from '../src/audit.ts'
import { compareWindows, searchConnector } from '../src/search.ts'
import { seoReading } from '../src/seo.ts'
import { citationChecks, searchOpportunities } from '../src/strategy.ts'
import { countsTemplate, readCounts } from '../src/traffic.ts'

const seoSite = 'https://www.site.example.org/shop/'
const seoKeys = { login: 'fixture', password: 'test-only', maxCostUsd: .101 }
const market = { location_code: 2642, language_code: 'ro' }
const target = 'site.example.org'

async function seoRead(options: object, path: string, data: object, result: object, cost: number) {
  const plan = planSeo(seoSite, options)
  let sent: unknown
  const response = await readSeo(plan, seoKeys, new Set([seoSite]), async (url, init) => {
    assert.equal(String(url), `https://api.dataforseo.com/v3/${path}`)
    assert.equal(init?.method, 'POST')
    assert.equal(init.redirect, 'error')
    assert.ok(init.signal)
    sent = JSON.parse(String(init.body))
    return Response.json({ status_code: 20000, tasks_count: 1, tasks_error: 0, cost, tasks: [{
      status_code: 20000, path: ['v3', ...path.split('/')], data, cost, result_count: 1, result: [result], id: 'omit',
    }] })
  })
  assert.doesNotMatch(JSON.stringify(response.report), /test-only|fixture|omit|keyword_data|check_url|status_code/)
  return { ...response, sent }
}

test('DataForSEO Labs computes cumulative organic bands only when covered and separates competitor scope', async () => {
  const data = { ...market, target }
  const sample = { ...data, se_type: 'google', total_count: 1, items_count: 1 }
  const organic = { pos_1: 0, pos_2_3: 2, pos_4_10: 5, pos_11_20: 8, pos_21_30: 0, pos_31_40: 1,
    pos_41_50: 0, pos_51_60: 0, pos_61_70: 0, pos_71_80: 0, pos_81_90: 0, pos_91_100: 2, etv: 3.25 }
  const visibility = (metrics: object) => seoRead({ kind: 'visibility', market: 'RO' },
    'dataforseo_labs/google/domain_rank_overview/live', data,
    { ...sample, items: [{ ...market, metrics: { organic: metrics, paid: { etv: 999 } } }] }, .01212)
  const first = await visibility(organic)
  assert.deepEqual(first.sent, [{ ...data, limit: 1 }])
  assert.deepEqual(first.report, { kind: 'visibility', market: 'RO', target, estimateUsd: .01212, costUsd: .01212,
    top3: 2, top10: 7, top100: 18, etv: 3.25 })
  const partial = (await visibility({ pos_1: 0, pos_2_3: 0, etv: null })).report
  assert.equal(partial.kind, 'visibility')
  assert.deepEqual([partial.top3, partial.top10, partial.top100, partial.etv], [0, null, null, null])
  await assert.rejects(visibility({ ...organic, pos_1: -1 }), /unexpected/)
  const competitor = await seoRead({ kind: 'competitors', market: 'RO' }, 'dataforseo_labs/google/competitors_domain/live', data,
    { ...sample, total_count: 42, items: [{ domain: 'other.example.org', intersections: 9, avg_position: 3.5,
      metrics: { organic: { etv: 9 } }, full_domain_metrics: { organic: { etv: 100 } } }] }, .01212)
  assert.deepEqual(competitor.sent, [{ ...data, limit: 20, exclude_domains: [target], item_types: ['organic'], order_by: ['intersections,desc'] }])
  assert.deepEqual(competitor.report, { kind: 'competitors', market: 'RO', target, estimateUsd: .0144, costUsd: .01212, total: 42,
    rows: [{ domain: 'other.example.org', shared: 9, average: 3.5, etv: 100 }] })
  const empty = await seoRead({ kind: 'keywords', market: 'RO' }, 'dataforseo_labs/google/ranked_keywords/live', data,
    { ...sample, total_count: 0, items_count: 0, items: null }, .012)
  assert.match(seoReading(empty.report), /Coverage unknown/)
  await assert.rejects(seoRead({ kind: 'keywords', market: 'RO' }, 'dataforseo_labs/google/ranked_keywords/live',
    { ...data, historical_serp_mode: 'lost' }, { ...sample, total_count: 0, items_count: 0, items: null }, .012), /unexpected/)
})

test('DataForSEO link and AI reports retain aggregate metrics only and validate the target and platform', async () => {
  const summary = (host: string) => seoRead({ kind: 'backlinks' }, 'backlinks/summary/live', { target },
    { target: host, backlinks: 47, referring_domains: 9, referring_main_domains: 8, broken_backlinks: 0, info: 'omit' }, .024036)
  const links = await summary(target)
  assert.deepEqual(links.report, { kind: 'backlinks', target, estimateUsd: .024036, costUsd: .024036, links: 47, domains: 9, roots: 8, broken: 0 })
  assert.deepEqual(links.sent, [{ target, include_subdomains: true, exclude_internal_backlinks: true, include_indirect_links: true,
    backlinks_status_type: 'live', internal_list_limit: 1 }])
  await assert.rejects(summary(`other.${target}`), /unexpected/)
  const data = { ...market, platform: 'google', target: [{ domain: target, search_scope: ['sources'], include_subdomains: true }] }
  const ai = (key: string) => seoRead({ kind: 'ai', market: 'RO', platform: 'google' }, 'ai_optimization/llm_mentions/target_metrics/live',
    data, { items_count: 0, items: [], aggregated_metrics: { total: { mentions: 6, ai_search_volume: null },
      platform: [{ key }], sources_domain: [{ key: 'omit' }] } }, .101)
  const read = await ai('google')
  assert.deepEqual(read.sent, [{ ...data, internal_list_limit: 1 }])
  assert.deepEqual(read.report, { kind: 'ai', market: 'RO', platform: 'google', target, estimateUsd: .101, costUsd: .101, mentions: 6, volume: null })
  await assert.rejects(ai('chat_gpt'), /unexpected/)
  await assert.rejects(readSeo(planSeo(seoSite, { kind: 'ai', market: 'RO', platform: 'google' }),
    { ...seoKeys, maxCostUsd: .10 }, new Set(), async () => assert.fail('Over-ceiling request')), /ceiling/)
})

test('DataForSEO uses one SERP page, exact host and organic group rank; missing and corrected results withhold positions', async () => {
  const data = { location_code: 2840, language_code: 'en', keyword: 'fixture', device: 'mobile' }
  const match = { type: 'organic', domain: 'www.site.example.org', url: seoSite, rank_group: 2, rank_absolute: 5 }
  const search = (engine: string, items: object[], change: object = {}) => seoRead({
    kind: 'serp', market: 'US', engine, term: data.keyword, device: data.device,
  }, `serp/${engine}/organic/live/regular`, { ...data, se: engine },
  { ...data, type: 'organic', datetime: '2026-01-10 12:00:00 +00:00', items, ...change }, engine === 'google' ? .004 : .002)
  for (const engine of ['google', 'bing', 'yahoo']) {
    const result = await search(engine, [{ ...match, type: 'paid' }, { ...match, domain: target, url: `https://${target}/`, rank_group: 1 }, match])
    assert.deepEqual(result.sent, [{ ...data, depth: engine === 'yahoo' ? 6 : 10 }])
    assert.equal(result.report.kind, 'serp')
    assert.equal(result.report.estimateUsd, result.report.costUsd)
    assert.deepEqual([result.report.rank, result.report.page, result.report.organic], [2, seoSite, 2])
  }
  const other = `www.${target}.other.org`
  const absent = (await search('yahoo', [{ ...match, rank_group: 7 }, { ...match, domain: other, url: `https://${other}/` }])).report
  assert.equal(absent.kind, 'serp')
  assert.deepEqual([absent.rank, absent.organic], [null, 1])
  const spelling = (await search('google', [match], { spell: { keyword: 'omit' } })).report
  assert.equal(spelling.kind, 'serp')
  assert.deepEqual([spelling.rank, spelling.corrected, spelling.page], [null, true, null])
  await assert.rejects(search('bing', [match], { location_code: 2642 }), /unexpected/)
  await assert.rejects(search('google', [{ ...match, url: 'https://other.example.org/' }]), /unexpected/)
})

const exampleUrl = 'https://example.test/'

test('the application runs the existing migration, Search Console and matched citation controls', async () => {
  const [inventory, search, answers] = await Promise.all([
    exampleEvidence('inventory'), exampleEvidence('search'), exampleEvidence('citations'),
  ])
  assert.ok(inventory.kind === 'inventory' && search.kind === 'search' && answers.kind === 'citations')
  assert.deepEqual(inventory.result.coverage.expected_target, { matched: 3, mismatched: 2, unobserved: 0 })
  assert.equal(search.result.totals.delta.clicks, -30)
  assert.equal(search.result.bridge.matched_gains, 15)
  assert.deepEqual(searchOpportunities(search.result).map(row => [row.clicks, row.impressions]), [[-25, -75]])
  assert.doesNotMatch(JSON.stringify(searchOpportunities(search.result)), /example\.test/)
  assert.deepEqual(answers.result.groups.map(g => g.citation_pct), [75, 33.3333])
  assert.equal(answers.result.comparison?.delta_pp, 0)
  assert.equal(citationChecks(answers.result)[0]?.weighting, -25)
})

test('manual answer captures count links once, omit raw evidence and exclude incomplete attempts', async () => {
  const entry = { engine: 'Sample', run: 'r1', prompt: 'p1', market: 'IE', date: '2026-10-01', status: 'complete',
    mention: 'no', evidence: 'private-capture', sources: `${exampleUrl}one\n${exampleUrl}two` }
  const target = new URL(exampleUrl)
  const data = await analyzeEvidence({ kind: 'answers', entries: [entry, { ...entry, run: 'r2', evidence: '', status: 'partial' }] }, target)
  assert.equal(data.kind, 'citations')
  assert.equal(data.result.runs, 2)
  assert.equal(data.result.groups[0]?.cited, 1)
  assert.equal(data.result.groups[0]?.excluded, 1)
  assert.doesNotMatch(JSON.stringify(data), /private-capture|example\.test/)
  await assert.rejects(analyzeEvidence({ kind: 'answers', entries: [entry, { ...entry, run: 'r2' }] }, target), /Reused evidence/)
})

test('Google import uses real aggregation, ordered equal PT windows and rejects empty observations', async () => {
  const settings = { property: 'sc-domain:example.test', days: 7, end: '2026-09-20' } as const
  const rows = [{ keys: [exampleUrl], clicks: 1, impressions: 20 }]
  const comparison = await compareWindows(settings, async () => ({ responseAggregationType: 'byPage', rows }))
  assert.equal(comparison.kind, 'search')
  assert.deepEqual(comparison.result.dates, { prior: ['2026-09-07', '2026-09-13'], current: ['2026-09-14', '2026-09-20'] })
  assert.equal(comparison.result.totals.prior.ctr_pct, 5)
  await assert.rejects(compareWindows(settings, async () => ({ responseAggregationType: 'byProperty', rows })), /incompatible/)
  await assert.rejects(compareWindows(settings, async () => ({ responseAggregationType: 'byPage', rows: [] })), /empty/)
})

test('page traffic uses every exact two-window match, not segment order, display limits or a later audit', async () => {
  const origin = 'https://site.example.org'
  const urls = Array.from({ length: 15 }, (_, i) => `${origin}/${i || ''}`)
  const options = { property: 'sc-domain:example.org', days: 7, end: '2025-07-14' } as const
  const scope = { origin, sample: { runId: 27, urls } }
  const matching = urls.slice(0, 12)
  const comparison = await compareWindows(options, async ({ startDate }) => {
    const prior = startDate === '2025-07-01'
    const keys = prior ? [...matching, urls[12], urls[13]] : [...matching.toReversed(), urls[12] + '/', urls[14]]
    return { responseAggregationType: 'byPage', rows: keys.map((url, i) => ({
      keys: [url], clicks: prior ? i + 1 : 0, impressions: 100 + i,
    })) }
  }, scope)
  assert.equal(comparison.kind, 'search')
  const { linked, segments, bridge } = comparison.result
  assert.equal(segments.length, 10)
  assert.equal(bridge.matched_keys, 12)
  assert.equal(linked?.pages.length, 12)
  assert.deepEqual(linked?.pages[11], { record: 12, prior: { clicks: 12, impressions: 111 }, current: { clicks: 0, impressions: 100 } })
  assert.doesNotMatch(JSON.stringify(comparison), /example\.org/)
  const audit = await auditWebsite(origin, 15, false, () => {}, async url => {
    const html = !['/robots.txt', '/sitemap.xml'].includes(url.pathname)
    return { body: html ? urls.slice(1).map(path => `<a href="${path}">View</a>`).join('') : '',
      headers: { 'content-type': 'text/html' }, status: html ? 200 : 404, ttfbMs: 2 }
  })
  assert.deepEqual(audit.pages.map(page => page.url), urls)
  assert.equal(trafficByFinding(audit, 27, linked)?.get('title')?.length, 12)
  assert.equal(trafficByFinding(audit, 28, linked), null)
  await assert.rejects(compareWindows(options, async () => ({
    responseAggregationType: 'byPage', rows: [{ keys: ['https://other.example.org/'], clicks: 1, impressions: 2 }],
  }), scope), /outside the selected website/)
})

test('Google index verdicts are distinct from fetch states, conflicts and possible recovery steps', () => {
  const base: InspectionResult = {
    url: 'https://site.example.org/story', verdict: 'NEUTRAL', coverage: null, lastCrawl: null,
    fetchState: 'SUCCESSFUL', indexing: 'INDEXING_ALLOWED', robots: 'ALLOWED', googleCanonical: null, userCanonical: null,
  }
  const review = (details: Partial<InspectionResult>) => {
    const result = { ...base, ...details }
    const after = { result, state: indexVerdict(result), url: result.url, record: 1, reportId: 1, observed: null, issue: null }
    return indexPlan({ url: result.url, after, before: undefined, change: 'baseline' })
  }
  for (const verdict of ['PARTIAL', 'VERDICT_UNSPECIFIED']) assert.equal(indexVerdict({ ...base, verdict }), 'unknown')
  assert.equal(indexVerdict({ ...base, verdict: 'PASS', robots: 'DISALLOWED' }), 'indexed')
  assert.equal(indexVerdict({ ...base, verdict: 'PASS', indexing: 'BLOCKED_BY_HTTP_HEADER' }), 'unknown')
  assert.equal(indexVerdict({ ...base, verdict: 'PASS', coverage: 'URL is not on Google' }), 'unknown')
  assert.equal(indexVerdict({ ...base, coverage: 'Submitted and indexed' }), 'unknown')
  assert.match(review({ robots: 'DISALLOWED' }).title, /robots.txt/)
  assert.match(review({ fetchState: 'SOFT_404' }).title, /soft 404/)
  assert.match(review({ fetchState: 'ACCESS_FORBIDDEN' }).action, /restricted/)
  assert.match(review({ fetchState: 'NOT_FOUND' }).action, /404\/410/)
  assert.match(review({ fetchState: 'REDIRECT_ERROR' }).action, /destination/)
  assert.match(review({ fetchState: 'SERVER_ERROR' }).title, /availability/)
  assert.match(review({ coverage: 'Crawled - currently not indexed' }).title, /usefulness/)
  assert.match(review({ coverage: 'Discovered - currently not indexed' }).title, /discovery/)
  assert.match(review({ googleCanonical: 'https://site.example.org/preferred' }).title, /canonical/)
  const header = review({ indexing: 'BLOCKED_BY_HTTP_HEADER' })
  assert.match(header.action, /HTML patch cannot/)
  assert.equal(header.code, undefined)
  assert.equal(review({ indexing: 'BLOCKED_BY_META_TAG' }).code, undefined, 'Google alone cannot establish current HTML')
})

test('GA4 rejects omitted, restricted, malformed or mismatched totals instead of inventing zeros', async () => {
  const row = { dimensionValues: [{ value: 'site.example.org' }], metricValues: [{ value: '0' }, { value: '5' }, { value: '0.5' }] }
  const result = {
    dimensionHeaders: [{ name: 'hostName' }], metricHeaders: ['activeUsers', 'sessions', 'keyEvents'].map(name => ({ name })),
    rowCount: 1, rows: [row], metadata: { timeZone: 'Europe/Bucharest' },
  }
  const read = (response: unknown) => readAnalytics(async () => response, '1234', 'site.example.org', '2025-02-01', '2025-02-07')
  const measured = await read(result)
  assert.equal(measured.activeUsers, 0)
  assert.equal(measured.keyEvents, 0.5)
  for (const bad of [
    { rowCount: 0, rows: [] }, { rowCount: 2 }, { rows: [{ ...row, dimensionValues: [{ value: 'other.example.org' }] }] },
    { dimensionHeaders: [{ name: 'country' }] }, { metricHeaders: result.metricHeaders.toReversed() },
    { rows: [{ ...row, metricValues: [{ value: '' }, { value: '1' }, { value: '0' }] }] },
    { rows: [{ ...row, metricValues: [{ value: '10' }, { value: '2.5' }, { value: '0' }] }] },
    { metadata: { timeZone: 'Not/AZone' } }, { metadata: { ...result.metadata, emptyReason: 'empty' } },
    { metadata: { ...result.metadata, schemaRestrictionResponse: { activeMetricRestrictions: [{}] } } },
  ]) await assert.rejects(read({ ...result, ...bad }), /No (usable GA4 row|report saved)/)
})

test('traffic imports accept blank cells, not fabricated zeros, user-level fields, formulas or incompatible periods', () => {
  const period = { end: '2024-03-03', days: 7, compare: true } as const
  const header = 'metric,current,previous\n'
  const csv = countsTemplate(false).replace('clicks,,', 'clicks,0,').replace('impressions,,', 'impressions,20,0')
    .replace('sessions,,', 'sessions,0,20').replace('convertedSessions,,', 'convertedSessions,0,3')
  const { prior, current } = readCounts('\uFEFF' + csv, false, period)
  assert.equal(current.start, '2024-02-26')
  assert.equal(prior?.end, '2024-02-25')
  assert.equal(current.metrics.ctr, 0)
  assert.equal(current.metrics.convertedRate, undefined)
  assert.equal(prior?.metrics.clicks, undefined)
  assert.equal(prior?.metrics.convertedRate, .15)
  assert.equal(readCounts(header + 'CALL_CLICKS,0,2', true, period).current.metrics.CALL_CLICKS, 0)
  for (const body of ['clicks,4,2\nclicks,1,1', 'name,1,2', 'clicks,,1', 'clicks,1,', 'CALL_CLICKS,1,2',
    'leads,=4,2', 'leads,-1,2', 'leads,2.5,1', 'leads,9007199254740992,1', 'calls,2,3,4', 'calls,1,2\n\n',
    'convertedSessions,1,2', 'sessions,1,4\nconvertedSessions,2,1']) {
    assert.throws(() => readCounts(header + body, false, period))
  }
  assert.throws(() => readCounts(csv, false, { ...period, compare: false }), /previous/)
  assert.throws(() => readCounts('contact,' + header + 'name,1,2', false, period), /template/)
  const atLimit = (header + 'leads,1,').padEnd(8192, '0')
  assert.equal(readCounts(atLimit, false, period).prior?.metrics.leads, 0)
  assert.throws(() => readCounts('\uFEFF' + atLimit.slice(0, -2), false, period), /template/)
})

test('Bing daily reports validate dates, repeated days and sparse data before calculating CTR', () => {
  const period = { end: '2024-03-03', days: 7, compare: true } as const
  const reported = (Date: string) => ({ Date, Clicks: 0, Impressions: 10 })
  const sunday = `/Date(${Date.parse('2024-03-04T06:59:00Z')}-0700)/`
  const read = (...dates: string[]) => bingReport({ d: dates.map(reported) }, 'site.example.org', period)
  const report = read(sunday)
  assert.equal(report.current.rows[0]?.label, '2024-03-03')
  assert.equal(report.current.metrics.ctr, 0)
  assert.deepEqual(report.prior?.metrics, {})
  assert.throws(() => read(sunday, '2024-03-03T00:00:00Z'), /duplicate/)
  assert.throws(() => read(sunday.replace('-0700', '+1460')), /offset/)
  assert.throws(() => read('2024-02-30T00:00:00Z'), /Invalid/)
  assert.throws(() => read('2024-03-04T00:00:00Z'), /No Bing observations/)
})

test('the read-only Google request is bound to this session and consumes state once without contacting Google', async t => {
  const origin = 'http://127.0.0.1:4173'
  const auth = searchConnector(origin, () => ({ clientId: 'synthetic', clientSecret: 'synthetic' }))
  const options = { property: 'sc-domain:example.test', days: 7, end: '2023-10-30' }
  await assert.rejects(auth.start('local', 1, 1, new URL('https://other.test/'), options), /property/)
  const url = new URL(await auth.start('local', 1, 1, new URL(exampleUrl), options))
  const state = url.searchParams.get('state')
  assert.equal(url.searchParams.get('redirect_uri'), origin + '/api/google/callback')
  assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/webmasters.readonly')
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.throws(() => auth.take('different', state), /session/)
  assert.equal(auth.take('local', state).siteId, 1)
  assert.throws(() => auth.take('local', state), /expired/)
  const next = new URL(await auth.start('local', 1, 1, new URL(exampleUrl), options))
  const later = Date.now() + 601_000
  t.mock.method(Date, 'now', () => later)
  assert.throws(() => auth.take('local', next.searchParams.get('state')), /expired/)
})

test('opted-in Google measurements keep lab and field separate and flag only p75 above the thresholds', async t => {
  const audit = await fixtureAudit(undefined, 1)
  const page = audit.pages[0]!
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    requests.push(url.hostname)
    assert.equal(options.redirect, 'error')
    if (url.hostname === 'www.googleapis.com') {
      assert.equal(url.searchParams.get('url'), page.url)
      return Response.json({ lighthouseResult: {
        requestedUrl: page.url, fetchTime: '2026-09-02T12:00:00.000Z', categories: { performance: { score: 0.85 } },
        configSettings: { formFactor: 'mobile' },
        audits: { 'total-blocking-time': { numericValue: 40 } },
      } })
    }
    assert.equal(url.hostname, 'chromeuxreport.googleapis.com')
    assert.equal(JSON.parse(String(options.body)).formFactor, 'PHONE')
    return Response.json({ record: {
      key: { url: page.url, formFactor: 'PHONE' },
      collectionPeriod: { firstDate: { year: 2026, month: 9, day: 1 }, lastDate: { year: 2026, month: 9, day: 28 } },
      metrics: { largest_contentful_paint: { percentiles: { p75: 2500 } }, interaction_to_next_paint: { percentiles: { p75: 201 } },
        cumulative_layout_shift: { percentiles: { p75: '0.10' } } },
    } })
  })
  const vitals = await liveVitals(page, 'synthetic', 'synthetic')
  assert.deepEqual(requests, ['www.googleapis.com', 'chromeuxreport.googleapis.com'])
  assert.equal(vitals.lab?.tbtMs, 40)
  assert.equal(vitals.field?.inpMs, 201)
  assert.deepEqual(page.findings.filter(f => f.category === 'Performance').map(f => f.code), ['field-INP (ms)'])
  requests.length = 0
  await assert.rejects(liveVitals(page, 'synthetic', 'synthetic', () => { throw new CrawlInterrupted() }), CrawlInterrupted)
  assert.deepEqual(requests, ['www.googleapis.com'])
  const wrongDevice = await liveVitals(page, 'synthetic', 'synthetic', undefined, async input =>
    String(input).includes('chromeuxreport') ? new Response(null, { status: 404 }) :
      Response.json({ lighthouseResult: {
        requestedUrl: page.url, fetchTime: '2026-09-02T12:00:00.000Z', categories: { performance: { score: 0 } },
        configSettings: { formFactor: 'desktop' }, audits: {},
      } }))
  assert.equal(wrongDevice.lab, null)
  assert.equal(wrongDevice.field, null)
  assert.match(wrongDevice.notes.join(' '), /mobile lab.*no public field record/)
})

test('performance evidence keeps measured zeroes, missing metrics, lab and exact-URL field data distinct', async () => {
  const lab = {
    requestedUrl: exampleUrl, fetchTime: '2026-09-02T12:00:00.000Z', categories: { performance: { score: 0.79 } },
    audits: { 'largest-contentful-paint': { numericValue: 2431 }, 'cumulative-layout-shift': { numericValue: 0 },
      'unused-css-rules': { details: { overallSavingsMs: 85, items: ['omitted'] } },
      'unused-javascript': { details: { overallSavingsMs: 120 } }, 'other': { details: { overallSavingsMs: 200 } } },
  }
  const saved = await analyzeEvidence({ kind: 'vitals', report: JSON.stringify({ lighthouseResult: lab }) }, new URL(exampleUrl))
  assert.equal(saved.kind, 'vitals')
  assert.equal(saved.result.lab?.performance, 79)
  assert.equal(saved.result.lab?.cls, 0)
  assert.equal(saved.result.lab?.tbtMs, null)
  assert.deepEqual(saved.result.lab?.opportunities?.map(item => item.ms), [120, 85])
  assert.doesNotMatch(JSON.stringify(saved), /omitted/)
  assert.equal(saved.result.field, null)
  assert.throws(() => readLab({ ...lab, finalUrl: exampleUrl + 'other' }, exampleUrl), /exact/)
  const record = {
    key: { url: exampleUrl, formFactor: 'PHONE' },
    collectionPeriod: { firstDate: { year: 2026, month: 9, day: 1 }, lastDate: { year: 2026, month: 9, day: 28 } },
    metrics: { interaction_to_next_paint: { percentiles: { p75: 220 } }, cumulative_layout_shift: { percentiles: { p75: '0.03' } } },
  }
  const field = readField(record, exampleUrl)
  assert.equal(field.cls, 0.03)
  assert.equal(field.inpMs, 220)
  assert.equal(field.lcpMs, null)
  assert.throws(() => readField({ ...record, key: { origin: 'https://example.test' } }, exampleUrl), /URL record/)
})
