import assert from 'node:assert/strict'
import test from 'node:test'
import { exampleUrl } from '../src/contracts.ts'
import { CrawlInterrupted } from '../src/crawl.ts'
import { analyzeEvidence } from '../src/evidence.ts'
import { exampleEvidence } from '../src/example.ts'
import { liveVitals, readField, readLab } from '../src/performance.ts'
import { auditWebsite } from '../src/audit.ts'
import { compareWindows, searchConnector } from '../src/search.ts'
import { citationChecks, searchOpportunities } from '../src/strategy.ts'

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

test('the read-only Google request is bound to this session and consumes state once without contacting Google', async t => {
  const origin = 'http://127.0.0.1:4173'
  const auth = searchConnector(origin, 'synthetic', 'synthetic')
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
  const audit = await auditWebsite(exampleUrl, 1, false, () => {})
  const page = audit.pages[0]!
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    requests.push(url.hostname)
    assert.equal(options.redirect, 'error')
    if (url.hostname === 'www.googleapis.com') {
      assert.equal(url.searchParams.get('url'), page.url)
      return Response.json({ lighthouseResult: {
        requestedUrl: page.url, fetchTime: '2026-09-02T12:00:00.000Z', categories: { performance: { score: 0.85 } },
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
