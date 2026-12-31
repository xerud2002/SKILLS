import { setTimeout as wait } from 'node:timers/promises'
import robotsParser from 'robots-parser'
import { activeMinutes, fullLimit, isExample } from './contracts.ts'
import type { Audit, PageObservation } from './contracts.ts'
import { checkBrowser } from './browser.ts'
import { CrawlInterrupted, Frontier } from './crawl.ts'
import type { Journal } from './crawl.ts'
import { messageOf, UserError } from './errors.ts'
import { exampleGet } from './example.ts'
import { add, inspectHtml, reference } from './page.ts'
import { liveVitals } from './performance.ts'
import { readSitemaps } from './sitemap.ts'
import { inventoryCsv, reconcile } from './skills.ts'
import { agent, publicGet, startUrl } from './transport.ts'
import type { ResponseData, Transport } from './transport.ts'

const redirects = [301, 302, 303, 307, 308]
type Progress = (message: string) => void

export type AuditExtras = { expand?: boolean; browser?: boolean; journal?: Journal; resume?: boolean }

async function robotsPolicy(root: URL, get: Transport) {
  let url = new URL('/robots.txt', root)
  for (let i = 0; i < 4; i++) {
    const res = await get(url)
    if ([404, 410].includes(res.status)) {
      return { policy: robotsParser(url.href, ''), description: `HTTP ${res.status}; no robots file observed` }
    }
    if (redirects.includes(res.status)) {
      const next = reference(res.headers.location, url.href)
      if (!next || next.origin !== root.origin) {
        throw new UserError('robots.txt left this origin. Start a new audit on the approved final hostname and scheme.')
      }
      url = next
      continue
    }
    if (res.status !== 200 || /(?:text\/html|application\/xhtml)/i.test(res.headers['content-type'] ?? '') ||
        /^\s*<(?:html|!doctype)/i.test(res.body)) {
      throw new UserError(`Cannot establish robots policy (HTTP ${res.status}). No pages requested.`)
    }
    return { policy: robotsParser(url.href, res.body), description: `HTTP 200; rules checked for ${agent}` }
  }
  throw new UserError('Too many robots.txt redirects. No pages requested.')
}

async function observe(page: PageObservation, res: ResponseData, notes: string[]) {
  page.status = res.status
  page.ttfbMs = res.ttfbMs
  if (redirects.includes(res.status)) {
    page.redirect = reference(res.headers.location, page.url)?.href ?? null
    const external = page.redirect && new URL(page.redirect).origin !== new URL(page.url).origin
    if (!page.redirect || external || ![301, 308].includes(res.status)) {
      add(page, 'Technical SEO', 'Review', 'redirect', 'Review the redirect destination',
        `HTTP ${res.status}. ${external ? 'Outside this origin; not followed.' : page.redirect ?? 'Missing or unsupported Location.'}`,
        'Check the first hop and status against the approved move map.',
        'Verify the intended destination separately. Only permanent moves should use a permanent redirect.')
    }
  } else if (res.status !== 200) {
    const temporary = res.status === 429 || res.status >= 500
    add(page, 'Technical SEO', res.status >= 400 ? 'High' : 'Review', 'response', 'Review HTTP response',
      `HTTP ${res.status}. No HTML checks performed.`,
      temporary ? 'Check availability and retry later. Do not infer permanent exclusion.' :
        'Confirm the intended state and correct internal links to unintended errors.',
      'Verify the status again using the same URL and crawler identity.')
  } else if (!/^(text\/html|application\/xhtml\+xml)\b/i.test(res.headers['content-type'] ?? '')) {
    notes.push(`Skipped non-HTML source at ${new URL(page.url).pathname}.`)
  } else {
    page.bytes = Buffer.byteLength(res.body)
    if (res.ttfbMs !== null && res.ttfbMs > 800) add(page, 'Performance', 'Review', 'slow-response',
      'Slow initial response in this sample', `${res.ttfbMs} ms from request start to headers, including DNS and TLS.`,
      'Repeat from a comparable location; inspect server and cache timing before changing code.',
      'Compare several requests under like conditions. This is not a field Core Web Vital.')
    return inspectHtml(page, res, notes)
  }
  return new Set<string>()
}

