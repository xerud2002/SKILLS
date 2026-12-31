import { canRepairNoindex } from './contracts.ts'
import type { IndexCapture, IndexReading, IndexSample, IndexState, InspectionResult, PageObservation } from './contracts.ts'

export function indexVerdict(result: InspectionResult): IndexState {
  const { verdict, coverage, indexing, googleCanonical, url } = result
  // A robots.txt block alone does not rule out an indexed URL.
  if (verdict === 'PASS') {
    if (indexing === 'BLOCKED_BY_META_TAG' || indexing === 'BLOCKED_BY_HTTP_HEADER' ||
        (googleCanonical && googleCanonical !== url) ||
        /\b(not indexed|not on google|excluded|duplicate|soft 404|noindex)\b/i.test(coverage ?? '')) return 'unknown'
    return 'indexed'
  }
  if (/^(submitted and indexed|indexed\b|url is on google)/i.test(coverage ?? '')) return 'unknown'
  if (verdict === 'NEUTRAL') return 'excluded'
  if (verdict === 'FAIL') return 'error'
  return 'unknown'
}

export const stateLabels = {
  indexed: 'Indexed', excluded: 'Excluded', error: 'Indexing error', unknown: 'Unclear',
  failed: 'Read failed', skipped: 'Skipped', pending: 'Pending',
} satisfies Record<IndexState, string>

export const changes = {
  lost: 'Deindexed', entered: 'Entered index', recovered: 'Reindexed',
  retained: 'Indexed at both checks', absent: 'Not indexed at both checks',
  baseline: 'First confirmed status', unconfirmed: 'No comparison',
}
export type IndexChange = keyof typeof changes
export type IndexComparison = {
  url: string; before: IndexReading | undefined; after: IndexReading | undefined; change: IndexChange
}

export const confirmed = (state?: IndexState) => state === 'indexed' || state === 'excluded' || state === 'error'

export function indexChange(before: IndexReading | undefined, after: IndexReading | undefined,
  wasIndexed: boolean, seenBefore: boolean): IndexChange {
  if (!confirmed(after?.state)) return 'unconfirmed'
  if (!confirmed(before?.state)) return seenBefore ? 'unconfirmed' : 'baseline'
  if (before?.state === 'indexed') return after?.state === 'indexed' ? 'retained' : 'lost'
  if (after?.state === 'indexed') return wasIndexed ? 'recovered' : 'entered'
  return 'absent'
}

export function compareIndex(before: IndexSample | null, after: IndexSample): IndexComparison[] {
  if (before && (before.siteId !== after.siteId || before.property !== after.property || before.id >= after.id)) {
    throw new Error('Use an earlier report of this website and exact Search Console property.')
  }
  const prior = new Map(before?.rows.map(row => [row.url, row]))
  const rows: IndexComparison[] = after.rows.map(current => {
    const previous = prior.get(current.url)
    prior.delete(current.url)
    return {
      url: current.url, before: previous, after: current,
      change: indexChange(previous, current, previous?.wasIndexed ?? false, current.seenBefore),
    }
  })
  for (const [url, previous] of prior) rows.push({ url, before: previous, after: undefined, change: 'unconfirmed' })
  return rows
}

export function indexTimeline(reports: IndexCapture[], readings: IndexReading[]) {
  const byReport = new Map(readings.map(row => [row.reportId, row]))
  let previous: IndexReading | undefined
  let wasIndexed = false, gap = 0
  return reports.toReversed().map(report => {
    const current = byReport.get(report.id)
    const step = { report, current, previous, gap, change: indexChange(previous, current, wasIndexed, !!previous) }
    if (current && confirmed(current.state)) {
      wasIndexed ||= current.state === 'indexed'
      previous = current
      gap = 0
    } else if (previous) gap++
    return step
  })
}

