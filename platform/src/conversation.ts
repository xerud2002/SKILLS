import { allFindings, auditMode, compareAudits } from './contracts.ts'
import type { AssistantFocus, Audit, CitationResult, SearchResult } from './contracts.ts'
import { guidance } from './guidance.ts'
import { actionPlan, benchmark, journeySignals, siteStructure } from './insights.ts'
import { bottlenecks, citationChecks, landingAdvice, searchOpportunities } from './strategy.ts'

export type Reply = {
  title: string; lines: string[]; pages?: string[]; pattern?: string; focus?: AssistantFocus
  section?: 'growth' | 'experts' | 'source'
}
type Context = {
  audit: Audit; selected: string; previous?: Audit | null; peer?: Audit | null
  search?: SearchResult | undefined; citations?: CitationResult | undefined
}

const matchers = [
  ['title', /\b(page title|titles?|titlu)\b/], ['description', /\b(description|descriere)\b/],
  ['viewport', /\bviewport\b/], ['zoom', /\bzoom\b/], ['html-wcag/h37', /\balt( text)?\b/],
  ['dead-link', /\b(broken links?|dead links?)\b/], ['json-ld', /\b(schema|structured data|json-ld)\b/],
  ['noindex', /\bnoindex\b/], ['h1', /\bh1\b/], ['language', /\b(document language|html lang|limba)\b/],
  ['image-size', /\b(image size|image dimensions)\b/], ['html-input-missing-label', /\b(input label|form label)\b/],
] as const