function reconcileFindings(audit: Audit) {
  if (!audit.index) return
  const actions = new Map<string, [string, string]>([
    ['target_conflict', ['Check the conflicting destination',
      'Confirm which URL should be public. If the destination is intentionally excluded, preserve that restriction and correct the public reference.']],
    ['target_loop', ['Break a circular redirect or canonical path',
      'Trace the repeated hop across routing rules and head tags. Point the affected sources directly to the approved equivalent.']],
    ['target_chain', ['Review the extra destination hop',
      'Check whether the intermediate URL is required. If not, update the original reference to the approved final page.']],
    ['sitemap_conflict', ['Reconcile a sitemap entry',
      'Compare the entry with the intended index set. Keep deliberate exclusions out of the public sitemap rather than opening restricted pages.']],
    ['https_downgrade', ['Check a link from HTTPS to HTTP',
      'Verify that the approved destination serves the same content over HTTPS before changing the redirect or canonical.']],
  ])
  function describe(page: PageObservation) {
    const state = page.status === null ? `robots: ${page.robots}` : `HTTP ${page.status}`
    const destination = page.redirect ?? (page.canonical !== page.url ? page.canonical : null)
    return `${new URL(page.url).pathname} (${state}${page.noindex === 'yes' ? ', noindex' : ''})${destination ? ` points to ${destination}` : ''}`
  }
  for (const group of audit.index.findings) {
    const action = actions.get(group.code)
    if (!action) continue
    for (const sample of group.examples) {
      const page = audit.pages[sample.record - 1]
      if (!page) continue
      const target = sample.target_record && audit.pages[sample.target_record - 1]
      const evidence = `${describe(page)}.${target ? ` Target record ${sample.target_record}: ${describe(target)}.` : ''}`
      add(page, 'Technical SEO', group.level === 'conflict' ? 'High' : 'Review', group.code,
        action[0], evidence, action[1],
        'Recheck the source and every hop with the approved map. Preserve intentional exclusions.')
    }
  }
}

