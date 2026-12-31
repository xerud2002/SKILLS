import { compareAudits } from './contracts.ts'
import type { Audit, AuditChange, Run } from './contracts.ts'

export function auditChange(previous: number, before: Audit, after: Audit): AuditChange {
  if (before.url !== after.url) throw new Error('Monitoring requires the same starting URL.')
  const diff = compareAudits(before, after)
  const prior = new Map(before.pages.map(page => [page.url, page]))
  let newErrors = 0, newBlocks = 0, newNoindex = 0
  for (const page of after.pages) {
    const last = prior.get(page.url)
    if (!last) continue
    if (last.status !== null && last.status < 400 && page.status !== null && page.status >= 400) newErrors++
    if (last.robots === 'allow' && page.robots === 'block') newBlocks++
    if (last.html && page.html && last.noindex === 'no' && page.noindex === 'yes') newNoindex++
  }
  return {
    previous, comparable: diff.comparable, added: diff.added.length, notSeen: diff.removed.length,
    responses: diff.responses.length, newErrors, newBlocks, newNoindex,
    priorPages: before.pages.length, priorHtml: before.pages.filter(p => p.html).length, html: after.pages.filter(p => p.html).length,
    priorLimit: before.limitPages, limit: after.limitPages,
  }
}

export function alertMessage(pages: number, high: number, partial: boolean, change: AuditChange | null) {
  const messages: string[] = []
  if (change) {
    if (change.responses) messages.push(`HTTP changes: ${change.responses} (${change.newErrors} newly returning errors).`)
    if (change.newBlocks) messages.push(`New robots exclusions: ${change.newBlocks}.`)
    if (change.newNoindex) messages.push(`New noindex directives: ${change.newNoindex}. Check intent before editing.`)
    if (change.added) messages.push(`New findings: ${change.added} across ${change.comparable} comparable pages.`)
    if (pages < change.priorPages || change.html < change.priorHtml) {
      messages.push(`Coverage changed: ${change.priorPages} to ${pages} URL records, ${change.priorHtml} to ${change.html} HTML pages.`)
      if (change.priorLimit !== change.limit) messages.push(`Budget changed from ${change.priorLimit} to ${change.limit}.`)
    }
    if (!change.comparable && change.priorHtml && change.html) messages.push('No shared HTML with completed source checks.')
  } else if (high) messages.push(`Baseline: ${high} high-priority findings. Review the action plan.`)
  if (partial) messages.push('Partial report. Check unavailable evidence.')
  return messages.length ? `${change ? `Since audit #${change.previous}: ` : ''}${messages.join(' ')}` : ''
}

export function changeSummary(change: AuditChange) {
  return `Against #${change.previous}: ${change.comparable ? `${change.comparable} comparable HTML pages, ${change.added} new findings, ${change.notSeen} not seen again` :
    'no comparable source checks'}. HTTP changes: ${change.responses}. New errors: ${change.newErrors}. New robots exclusions: ${change.newBlocks}. New noindex: ${change.newNoindex}.`
}

export function trendCsv(reports: Run[]) {
  return [
    'audit_id,created_utc,source,state,url_records,listed_findings,high_priority,previous_audit,comparable_html,new_findings,not_seen_again,http_changes,new_http_errors,new_robots_blocks,new_noindex',
    ...reports.filter(r => r.pages !== null).map(run => {
      const c = run.change
      return [run.id, run.created, run.source, run.state, run.pages, run.findings, run.high, c?.previous, c?.comparable,
        c?.comparable ? c.added : null, c?.comparable ? c.notSeen : null, c?.responses, c?.newErrors, c?.newBlocks, c?.newNoindex].join(',')
    }),
  ].join('\r\n')
}
