import type { Audit, CitationResult, PageObservation, SearchResult } from './contracts.ts'

const tokens = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[\p{L}\p{N}]+/gu) ?? []

function topicIndex(audit: Audit) {
  return audit.pages.flatMap((page, index) => {
    if (!page.html || page.status !== 200) return []
    return [{
      page, index, title: new Set(tokens(page.html.title)), descriptions: new Set(tokens(page.html.description)),
      headings: page.html.h1.map(h => new Set(tokens(h))),
      candidate: page.noindex === 'no' && (!page.canonical || page.canonical === page.url),
    }]
  })
}

export function topicSeeds(audit: Audit) {
  const list = new Set<string>()
  for (const page of audit.pages) {
    const heading = page.html?.h1[0]
    if (heading && /^[\p{L}\p{M} ,'-]{3,60}$/u.test(heading)) list.add(heading)
    if (list.size === 5) break
  }
  return Array.from(list)
}

export function editorialPlan(audit: Audit, input: string, peer?: Audit | null) {
  const subjects = input.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  if (!subjects.length || subjects.length > 20 || subjects.some(s => s.length > 80 || !tokens(s).length)) {
    return { error: 'Use 1 to 20 topics, one per line, up to 80 characters each, with letters or numbers.' }
  }
  const index = topicIndex(audit)
  if (!index.length) return { error: 'No HTML observations in this sample. Topic coverage is unknown.' }
  const comparison = peer && topicIndex(peer)
  const rows = subjects.map(topic => {
    const words = tokens(topic)
    const match = (field: Set<string>) => words.every(w => field.has(w))
    const focus = (row: typeof index[number]) => match(row.title) || row.headings.some(match)
    const all = index.filter(focus)
    const matches = all.filter(row => row.candidate)
    const other = comparison?.length ? comparison.filter(row => row.candidate && focus(row)).length : null
    const single = matches.length === 1 ? matches[0] : undefined
    const context = index.filter(row => row.candidate && !focus(row) && match(row.descriptions))
    const source = single && !audit.coverage?.limitedLinks && single.page.inlinkRecords ?
      context.find(row => !single.page.inlinkRecords!.includes(row.index + 1)) : undefined
    let decision: string, next: string
    if (matches.length > 1) {
      decision = 'Overlap candidate'
      next = 'Check the same query and market by landing page across two final periods. Separate distinct needs before considering a merge.'
    } else if (single) {
      if (!match(single.title) || !single.headings.some(match)) {
        decision = 'Align the page promise'
        next = 'Review the title and H1 together. Clarify the visitor outcome without forcing exact keywords.'
      } else {
        decision = 'Review existing coverage'
        next = 'Verify that the opening answers the need, include a dated example and give readers a relevant next step.'
      }
    } else if (all.length) {
      decision = 'Confirm exclusions'
      next = 'Only excluded or consolidated matches. Confirm the preferred page and owner intent before proposing new content.'
    } else {
      decision = 'Potential gap'
      next = context.length ? 'Check the description matches and body content first. Expand the closest useful page if the need is distinct.' :
        'Inspect unsampled pages and synonyms. Validate demand before commissioning an answer, first-hand example and next step.'
    }
    return {
      topic, decision, next, other, matches: matches.length, excluded: all.length - matches.length,
      examples: [...matches, ...all.filter(row => !row.candidate), ...context].slice(0, 4).map(row => row.page.url),
      link: source && single ? { from: source.page.url, to: single.page.url } : null,
    }
  })
  const brief = [`Editorial review | ${audit.url} | ${audit.captured}`,
    'Topic hypotheses from sampled metadata only. Not traffic, demand, ranking or proof of cannibalization.',
    ...(peer ? [`Other sample: ${peer.url} | ${peer.captured} | ${peer.pages.length} URL records. Dates and coverage may differ.`] : []),
    ...rows.map(row => [
      `${row.topic} - ${row.decision} (${row.matches} candidate pages, ${row.excluded} excluded or alternate)`,
      ...(peer ? [`Candidates in the other sample: ${row.other ?? 'unknown'}`] : []),
      row.next, ...row.examples, ...(row.link ? [`Review a contextual link: ${row.link.from} to ${row.link.to}`] : []),
    ].join('\n')),
    'Editor: confirm audience, intent, sources, owner and one success metric before drafting. SEO: compare like pages and periods after approval. Restore prior copy if the control regresses.',
  ].join('\n\n')
  return { rows, brief }
}

export function searchOpportunities(data: SearchResult) {
  return data.segments.flatMap(segment => {
    const pair = data.by === 'key' ? segment : segment.bridge?.matched_totals
    if (!pair?.delta || !pair.current || !pair.prior || !segment.prior_record || !segment.current_record) return []
    const { clicks, impressions, ctr_pp } = pair.delta
    if (clicks >= 0 && (ctr_pp === null || ctr_pp >= 0)) return []
    const next = ctr_pp !== null && ctr_pp < 0 && impressions >= 0 ?
      'CTR fell without an exposure decline. Compare device, appearance and position before testing the snippet.' :
      impressions < 0 ? 'Exposure fell. Compare availability, demand and position on these same keys before rewriting.' :
        'Check coverage and CTR denominators before prioritizing.'
    return [{ prior: segment.prior_record, current: segment.current_record, clicks, impressions, ctr_pp, next,
      overlap: segment.bridge?.overlap ?? 'complete' }]
  }).sort((a, b) => a.clicks - b.clicks || a.current - b.current)
}

export function citationChecks(data: CitationResult) {
  return data.groups.map(group => {
    const rate = group.prompts.equal_weight_citation_pct
    const next = !group.assessed ? 'Recover complete captures; this cohort cannot support a rate.' :
      group.mention_only ? 'Review mention-only captures. Check the exact source panel and whether a dated public passage supports the claim.' :
        group.cited ? 'Check a cited claim against the dated passage, including geography, units and freshness.' :
          'Check the sampled questions against available public answers. Confirm the source panel was captured before changing copy.'
    const weighting = group.citation_pct !== null && rate !== null ? +(rate - group.citation_pct).toFixed(4) : null
    return { ...group, next, weighting }
  })
}

export function landingAdvice(page: PageObservation) {
  const content = page.html?.content
  if (!content) return []
  const advice: string[] = []
  if (content.formsWithoutSubmit) advice.push('Check the submit path with a keyboard. A form has fields but no enabled native submit control inside it.')
  if (content.largestForm >= 5) advice.push('Review each field of the longest form. Test deferring one optional question, monitoring qualified completions.')
  if (!content.actions) advice.push('Confirm the intended next step. No matching action label or contact link was detected; check wording and rendered controls.')
  if (content.genericLinks) advice.push('Replace ambiguous link text with the specific destination where context is missing.')
  if (page.html?.signals?.article && !content.paragraphs) advice.push('Check rendered article content. No sampled body paragraphs were found.')
  return advice
}

export function bottlenecks(audit: Audit) {
  return audit.pages.flatMap(page => {
    if (!page.html) return []
    const signals = page.html.signals
    const tests: string[] = []
    if (page.ttfbMs !== null && page.ttfbMs > 800) tests.push('Repeat cold and warm requests, separating DNS/TLS from application and cache time.')
    if (signals?.blockingScripts) tests.push(`Trace ${signals.blockingScripts} synchronous head script(s). Test deferral in dependency order on staging.`)
    if (signals?.unsizedImages) tests.push(`Inspect ${signals.unsizedImages} image(s) during load. Verify reserved space before changing dimensions.`)
    return tests.length ? [{ page, tests }] : []
  }).sort((a, b) => b.tests.length - a.tests.length || (b.page.ttfbMs ?? 0) - (a.page.ttfbMs ?? 0))
}
