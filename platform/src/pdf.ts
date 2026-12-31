import { chromium } from 'playwright-core'
import { allFindings, isExample } from './contracts.ts'
import type { Audit, Lab, Run } from './contracts.ts'
import { UserError } from './errors.ts'
import { actionPlan, benchmark, expertChecks, journeySignals, renderRows } from './insights.ts'
import { escapeHtml as escape, guidance } from './guidance.ts'
import { changeSummary } from './monitoring.ts'

const value = (n: number | null | undefined, unit = '') => n == null ? 'Unavailable' : `${+n.toFixed(3)}${unit}`

function labLine(label: string, lab: Lab | null) {
  return `<p><b>${label}:</b> ${lab ? `${escape(lab.device)} | ${escape(lab.measured)} | performance ${value(lab.performance, '/100')},
    accessibility ${value(lab.accessibility, '/100')}, LCP ${value(lab.lcpMs, ' ms')}, CLS ${value(lab.cls)}, TBT ${value(lab.tbtMs, ' ms')}` : 'Unavailable'}</p>`
}

function comparison(audit: Audit, peer: Audit) {
  const { rows, field } = benchmark(audit, peer)
  return `<h2>Competitor comparison</h2>
    <p><b>Other website:</b> ${escape(peer.url)} ${isExample(peer.url) ? '(synthetic)' : ''} | ${escape(peer.captured)} | ${peer.pages.length} URL records</p>
    <p>Each rate uses eligible observations in its own sample. Different dates, templates or coverage can change rates.
      Lab tests are excluded. ${field ? `Matched field data: ${escape(field)}.` : 'No matching CrUX device and period.'}</p>
    <table><thead><tr><th>Measure</th><th>This website</th><th>Other website</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${escape(r.label)}</td><td>${escape(r.current)}</td><td>${escape(r.peer)}</td></tr>`).join('')}
    </tbody></table>`
}

function monitoring(history: Run[]) {
  const latest = history.at(-1)
  if (!latest) return ''
  return `<h2>Monitoring history</h2>
    <p>Last ${history.length} available reports through #${latest.id} on this starting URL. Missing or failed audits are not zeroes.</p>
    <table><thead><tr><th>Audit / reserved (UTC)</th><th>Source</th><th>URLs</th><th>Findings</th><th>High</th></tr></thead>
    <tbody>${history.map(r => `<tr><td>#${r.id} / ${escape(r.created.slice(0, 16).replace('T', ' '))}</td>
      <td>${escape(r.source)}${r.state === 'partial' ? ' (partial)' : ''}</td><td>${value(r.pages)}</td>
      <td>${value(r.findings)}</td><td>${value(r.high)}</td></tr>`).join('')}</tbody></table>
    <p>${latest.change ? escape(changeSummary(latest.change)) : 'No stored comparison for this report.'}</p>
    <small>Coverage and page mix can vary. Comparable findings exclude performance, sampled index groups and unavailable checks.
      A missing page or finding does not prove a repair.</small>`
}

export function printable(audit: Audit, brand: string, peer?: Audit, history: Run[] = []) {
  const findings = allFindings(audit)
  const plan = actionPlan(audit)
  const signals = journeySignals(audit)
  const html = audit.pages.filter(p => p.html).length
  const high = plan.filter(item => item.severity === 'High')
  const replay = audit.browser
  const { lab, field } = audit.vitals
  const notes = [...audit.notes, ...audit.vitals.notes]
  const coverage = audit.coverage
  const records = audit.pages.slice(0, 50)
  const examples = findings.slice(0, 50)
  const content = audit.pages.flatMap(p => p.html?.content ? [p.html.content] : [])
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <title>${escape(brand || 'Sitefold')} website audit</title><style>
    @page { size:A4; margin:18mm 16mm }
    body{margin:0;color:#192339;font:10pt/1.45 "Segoe UI",Arial,sans-serif;overflow-wrap:anywhere}
    header{padding:20px 24px;background:#172345;border-radius:12px;color:white}
    header strong{color:#a0e6d6;font-size:13pt}h1{font-size:19pt;line-height:1.2;margin:14px 0 8px}
    h2{font-size:14pt;margin:22px 0 8px;break-after:avoid}p{margin:5px 0}small{color:#435675}
    section,tr{break-inside:avoid}section{border-top:1px solid #dae0ed;padding:12px 0}
    b{color:#253a69}span{font-size:9pt;font-weight:bold;color:#344eaa;margin-right:10px}
    .High{color:#b92b46}.Medium{color:#8e5400}
    .break{break-before:page;margin-top:0}.summary{padding:14px 16px;background:#f1f3ff;border-radius:10px}
    .numbers{display:flex;gap:20px;margin:20px 0}.numbers div{flex:1;border-left:3px solid #6555d2;padding-left:12px}
    .numbers b{display:block;font-size:19pt;line-height:1.15}
    table{width:100%;border-collapse:collapse;text-align:left;font-size:9pt;table-layout:fixed}
    th{background:#eaf0f8}th,td{padding:7px;border-bottom:1px solid #dae0ed}td:first-child{width:46%}
    .inventory th:first-child{width:40%}.details th:first-child{width:28%}
    </style></head><body>
    <header><strong>${escape(brand || 'Sitefold')}</strong> &nbsp; / &nbsp; Website audit
      <h1>${escape(audit.url)}</h1>${escape(audit.captured)}${isExample(audit.url) ? ' | Synthetic example' : ''}</header>
    <h2>Executive summary</h2>
    <div class="numbers"><div><b>${audit.pages.length}</b>URL records</div><div><b>${html}</b>HTML pages</div>
      <div><b>${findings.length}</b>Listed findings</div><div><b>${high.length}</b>High priority actions</div></div>
    <div class="summary">${plan.length ? `<b>${high.length ? 'Address these high priority items first' : 'Start with these checks'}</b>
      ${(high.length ? high : plan).slice(0, 3).map(item => `<p>${escape(item.title)} &middot; ${item.count} URL(s)<br>${escape(item.fix)}</p>`).join('')}` :
      'No findings from the checks performed. Missing evidence is not a pass.'}</div>
    <h2>Coverage &amp; limits</h2>
    <p>Up to ${audit.limitPages} same-origin URLs. ${escape(audit.robots)}. Sitemap: ${escape(audit.sitemap)}.</p>
    ${coverage ? `<p>${escape(coverage.reason)} ${coverage.discovered} discovered; ${coverage.queued} left unchecked;
      ${coverage.checked} checked; ${coverage.skipped} skipped; ${coverage.blocked} blocked; ${coverage.failed} failed including HTTP errors.
      ${coverage.resumed ? 'Resumed snapshot: earlier observations retained.' : ''}
      ${coverage.limitedLinks ? 'Link evidence is capped.' : ''}</p>` : ''}
    <p>Counts and priorities use source evidence. Owner intent, intended destinations and actual indexing are unknown.
      ${audit.index ? `${audit.index.records} records reconciled; target findings show up to three examples per group.` : 'Reconciliation unavailable.'}
      Static accessibility checks are not conformance testing. JSON-LD checks cover selected profiles only.</p>
    ${notes.slice(0, 8).map(note => `<p><b>Note:</b> ${escape(note)}</p>`).join('')}
    ${notes.length > 8 ? `<p>Showing 8 of ${notes.length} notes. See the saved report for the rest.</p>` : ''}
    ${monitoring(history)}
    <h2>Site review</h2>
    <table><thead><tr><th>Discipline</th><th>Measure</th><th>Sample</th></tr></thead><tbody>
    ${expertChecks(audit).map(row => `<tr><td>${escape(row.title)}</td><td>${escape(row.measure)}</td><td>${escape(row.result)}</td></tr>`).join('')}
    </tbody></table>
    <p>${signals.checked.length ? `HTML pages checked for journey signals: ${signals.checked.length}.
      With contact links or potential contact forms: ${signals.leads.length}. With Product markup: ${signals.sales.length}.
      With article markup: ${signals.readership.length}. These are source indicators, not leads, sales or readership.` : 'Journey signals unavailable in this audit.'}</p>
    ${content.length ? `<p>${content.filter(c => c.actions).length} of ${content.length} sampled pages with action signals.
      ${content.filter(c => c.formsWithoutSubmit).length} with fields but no detected native submit control in at least one form.
      Verify labels, navigation and completion on a test copy before changing the journey.</p>` : ''}
    ${peer ? comparison(audit, peer) : ''}
    ${plan.length ? `<h2 class="break">Action plan</h2>
    <p>Grouped by rule and ordered by priority, then affected URLs. Counts can overlap.
      Owners and effort are suggestions. Confirm each example against the intended behavior.</p>
    ${plan.map((item, i) => `<section>
      <span class="${escape(item.severity)}">${i + 1} / ${escape(item.severity)}</span><b>${escape(item.title)}</b>
      <p>${item.count} affected URL(s) &middot; ${escape(item.owner)} &middot; Effort: ${escape(item.effort)}</p>
      <p><b>Why:</b> ${escape(guidance(item).why)}</p><p><b>Action:</b> ${escape(item.fix)}</p>
      <p><b>Verify:</b> ${escape(item.verify)}</p><p><b>Rollback:</b> ${escape(guidance(item).rollback)}</p>
      <small>Sample: ${item.samples.map(escape).join(' | ')}</small></section>`).join('')}` : ''}
    <h2>Starting page performance</h2>
    ${labLine('PageSpeed Lighthouse lab', lab)}
    <p><b>CrUX field p75:</b> ${field ? `${escape(field.device)} | ${escape(field.period)} | LCP ${value(field.lcpMs, ' ms')},
      INP ${value(field.inpMs, ' ms')}, CLS ${value(field.cls)}` : 'Unavailable'}</p>
    ${replay ? `<h2>Offline browser replay</h2>${labLine('Local Lighthouse lab', replay.lab)}
      <p>${replay.assets} assets captured, ${replay.omitted} declared assets omitted, ${replay.blocked} requests blocked,
      ${replay.scriptErrors} script errors. This is not a live load or real-user measurement. TBT does not measure INP.</p>
      ${replay.layouts?.length ? `<p><b>Responsive checks:</b> ${replay.layouts.map(l =>
        `${l.width}px: ${l.overflow}px overflow, ${l.smallTargets}/${l.targets} small controls${l.truncated ? ' (sampled)' : ''}`).join('; ')}.
        Check spacing and reflow manually. Sizes alone do not establish conformance.</p>` : ''}
      <table class="details"><thead><tr><th>Check</th><th>Source</th><th>After scripts</th></tr></thead><tbody>
      ${renderRows(audit).map(row => `<tr><td>${escape(row.label)}</td><td>${escape(row.source)}</td><td>${escape(row.rendered)}</td></tr>`).join('')}
      </tbody></table>${replay.findings.map(f => `<p><b>Replay: ${escape(f.title)}.</b> ${escape(f.evidence)}</p>`).join('')}` : ''}
    <h2 class="break">Technical appendix</h2>
    <p>Time to headers includes connection setup. Not read means no HTTP observation, not an HTTP error.</p>
    ${records.length < audit.pages.length || examples.length < findings.length ? `<p><b>Bounded appendix:</b>
      First ${records.length} of ${audit.pages.length} records in collection order, first ${examples.length} of ${findings.length} listed findings by priority.
      Use Pages for the complete inventory CSV and the saved audit for all evidence.</p>` : ''}
    <table class="inventory"><thead><tr><th>Address</th><th>HTTP</th><th>Noindex</th><th>Time to headers</th><th>Findings</th></tr></thead>
    <tbody>${records.map(page => `<tr><td>${escape(page.url)}</td><td>${page.status ?? 'Not read'}</td>
      <td>${escape(page.noindex)}</td><td>${value(page.ttfbMs, ' ms')}</td><td>${page.findings.length}</td></tr>`).join('')}</tbody></table>
    ${findings.length ? `<h2>Finding evidence</h2>${examples.map(f => `<section>
      <span class="${escape(f.severity)}">${escape(f.severity)}</span><b>${escape(f.title)}</b>
      <p><small>${escape(f.category)} | ${escape(f.url)}</small></p><p>${escape(f.evidence)}</p></section>`).join('')}` : ''}
    </body></html>`
}

let printing = false
export async function pdf(audit: Audit, brand: string, peer?: Audit, history?: Run[]) {
  if (printing) throw new UserError('Another report is printing. Try again shortly.', 429)
  printing = true
  try {
    const browser = await chromium.launch({
      channel: process.env.SITEFOLD_BROWSER === 'msedge' ? 'msedge' : 'chrome',
      chromiumSandbox: true, headless: true,
    })
    try {
      const page = await browser.newPage({ offline: true, javaScriptEnabled: false })
      await page.setContent(printable(audit, brand, peer, history))
      return await page.pdf({
        printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<div></div>',
        footerTemplate: `<div style="width:90%;margin:auto;display:flex;justify-content:space-between;font:9px Arial;color:#445577">
          <span>${escape(brand || 'Sitefold')} | Website audit</span><div>Page <span class="pageNumber"></span> / <span class="totalPages"></span></div></div>`,
      })
    } finally {
      await browser.close()
    }
  } catch (error) {
    console.error('Offline PDF generation failed:', error instanceof Error ? error.name : 'Unknown error')
    throw new UserError('PDF unavailable. Install Chrome or set SITEFOLD_BROWSER=msedge and restart.', 503)
  } finally {
    printing = false
  }
}