export function answerQuestion(question: string, context: Context): Reply {
  const { audit, peer, previous, selected, search, citations } = context
  const text = question.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const items = actionPlan(audit)
  const html = audit.pages.filter(p => p.html)
  if (/\b(competitors?|rivals?|other (web)?site|competition|concuren\w*|competitori?)\b/.test(text)) {
    if (!peer || new URL(peer.url).hostname === new URL(audit.url).hostname) {
      return { title: 'Choose a comparison', lines: ['Select a saved audit from another host in this workspace. No new collection will start.'] }
    }
    const compared = benchmark(audit, peer)
    return { title: `Compared with ${new URL(peer.url).hostname}`, lines: [
      `${audit.pages.length} URL records here vs. ${peer.pages.length} there (${peer.captured}). Each rate uses its own eligible sample.`,
      ...compared.rows.slice(0, 7).map(row => `${row.label}: ${row.current} vs. ${row.peer}.`),
      'Check template mix and dates before acting. This does not measure market position.',
    ], section: 'experts' }
  }
  if (/\b(changed?|history|earlier|previous|before|since|regressions?|schimb\w*|anterior)\b/.test(text)) {
    if (!previous || previous.url !== audit.url) return { title: 'No comparable history', lines: ['A second audit of this exact address is needed.'] }
    const change = compareAudits(previous, audit)
    return { title: 'What changed', lines: [
      `Since ${previous.captured}: ${change.comparable} shared, source-checked HTML pages. ${change.responses.length} HTTP changes.`,
      change.comparable ? `${change.added.length} new findings; ${change.removed.length} not seen again. Missing pages are not fixes.` :
        'No comparable checked HTML. A change in the total is not evidence of improvement.',
      ...change.responses.slice(0, 2), ...change.added.slice(0, 3).map(s => `New: ${s}`),
    ] }
  }
  if (/\b(crawl\w*|page limit|url limit|site structure|how many pages|up to \d+|cate pagini|limita|structura)\b/.test(text)) {
    const c = audit.coverage
    const unlinked = audit.pages.some(p => p.inlinkRecords) ? siteStructure(audit).filter(p => p.hops === null).length : null
    return { title: 'Collection scope', lines: [
      `${auditMode(audit.limitPages)}: a budget of ${audit.limitPages} URL records, including redirects and blocked URLs. Recorded ${audit.pages.length}, of which ${html.length} were HTML.`,
      c ? `${c.discovered} discovered, ${c.queued} left unchecked, ${c.blocked} blocked, ${c.failed} failed. ${c.reason}` :
        'This audit does not include queue counters.',
      unlinked === null ? 'Link paths are unknown.' : `${unlinked} records have no observed path from the start. That does not prove they are orphans.`,
      'Inspect the depth chart under Pages. To change scope, choose a different page limit on a new authorized audit. Discovery is not a complete site census.',
    ] }
  }
  if (/\b(quot\w*|leads?|bookings?|calls?|convers\w*|sales|orders?|checkout|enquiries|cereri|ofert[ae]|vanzari)\b/.test(text)) {
    const sales = /\b(sales|orders?|checkout|vanzari)\b/.test(text)
    const signals = journeySignals(audit)
    const pages = sales ? signals.sales : signals.leads
    const sample = pages[0] && audit.pages.find(p => p.url === pages[0]!.url)
    const advice = sample && landingAdvice(sample)[0]
    return { title: sales ? 'Test the purchase handoff' : 'Test the quotation path', lines: [
      signals.checked.length ? `${pages.length} of ${signals.checked.length} checked pages show ${sales ? 'Product markup' :
        'a phone link, mail link or possible contact form'}. These are not measured conversions.` : 'This audit has no journey measurements.',
      ...(advice && sample ? [`${new URL(sample.url).pathname}: ${advice}`] : []),
      sales ? 'Verify total price and availability beside the purchase action. Measure checkout starts and confirmed orders, checking errors and refunds.' :
        'Test a specific request-a-quote action beside one service. Explain the next step. Compare form starts and confirmed qualified requests, not just taps.',
      'Use the same audience and an unchanged control. Revert if completion quality or accessibility falls.',
    ], pages: pages.slice(0, 3).map(p => p.url), section: 'growth' }
  }
  if (/\b(traffic|clicks?|ctr|impressions?|search console|trafic)\b/.test(text)) {
    if (!search) return { title: 'Traffic is unknown', lines: ['Attach a like-for-like Search Console comparison. HTML does not measure clicks.'] }
    const first = search.segments && searchOpportunities(search)[0]
    return { title: 'Observed search traffic', section: 'experts', lines: [
      `${search.dates.prior.join(' to ')} vs. ${search.dates.current.join(' to ')} PT: ${search.totals.delta.clicks} clicks change in exported rows.`,
      `${search.bridge.overlap} overlap. Matched gains +${search.bridge.matched_gains}, losses ${search.bridge.matched_losses}. Verify row limits and coverage first.`,
      !search.segments ? 'Segment evidence unavailable in this saved comparison.' :
        first ? `Check records ${first.prior} before and ${first.current} now. ${first.next}` : 'No comparable decline in the listed segments. Do not infer a cause.',
    ] }
  }
  if (/\b(citations?|ai visibility|ai search|citari)\b/.test(text)) {
    if (!citations) return { title: 'Citation evidence needed', lines: ['Attach a saved answer ledger. A website audit cannot establish whether an AI answer cited it.'] }
    return { title: `${citations.runs} logged answers`, section: 'experts', lines: [
      ...citationChecks(citations).slice(0, 3).map(row => `${row.engine} / ${row.market} / ${row.date}: ${row.cited} cited, ${row.assessed} assessed, ${row.excluded} excluded. ${row.next}`),
      'Supplied labels only. Compare shared prompts, not raw link totals.',
    ] }
  }
  if (/\b(speed|slow|load\w*|performance|lcp|cls|inp|viteza)\b/.test(text)) {
    const issues = bottlenecks(audit)
    const field = audit.vitals.field
    return { title: 'Loading and real-user measurements', section: 'experts', lines: [
      `${issues.length} sampled HTML pages have timing, image sizing or script signals. These are hypotheses, not measured causes.`,
      ...issues.slice(0, 3).map(row => `${new URL(row.page.url).pathname}: ${row.tests.join(' ')}`),
      field ? `CrUX p75 ${field.device}, ${field.period}: LCP (ms) ${field.lcpMs ?? 'unknown'}, INP (ms) ${field.inpMs ?? 'unknown'}, CLS ${field.cls ?? 'unknown'}.` :
        'No field period in this audit. Lab blocking time is not INP. See Specialists for separate imports.',
    ], pages: issues.slice(0, 3).map(row => row.page.url) }
  }
  if (/\b(content|keywords?|topics?|readers?|cannibali\w*|continut)\b/.test(text)) {
    const signals = journeySignals(audit)
    return { title: 'Plan an editorial review', section: 'experts', lines: [
      signals.checked.length ? `${signals.readership.length} article signals from ${signals.checked.length} checked pages. ${signals.onward} have an eligible onward link.` :
        'No article measurements in this audit.',
      'Compare intended topics to titles and H1s. For overlap, check the same landing pages by query and market before changing a route. Confirm demand before filling a gap.',
    ] }
  }
  const named = /\[([^\]]+)\]/.exec(text)?.[1] ?? matchers.find(([, expression]) => expression.test(text))?.[0]
  const category = /\b(accessibility|accessible|accesibilitate)\b/.test(text) ? 'Accessibility' :
    /\b(mobile|ux|layout|mobil)\b/.test(text) ? 'Experience' : /\b(redirect\w*|indexing|canonical|seo)\b/.test(text) ? 'Technical SEO' : ''
  const implement = /\b(code|html|patch|implement\w*|cod|snippet)\b/.test(text)
  const verify = /\b(test|verify|verification|retest|rollback|verific\w*)\b/.test(text)
  const prioritize = /\b(priorit\w*|first|urgent|incep|intai)\b/.test(text)
  const summary = /\b(wrong|problems?|overview|summary|audit|issues?|findings?|improve\w*|fix|repar\w*|probleme|imbunatat\w*)\b/.test(text)
  if (!named && !category && !implement && !verify && !prioritize && !summary && !/\b(why|explain|this|de ce)\b/.test(text)) {
    return { title: 'Outside this audit', lines: ['Ask about findings, implementation, quotes, performance, traffic, citations, competitors or changes. I cannot browse, deploy or edit a website.'] }
  }
  let chosen = items[0]
  if (named) {
    chosen = items.find(item => item.code.toLowerCase() === named)
    if (!chosen && named === 'title') chosen = items.find(item => item.code === 'duplicate-title')
  } else if (/\bcanonical\b/.test(text)) chosen = items.find(i => i.code.startsWith('canonical-'))
  else if (category) chosen = items.find(i => i.category === category || (/\bseo\b/.test(text) && i.category === 'On-page SEO'))
  else if (selected && !prioritize && (!summary || implement || verify || /\b(this|it)\b/.test(text))) {
    chosen = items.find(item => item.code === selected)
  }
  if (!chosen) return { title: 'No matching listed finding', lines: [`${audit.pages.length} URL records; ${html.length} HTML pages. Unavailable checks are not passes.`] }
  const guide = guidance(chosen)
  const mode = implement ? 'implement' : verify ? 'verify' : prioritize ? 'prioritize' : 'explain'
  const reply: Reply = {
    title: `${chosen.title} [${chosen.code}]`, focus: { mode, code: chosen.code }, pages: chosen.samples,
    lines: [
      ...(summary || prioritize ? [`${allFindings(audit).length} listed findings across ${audit.pages.length} records. ${items.filter(i => i.severity === 'High').length} high-priority actions.`] : []),
      `${chosen.severity} priority / ${chosen.count} affected URL(s) / ${chosen.owner}. First example: ${chosen.evidence}`,
      guide.why, chosen.fix,
      ...(implement ? [guide.change, guide.pattern ? 'Adapt these placeholders on staging. No changes were applied.' :
        'There is no safe generic code change for this finding. Confirm the intended behavior and locate the responsible route or template.'] : []),
      `Verify: ${chosen.verify}`, ...(verify || implement ? [`Rollback: ${guide.rollback}`] : []),
      ...(summary && !implement && !named && !category ? items.filter(i => i !== chosen).slice(0, 2).map(i => `Also review: ${i.title} [${i.code}] on ${i.count} URL(s).`) : []),
    ],
  }
  if (implement && guide.pattern) reply.pattern = guide.pattern
  if (implement) reply.section = 'source'
  return reply
}
