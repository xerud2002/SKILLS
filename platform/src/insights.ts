import { allFindings, recheckIndex, recheckRule, severities, shareFields } from './contracts.ts'
import type { Audit, Finding, PageObservation, PageTraffic, SearchResult } from './contracts.ts'

const owners = {
  'Technical SEO': 'SEO & engineering', 'On-page SEO': 'Content', Accessibility: 'Design & engineering',
  'Structured data': 'SEO & content', Performance: 'Engineering', Experience: 'Design & growth',
}

export function siteStructure(audit: Audit) {
  const graph = audit.pages.map(() => new Set<number>())
  const addresses = new Map(audit.pages.map((page, i) => [page.url, i]))
  for (const [i, page] of audit.pages.entries()) {
    for (const source of page.inlinkRecords ?? []) graph[source - 1]?.add(i)
    const target = page.redirect && addresses.get(page.redirect)
    if (typeof target === 'number') graph[i]!.add(target)
  }
  const depth = new Map<number, number>([[0, 0]])
  const parent = new Map<number, number>()
  for (const [i, hops] of depth) {
    for (const target of graph[i] ?? []) {
      if (depth.has(target)) continue
      depth.set(target, hops + 1)
      parent.set(target, i)
    }
  }
  return audit.pages.map((page, index) => ({
    page, index, hops: depth.get(index) ?? null, parent: parent.get(index), onward: graph[index]!.size,
  }))
}

export function actionPlan(audit: Audit) {
  const groups = new Map<string, { finding: Finding; urls: Set<string> }>()
  for (const { url, ...finding } of allFindings(audit)) {
    const group = groups.get(finding.code) ?? { finding, urls: new Set<string>() }
    group.urls.add(url)
    groups.set(finding.code, group)
  }
  return Array.from(groups.values(), ({ finding, urls }) => {
    // Reconciliation emits only three examples per group, but counts every source.
    const count = audit.index?.findings.find(row => row.code === finding.code)?.count ?? urls.size
    const effort = finding.severity === 'Review' ? 'Investigate first' :
      finding.category === 'On-page SEO' && count === 1 ? 'Small' : 'Moderate'
    return { ...finding, count, samples: [...urls].slice(0, 3), owner: owners[finding.category], effort }
  }).sort((a, b) => severities.indexOf(a.severity) - severities.indexOf(b.severity) ||
    b.count - a.count || a.code.localeCompare(b.code))
}

export type Action = ReturnType<typeof actionPlan>[number]

export function trafficByFinding(audit: Audit, runId: number, linked: SearchResult['linked']) {
  if (linked?.runId !== runId) return null
  const groups = new Map<string, PageTraffic[]>()
  for (const row of linked.pages) {
    const page = audit.pages[row.record - 1]
    if (!page) return null
    for (const code of new Set(page.findings.map(finding => finding.code))) {
      const rows = groups.get(code) ?? []
      rows.push(row)
      groups.set(code, rows)
    }
  }
  return groups
}

export const fixStages = ['Planned', 'In progress', 'Ready for retest', 'Reviewed'] as const
export type FixStage = typeof fixStages[number]
export type TrackedFix = {
  baselineId: number; afterId: number; revision: number; stage: FixStage; item: Action
  retest: ReturnType<typeof retest> | null
}

export function retest(item: Action, before: Audit, after: Audit) {
  const pages = before.pages.filter(p => p.findings.some(f => f.code === item.code))
  const result: Record<ReturnType<typeof recheckRule>, string[]> = { recurring: [], notSeen: [], unverified: [] }
  const index = recheckIndex(before, after)
  for (const { url } of pages) result[recheckRule(before, after, url, item.code, index)].push(url)
  return { ...result, unlisted: item.count - pages.length }
}

export function renderRows(audit: Audit) {
  const source = audit.pages[0]
  const replay = audit.browser
  if (!source?.html || !replay) return []
  const compareSignals = source.html.signals && replay.html.signals
  function facts(page: Pick<PageObservation, 'canonical' | 'noindex' | 'findings'>, html: NonNullable<PageObservation['html']>) {
    const signals = html.signals
    return {
      Title: html.title || 'Missing', Description: html.description || 'Missing', H1: html.h1.join(' / ') || 'Missing',
      Outline: html.headings.map(n => `H${n}`).join(' > ') || 'Missing',
      Canonical: page.canonical ?? 'Not observed', Noindex: page.noindex,
      'Internal links': String(html.internal), 'Images missing alt': String(html.missingAlt),
      'JSON-LD': `${html.blocks} blocks: ${html.schemas.join(', ') || 'no types identified'}`,
      'Accessibility findings': html.accessibilityChecked
        ? String(page.findings.filter(f => f.category === 'Accessibility').length) : 'Incomplete',
      ...(compareSignals && signals ? {
        'Device-width viewport': signals.deviceWidth ? 'Declared' : 'Not found',
        'Open Graph fields': signals.sharing.join(', ') || 'None of the four checked',
        'Phone / mail links': `${signals.callLinks} / ${signals.mailLinks}`,
        'Potential contact forms / forms': `${signals.contactForms} / ${signals.forms}`,
        'Product declarations': String(signals.products),
        'Eligible onward links': String(signals.onwardLinks),
      } : {}),
    }
  }
  const before = facts(source, source.html)
  const after: Record<string, string> = facts(replay, replay.html)
  return Object.entries(before).map(([label, value]) => ({ label, source: value, rendered: after[label]! }))
}