export async function auditWebsite(input: string, limitPages: number, google: boolean,
  progress: Progress, transport: Transport = publicGet, extras: AuditExtras = {}): Promise<Audit> {
  if (!Number.isInteger(limitPages) || limitPages < 1 || limitPages > fullLimit) {
    throw new UserError(`Use a page limit from 1 to ${fullLimit}.`)
  }
  const root = startUrl(input)
  const demo = isExample(root.href)
  const { journal } = extras
  const resumed = !!(extras.resume || journal?.seed)
  const started = Date.now()
  const elapsed = () => (journal?.elapsedMs ?? 0) + Date.now() - started
  const minutes = activeMinutes(limitPages)
  const expired = () => elapsed() >= minutes * 60_000
  const timeout = `Collection reached its ${minutes}-minute active time limit.`
  const get: Transport = url => {
    journal?.check()
    return demo ? exampleGet(url) : transport(url)
  }
  progress('Checking robots.txt')
  const { policy, description } = await robotsPolicy(root, get)
  const allowed = (url: string) => policy.isAllowed(url, agent) === true
  const delay = Math.max(1, policy.getCrawlDelay(agent) ?? 0)
  if (delay > 5) throw new UserError('The site requests a longer crawl delay than this local runner supports.')
  const read: Transport = async url => {
    if (url.origin !== root.origin || !allowed(url.href)) throw new UserError('Outside the permitted crawl scope.')
    journal?.check()
    if (expired()) throw new UserError(timeout)
    if (!demo && transport === publicGet) await wait(delay * 1_000)
    if (expired()) throw new UserError(timeout)
    return get(url)
  }
  let seed = journal?.seed
  if (!seed) {
    let maps
    if (allowed(root.href)) {
      progress('Reading sitemap evidence')
      maps = await readSitemaps(root, policy.getSitemaps(), allowed, read, !!extras.expand)
    }
    seed = { captured: new Date(started).toISOString(), sitemap: maps?.summary ?? 'Not checked',
      locations: Array.from(maps?.locations ?? []), complete: maps?.complete ?? false }
  }
  const audit: Audit = {
    url: root.href, captured: seed.captured, limitPages, pages: [], robots: description,
    sitemap: seed.sitemap, notes: [], index: null, vitals: { lab: null, field: null, notes: [] },
  }
  const locations = new Set(seed.locations)
  const frontier = new Frontier(root.href, seed.locations)
  if (journal) {
    if (!journal.seed) journal.begin(seed, { ...frontier.counts, elapsedMs: elapsed() })
    for (const step of journal.steps) {
      frontier.apply(step, Buffer.byteLength(JSON.stringify(step)))
      audit.pages.push(step.page)
      audit.notes.push(...step.notes)
    }
  }
  const restoredStart = audit.pages.length > 0
  let snapshot: ResponseData | undefined
  if (journal?.seed && !allowed(root.href)) frontier.stop = 'The starting URL is now blocked by robots.txt. Collection stopped.'
  while (!frontier.stop && audit.pages.length < limitPages) {
    journal?.check()
    const url = frontier.next()
    if (!url) break
    if (expired()) { frontier.stop = timeout; break }
    progress(`Checking URL ${audit.pages.length + 1} of up to ${limitPages}`)
    const page: PageObservation = {
      url, status: null, robots: allowed(url) ? 'allow' : 'block', noindex: 'unknown',
      canonical: null, redirect: null, sitemap: locations.has(url) ? 'yes' : seed.complete ? 'no' : 'unknown',
      inlinks: 0, ttfbMs: null, bytes: null, findings: [], html: null,
    }
    const notes: string[] = []
    let links = new Set<string>()
    let stop: string | null = null
    if (page.robots === 'block') {
      add(page, 'Technical SEO', 'Review', 'robots', 'Page not requested', `robots.txt does not allow ${agent}.`,
        'Confirm that access is intentionally restricted. Do not bypass the rule.',
        'Review the owner policy; no HTTP or page evidence was collected.')
    } else {
      try {
        const response = await read(new URL(url))
        links = await observe(page, response, notes)
        if (extras.browser && url === root.href && page.html) snapshot = response
        if (page.status === 429 || (page.status && page.status >= 500)) {
          stop = 'Stopped on a server or rate-limit response. No automatic retries.'
        }
      } catch (error) {
        if (error instanceof CrawlInterrupted) throw error
        const reason = messageOf(error, 'Unable to retrieve or process this page within the response limits.')
        add(page, 'Technical SEO', 'Review', 'incomplete', 'Page check incomplete', reason,
          'Confirm the public URL, response size and site availability.', 'Retry only when access is confirmed.')
        stop = `${new URL(url).pathname}: ${reason}`
      }
    }
    const step = frontier.entry(page, links, notes, stop)
    const data = JSON.stringify(step)
    frontier.apply(step, Buffer.byteLength(data))
    audit.pages.push(page)
    audit.notes.push(...notes)
    journal?.append(audit.pages.length, data, { ...frontier.counts, elapsedMs: elapsed() })
    if (journal && audit.pages.length % 10 === 0) await wait(0)
  }
  journal?.check()
  journal?.finish()
  let stopped = !!frontier.stop
  if (frontier.stop) audit.notes.push(frontier.stop)
  if (frontier.limited) audit.notes.push('Link discovery was capped. Inlink counts are lower bounds for this sample.')
  const reason = frontier.stop ?? (frontier.counts.queued ? 'URL budget reached.' :
    frontier.limited ? 'Discovery limit reached.' : 'Discovered queue exhausted.')
  audit.coverage = { ...frontier.counts, elapsedMs: elapsed(), reason, resumed, limitedLinks: frontier.limited }
  const titles = new Map<string, number>()
  const broken = new Map<number, string[]>()
  for (const [index, page] of audit.pages.entries()) {
    page.inlinkRecords = frontier.inlinks.get(page.url) ?? []
    page.inlinks = page.inlinkRecords.length
    if (page.status === 404 || page.status === 410) {
      for (const source of page.inlinkRecords) {
        const destinations = broken.get(source) ?? []
        destinations.push(`record ${index + 1}: ${new URL(page.url).pathname} (HTTP ${page.status})`)
        broken.set(source, destinations)
      }
    }
    const title = page.html?.title
    if (title) titles.set(title, (titles.get(title) ?? 0) + 1)
  }
  for (const [index, page] of audit.pages.entries()) {
    const gone = broken.get(index + 1)
    if (gone) add(page, 'Technical SEO', 'Medium', 'dead-link', 'Repair links to missing pages',
      `Linked destinations returning 404 or 410: ${gone.length}. Examples: ${gone.slice(0, 3).join(', ')}.`,
      'Update the referring link to an approved equivalent or remove the obsolete reference. Keep intentional removals.',
      'Recheck the source, intended destination and an unaffected link using the same sample.')
    const count = titles.get(page.html?.title ?? '') ?? 0
    if (count > 1) add(page, 'On-page SEO', 'Medium', 'duplicate-title', 'Repeated page title',
      `Same title observed on ${count} pages in this sample.`, 'Distinguish pages with different purposes.',
      'Compare titles across the same sample after editing.')
  }
  progress('Reconciling redirects and canonical URLs')
  try {
    audit.index = await reconcile(inventoryCsv(audit.pages))
    reconcileFindings(audit)
  } catch (error) {
    audit.notes.push(messageOf(error, 'Index reconciliation is unavailable.'))
  }
  const start = audit.pages[0]
  journal?.check()
  if (extras.browser) {
    if (snapshot && start && !stopped) {
      progress('Capturing first-party assets and running offline Lighthouse')
      try {
        audit.browser = await checkBrowser(start, snapshot, read, allowed, audit.notes)
      } catch (error) {
        if (error instanceof CrawlInterrupted) throw error
        stopped = true
        audit.notes.push(messageOf(error, 'Browser replay unavailable. Check Chrome or Edge and retry with a trusted page.'))
      }
    } else audit.notes.push(restoredStart ? 'Replay skipped after resume: raw HTML is never checkpointed.' :
      'Browser replay skipped: collection stopped or the starting page was not HTML.')
  }
  journal?.check()
  // Provider configuration can change between stopping the server and resuming a job.
  if (google && !demo && !stopped && !resumed && start?.html && transport === publicGet) {
    progress('Requesting opted-in Google measurements')
    audit.vitals = await liveVitals(start, process.env.SITEFOLD_PAGESPEED_API_KEY, process.env.SITEFOLD_CRUX_API_KEY, journal?.check)
  } else if (google) audit.vitals.notes.push('Google was not contacted: collection stopped, resumed or had no eligible live page.')
  journal?.check()
  return audit
}