export function indexPlan(row: IndexComparison, page?: PageObservation) {
  const { after, change, url } = row
  const result = after?.result
  const plan = (priority: number, title: string, owner: string, action: string, verify: string, code?: string) =>
    ({ priority, title, owner, action, verify, code })
  if (!result || !confirmed(after.state)) return plan(4, 'Fill the evidence gap', 'Search Console owner',
    'No clear current index verdict. Check selection, permission, quota and conflicting fields. Do not change the page on this evidence.',
    'Inspect this exact URL again. Missing traffic or a missing example is not evidence of exclusion.')
  if (after.state === 'indexed') return plan(5, 'Monitor', 'SEO owner',
    'Indexed at this observation. No reindexing fix is indicated. Check any newer source restrictions separately.',
    'Repeat the same selection after the next release or crawl.')

  const priority = change === 'lost' ? 1 : 2
  const { indexing, fetchState, robots, googleCanonical, userCanonical } = result
  const coverage = result.coverage ?? ''
  const alternate = (googleCanonical && googleCanonical !== url) || (userCanonical && userCanonical !== url) ||
    /duplicate|alternate page|different canonical/i.test(coverage) || (page?.canonical && page.canonical !== url)
  if (robots === 'DISALLOWED' || fetchState === 'BLOCKED_ROBOTS_TXT' || indexing === 'BLOCKED_BY_ROBOTS_TXT') {
    return plan(priority, 'Check robots.txt', 'Site administrator',
      'Check the effective Googlebot rule for this path. Only narrow an unintended block on a public route. Never remove privacy controls.',
      'Test the rule against this page and a protected path. SitefoldBot and Googlebot can have different access.')
  }
  if (fetchState === 'ACCESS_DENIED' || fetchState === 'ACCESS_FORBIDDEN' || fetchState === 'BLOCKED_4XX' ||
      page?.status === 401 || page?.status === 403) {
    return plan(priority, 'Check access', 'Site administrator',
      'Confirm whether authentication or a firewall is expected. Investigate the public route and access policy without exposing restricted content.',
      'Verify the intended public response and that private routes still require authorization.')
  }
  if (fetchState === 'SERVER_ERROR' || fetchState === 'INTERNAL_CRAWL_ERROR' || page?.status === 429 || (page?.status ?? 0) >= 500) {
    return plan(priority, 'Check availability', 'Operations',
      'Compare the crawl time with origin, CDN and rate-limit logs. Isolate a transient provider failure from an application outage before changing limits.',
      'Check repeated responses on the affected route and a healthy sibling after recovery.')
  }
  if (page?.status === 304) return plan(priority, 'Verify the cached page', 'Site administrator',
    'A 304 is not a redirect. Check the matching cached response or obtain a fresh authorized copy before proposing changes.',
    'Verify the status, headers and HTML of the current representation.')
  if (fetchState === 'REDIRECT_ERROR' || /page with redirect/i.test(coverage) || page?.redirect ||
      (page?.status && page.status >= 300 && page.status < 400)) {
    return plan(priority, 'Verify the destination', 'Routing owner',
      'Check the approved move map, first hop and final page. Correct loops or broken chains; for an intentional move, inspect the destination instead.',
      'Verify the approved route, final HTML, canonical, sitemap and links. Do not redirect unrelated URLs to the homepage.')
  }
  if (fetchState === 'NOT_FOUND' || fetchState === 'INVALID_URL' || page?.status === 404 || page?.status === 410) {
    return plan(priority, 'Check removal or URL', 'Routing owner',
      'Check the exact path and release history. Restore an accidentally missing page or map a real move to its equivalent. Preserve intentional 404/410 responses.',
      'Check the restored route or approved destination and update affected internal links and sitemap entries.')
  }
  if (fetchState === 'SOFT_404' || /soft 404/i.test(coverage)) {
    return plan(priority, 'Review possible soft 404', 'Content and development',
      'Compare rendered main content with a working page and an error page. Restore useful content or fix empty rendering; return a real removal status for retired content.',
      'Check status and visible content before and after rendering. A 200 response alone is insufficient.')
  }
  if (indexing === 'BLOCKED_BY_HTTP_HEADER' || page?.noindexSource === 'header' || page?.noindexSource === 'both') {
    return plan(priority, 'Check X-Robots-Tag', 'Server or CDN owner',
      'Inspect the origin and CDN response headers. Remove only an accidental noindex for this approved path. An HTML patch cannot remove an HTTP header.',
      'Check cached and uncached response headers, robots meta and an intentional exclusion.')
  }
  if (alternate) {
    return plan(priority, 'Check canonical intent', 'SEO and CMS owner',
      'Compare content and the approved preferred URL. Keep intentional duplicates consolidated. If distinct, align declarations, internal links and sitemap with the intended canonical.',
      'Verify the preferred page is usable and compare the Google-selected canonical after a new crawl.')
  }
  if (indexing === 'BLOCKED_BY_META_TAG' || /noindex/i.test(coverage) || page?.noindex === 'yes') {
    const agreed = indexing === 'BLOCKED_BY_META_TAG' && page && canRepairNoindex(page)
    return plan(priority, 'Check noindex', 'Template or CMS owner',
      agreed ? 'Google reported a meta block and the audit found a simple robots exclusion. If accidental, change only noindex to index. Keep follow settings intact.' :
        'Compare the actual robots meta, Googlebot directives, HTTP headers and rendered head. Identify the current source before removing any accidental exclusion.',
      'Verify a public 200 HTML response, one preferred canonical and no unintended exclusion. Confirm a deliberately excluded sibling stays excluded.',
      agreed ? 'noindex' : undefined)
  }
  if (page?.robots === 'block') return plan(priority, 'Check crawl evidence', 'Site administrator',
    'The audit could not fetch this page. Check Googlebot policy separately. Do not bypass the SitefoldBot block.',
    'Confirm the intended access rules and inspect the URL with Search Console.')
  const discovered = /discovered.+not indexed/i.test(coverage)
  const crawled = /crawled.+not indexed/i.test(coverage)
  const code = !discovered && page?.html && page.status === 200 && page.canonical === url && page.noindex === 'no' ?
    ['title', 'duplicate-title', 'description'].find(key => page.findings.some(f => f.code === key)) : undefined
  return plan(change === 'lost' ? 1 : 3, discovered ? 'Review discovery' : crawled ? 'Review page usefulness' : 'Investigate exclusion',
    discovered ? 'SEO owner' : 'SEO and content owner',
    discovered ? 'Check crawlable links from relevant indexed pages, sitemap membership and server capacity. Discovery does not mean the page was fetched.' :
      'Compare the rendered main content with an indexed peer. Check originality, useful answers, duplication, internal links and canonical consistency. These are hypotheses, not a diagnosis.',
    'Compare the same page and an unaffected control after publication and a fresh Google crawl. Metadata alone does not establish quality.', code)
}