function rate(pages: PageObservation[], affected: (page: PageObservation) => boolean) {
  if (!pages.length) return 'Unavailable'
  const count = pages.filter(affected).length
  return `${count}/${pages.length} (${+(100 * count / pages.length).toFixed(1)}%)`
}

export function journeySignals(audit: Audit) {
  const checked = audit.pages.flatMap(p => p.html?.signals ? [{ url: p.url, ...p.html.signals }] : [])
  const leads = checked.filter(s => s.callLinks || s.mailLinks || s.contactForms)
  const sales = checked.filter(s => s.products)
  const readership = checked.filter(s => s.article)
  return {
    checked, leads, sales, readership,
    callPages: leads.filter(s => s.callLinks).length,
    mailPages: leads.filter(s => s.mailLinks).length,
    formPages: leads.filter(s => s.contactForms).length,
    products: sales.reduce((sum, s) => sum + s.products, 0),
    withOffers: sales.reduce((sum, s) => sum + s.withOffers, 0),
    onward: readership.filter(s => s.onwardLinks).length,
  }
}

export function expertChecks(audit: Audit) {
  const { pages } = audit
  const html = pages.filter(p => p.html)
  const checked = html.filter(p => p.html?.signals)
  const affected = (category: Finding['category']) => (page: PageObservation) => page.findings.some(f => f.category === category)
  const cards: { category: Finding['category']; title: string; measure: string; result: string; next: string }[] = [
    {
      category: 'Technical SEO', title: 'Delivery & indexing', measure: 'HTTP errors / responses',
      result: rate(pages.filter(p => p.status !== null), p => p.status! >= 400),
      next: audit.index ? `Distinct blocking targets: ${audit.index.target_blockers.distinct_targets}. Check owner intent before changing routes.` :
        'Index reconciliation unavailable. Confirm the intended routes and repeat the inventory check.',
    },
    {
      category: 'On-page SEO', title: 'Content & search', measure: 'Title, description or heading findings / HTML',
      result: rate(html, affected('On-page SEO')),
      next: 'Match the title and main heading to one visitor need. Contrast similar pages before rewriting.',
    },
    {
      category: 'Accessibility', title: 'Accessible journeys', measure: 'Findings / completed source checks',
      result: rate(html.filter(p => p.html?.accessibilityChecked), affected('Accessibility')),
      next: 'Test keyboard focus, error recovery and screen reader announcements through a complete journey.',
    },
    {
      category: 'Structured data', title: 'Structured data', measure: 'Local profile issues / pages with JSON-LD',
      result: rate(html.filter(p => p.html?.blocks), affected('Structured data')),
      next: 'Check properties against visible, verified facts. An unsupported type needs review, not removal.',
    },
    {
      category: 'Performance', title: 'Frontend performance', measure: 'Unsized images or sync head scripts / checked HTML',
      result: rate(checked, p => Boolean(p.html?.signals?.unsizedImages || p.html?.signals?.blockingScripts)),
      next: 'Inspect a matched trace before changing script order or media sizing. Source clues are not field measurements.',
    },
    {
      category: 'Experience', title: 'Mobile & sharing', measure: 'Device-width viewport / checked HTML',
      result: rate(checked, p => Boolean(p.html?.signals?.deviceWidth)),
      next: `Four Open Graph fields present: ${rate(checked, p => p.html?.signals?.sharing.length === shareFields.length)}. Test actual layout and sharing separately.`,
    },
  ]
  return cards
}

function observations(audit: Audit) {
  const html = audit.pages.filter(p => p.html)
  const checked = html.filter(p => p.html?.signals)
  const has = (code: string) => (p: PageObservation) => p.findings.some(f => f.code === code)
  return {
    'HTTP errors / responses': rate(audit.pages.filter(p => p.status !== null), p => p.status! >= 400),
    'Title issues / HTML': rate(html, has('title')),
    'Description issues / HTML': rate(html, has('description')),
    'No usable canonical / HTML': rate(html, p => !p.canonical),
    'Noindex / HTML': rate(html, p => p.noindex === 'yes'),
    'Accessibility findings / checked HTML': rate(html.filter(p => p.html?.accessibilityChecked),
      p => p.findings.some(f => f.category === 'Accessibility')),
    'JSON-LD issues / pages with markup': rate(html.filter(p => p.html?.blocks), has('json-ld')),
    'Mobile viewport / checked HTML': rate(checked, p => Boolean(p.html?.signals?.deviceWidth)),
    'Unsized images / checked pages with images': rate(checked.filter(p => p.html?.images), p => Boolean(p.html?.signals?.unsizedImages)),
    'Complete sharing fields / checked HTML': rate(checked, p => p.html?.signals?.sharing.length === shareFields.length),
  }
}

export function benchmark(audit: Audit, peer: Audit) {
  const other: Record<string, string> = observations(peer)
  const rows = Object.entries(observations(audit)).map(([label, current]) => ({ label, current, peer: other[label]! }))
  const a = audit.vitals.field
  const b = peer.vitals.field
  const field = a && b && a.period === b.period && a.device === b.device ? `${a.device} / ${a.period}` : null
  if (field && a && b) {
    for (const [key, label] of [['lcpMs', 'LCP (ms)'], ['inpMs', 'INP (ms)'], ['cls', 'CLS']] as const) {
      rows.push({ label: `CrUX p75 ${label}`, current: String(a[key] ?? 'Unavailable'), peer: String(b[key] ?? 'Unavailable') })
    }
  }
  return { rows, field }
}
