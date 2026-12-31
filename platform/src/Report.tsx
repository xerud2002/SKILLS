import { useMemo, useState } from 'react'
import {
  ArrowRight, CheckCircle2, ChevronRight, CircleAlert, Clock3,
  Globe, Info, Layers3, ListFilter, Plus, RefreshCw, Search, Sparkles,
} from 'lucide-react'
import { allFindings, auditMode, categories, compareAudits, exampleUrl, goodP75, isExample, peerUrl, pendingRun, severities } from './contracts.ts'
import type { Audit, CrawlCounts, IndexResult, Lab, PageObservation, Providers, Run, Suggestion, Vitals, Workspace } from './contracts.ts'
import { actionPlan, benchmark, renderRows, siteStructure } from './insights.ts'
import { guidance } from './guidance.ts'
import { base, categoryIcons, dateLabel, Dialog, DownloadFile, errorMessage, go, Loading, Message, Paged, post, shortUrl, usePeer, useRemote } from './ui.tsx'

const tabs = ['Overview', 'Pages', 'Indexability', 'Performance', 'Action plan', 'Compare'] as const
const number = (n: number | null, suffix = '') => n === null ? 'Unavailable' : `${+n.toFixed(3)}${suffix}`

function Lighthouse({ lab, offline = false }: { lab: Lab | null; offline?: boolean }) {
  return <section className="card padded"><h2>{offline ? 'Offline Lighthouse' : 'Lighthouse'}</h2>
    <p className="muted">{lab ? `Lab test / ${lab.device} / ${dateLabel(lab.measured)}` : 'No lab report available.'}</p>
    {lab ? <dl className="readings">
      <dt>Performance</dt><dd>{number(lab.performance, ' / 100')}</dd>
      <dt>Accessibility</dt><dd>{number(lab.accessibility, ' / 100')}</dd>
      <dt>LCP</dt><dd>{number(lab.lcpMs, ' ms')}</dd>
      <dt>CLS</dt><dd>{number(lab.cls)}</dd>
      <dt>Total blocking time</dt><dd>{number(lab.tbtMs, ' ms')}</dd>
    </dl> : <p>Import a Lighthouse report, run an offline browser check or opt into PageSpeed on a configured audit.</p>}
    {!!lab?.opportunities?.length && <>
      <h3>Estimated opportunities</h3>
      {lab.opportunities.map(item => <p key={item.title}>{item.title}: {number(item.ms, ' ms')}</p>)}
      <small>Lab estimates overlap. Do not sum them or treat them as measured gains.</small>
    </>}
    {offline && <p className="hint">Captured resources only. This is not live network performance or field data. Blocking time is not INP.</p>}
  </section>
}

export function VitalsSummary({ data, replay }: { data: Vitals; replay?: Lab | null | undefined }) {
  const { field, lab } = data
  return <>
    {data.notes.map(note => <Message key={note} text={note}/>)}
    <div className="split">
      <section className="card padded"><h2>Core Web Vitals</h2>
        <p className="muted">{field ? `CrUX field data, p75 / ${field.device} / ${field.period}` : 'No CrUX URL report available.'}</p>
        {field ? <><dl className="readings">
          <dt>Largest Contentful Paint</dt><dd>{number(field.lcpMs, ' ms')}</dd>
          <dt>Interaction to Next Paint</dt><dd>{number(field.inpMs, ' ms')}</dd>
          <dt>Cumulative Layout Shift</dt><dd>{number(field.cls)}</dd>
        </dl><p className="muted">Good p75 thresholds: LCP up to {goodP75.lcpMs} ms, INP up to {goodP75.inpMs} ms and CLS up to {goodP75.cls}.</p></> :
          <p>Field measurements require enough real-user observations. No data is not a pass.</p>}
      </section>
      {replay ? <Lighthouse lab={replay} offline/> : <Lighthouse lab={lab}/>}
    </div>
    {replay && lab && <Lighthouse lab={lab}/>}
  </>
}

function Replay({ audit }: { audit: Audit }) {
  const result = audit.browser
  if (!result) return null
  const rows = renderRows(audit)
  const changes = rows.filter(row => row.source !== row.rendered).length
  return <section className="card padded">
    <div className="section-head"><h2>Source vs. rendered HTML</h2><span className="counter">{changes} differences</span></div>
    <p>{result.assets} assets captured &middot; {result.omitted} declared assets omitted &middot; {result.blocked} requests blocked &middot; {result.scriptErrors} script errors</p>
    <p className="muted">Starting page only. Scripts ran offline without third-party resources or live APIs.
      These excerpts are separate from source findings and may differ from a live visit.</p>
    <table className="comparison-table"><thead><tr><th>Check</th><th>Source</th><th>After scripts</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.source}</td>
        <td>{row.source !== row.rendered ? <strong>{row.rendered}</strong> : row.rendered}</td></tr>)}</tbody></table>
    <h3>Rendered findings ({result.findings.length})</h3>
    <p className="muted">Line numbers refer to the serialized DOM. An empty list is not proof of conformance.</p>
    {result.findings.map(f => <details key={f.code} className="replay-finding">
      <summary>{f.title}</summary><p>{f.evidence}</p><p><b>Action:</b> {f.fix}</p><p><b>Verify:</b> {f.verify}</p>
    </details>)}
  </section>
}

function Plan({ audit, team, providers, path }: { audit: Audit; team: Workspace; providers: Providers; path: string }) {
  const [ideas, setIdeas] = useState<Suggestion[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const items = actionPlan(audit)
  async function generate() {
    setError('')
    setBusy(true)
    setIdeas([])
    try { setIdeas(await post<Suggestion[]>(`${path}/suggestions`)) }
    catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <div className="stack">
    <section className="card padded">
      <h2>Action plan <span className="counter">{items.length} actions</span></h2>
      <p>{items.length ? 'Start with the highest priority, then the most affected URLs. Confirm the intended behavior before editing.' :
        'No source findings to group. Unavailable checks are not passes.'}</p>
      <p className="muted">Rule-based plan. Owners and effort are estimates. Counts overlap; samples show up to three URLs per rule.</p>
      {team.role === 'owner' && items.length > 0 && (providers.localAI ? <>
        <p>Optional local AI sends only rule IDs, priorities and affected counts to the configured local model.
          Drafts are not saved or included in the PDF.</p>
        <button className="button" disabled={busy} onClick={generate}><Sparkles/>{busy ? 'Drafting…' : 'Draft with local AI'}</button>
        {ideas.length > 0 && <p role="status">{ideas.length} AI drafts added below. Review each against the evidence before use.</p>}
        <Message text={error}/>
      </> : <p className="hint">Local AI is not configured. The action plan works without a model.</p>)}
    </section>
    {items.map((item, i) => {
      const idea = ideas.find(s => s.code === item.code)
      const guide = guidance(item)
      return <section className="card padded plan-step" key={item.code}>
        <div className="section-head"><h2>{i + 1}. {item.title}</h2>
          <span className={`badge ${item.severity}`}><i/>{item.severity}</span></div>
        <p className="muted">{item.count} affected URL{item.count === 1 ? '' : 's'} &middot; {item.owner} &middot; Effort: {item.effort}</p>
        <p><b>Why:</b> {guide.why}</p><p><b>Next step:</b> {item.fix}</p><p><b>Verify:</b> {item.verify}</p>
        <details><summary>Evidence &amp; examples</summary>
          <p>{item.evidence}</p>{item.samples.map(url => <p key={url} className="muted">{url}</p>)}
          <p><b>Implementation:</b> {guide.change}</p><p><b>Rollback:</b> {guide.rollback}</p>
        </details>
        {idea && <div className="hint"><strong>AI draft for review &middot; {idea.code}</strong>
          <p>{idea.action}</p><p><b>Retest:</b> {idea.verify}</p></div>}
      </section>
    })}
  </div>
}

export function IndexSummary({ data }: { data: IndexResult }) {
  const mapping = data.coverage.expected_target
  return <section className="card padded">
    <h2>Index &amp; migration checks</h2>
    <p>{data.records} records &middot; {data.inspection_known} known inspection results &middot; {data.target_blockers.distinct_targets} distinct blocking targets</p>
    <p>{mapping.matched + mapping.mismatched + mapping.unobserved ?
      `Approved targets: ${mapping.matched} matched, ${mapping.mismatched} did not match, ${mapping.unobserved} unobserved.` :
      'No approved move map. Correct destinations are unverified.'}</p>
    <p className="muted">Findings overlap. Numbers refer to inventory rows, excluding the header. Up to three examples per group.</p>
    {data.findings.length > 0 && <div className="table-wrap" tabIndex={0} role="region" aria-label="Index check details">
      <table><thead><tr><th>Template</th><th>Check</th><th>Level</th><th>Count</th><th>Records</th></tr></thead>
      <tbody>{data.findings.map(group => <tr key={group.template + group.code + group.level}>
        <td>{group.template}</td><td>{group.code.replaceAll('_', ' ')}</td><td>{group.level}</td><td>{group.count}</td>
        <td>{group.examples.map(e => e.record).join(', ')}</td></tr>)}</tbody></table></div>}
  </section>
}

function Overview({ audit }: { audit: Audit }) {
  const [priority, setPriority] = useState('')
  const [category, setCategory] = useState('')
  const [search, setSearch] = useState('')
  const [expanded, setExpanded] = useState('')
  const findings = useMemo(() => allFindings(audit), [audit])
  const counts = severities.map(key => ({ key, count: findings.filter(f => f.severity === key).length }))
  const measured = audit.pages.some(p => p.html && (p.ttfbMs !== null || p.html.signals)) || audit.vitals.field || audit.vitals.lab || audit.browser?.lab
  const html = audit.pages.some(p => p.html)
  const coverage = {
    'Technical SEO': audit.pages.length > 0, 'On-page SEO': html, 'Structured data': html,
    Accessibility: audit.pages.some(p => p.html?.accessibilityChecked), Performance: Boolean(measured),
    Experience: audit.pages.some(p => p.html?.signals),
  }
  const groups = categories.map(name => {
    const count = findings.filter(f => f.category === name).length
    return { name, count, available: coverage[name] || count > 0 }
  })
  const max = Math.max(1, ...groups.map(g => g.count))
  const visible = findings.filter(f => (!priority || f.severity === priority) && (!category || f.category === category)
    && `${f.title} ${f.url} ${f.category} ${f.evidence}`.toLowerCase().includes(search.trim().toLowerCase()))
  let offset = 0
  return <>
    <div className="split overview">
      <section className="card panel">
        <h2>Findings by priority</h2>
        <div className="priority-content">
          <div className="donut">
            <svg viewBox="0 0 120 120" aria-hidden="true">
              {!findings.length && <circle cx="60" cy="60" r="50" className="empty-ring"/>}
              {counts.map(({ key, count }) => {
                if (!count) return null
                const length = 100 * count / findings.length
                const arc = <circle key={key} className={key} cx="60" cy="60" r="50" pathLength="100"
                  strokeDasharray={`${length - Math.min(1.2, length / 3)} 100`} strokeDashoffset={-offset}/>
                offset += length
                return arc
              })}
            </svg>
            <div><strong>{findings.length}</strong><span>Findings</span></div>
          </div>
          <div className="legend">{counts.map(({ key, count }) =>
            <button type="button" className={key} key={key} aria-pressed={key === priority}
              onClick={() => setPriority(priority === key ? '' : key)}>
              <i/>{key === 'Review' ? 'Review' : `${key} priority`}<strong>{count}</strong>
            </button>)}</div>
        </div>
      </section>
      <section className="card panel">
        <h2>Findings by category</h2>
        <div className="categories">
          {groups.map(({ name, count, available }) => {
            const Icon = categoryIcons[name]
            return <button key={name} type="button" aria-pressed={category === name}
              disabled={!available} title={available ? `Filter by ${name}` : 'Not measured'}
              onClick={() => setCategory(name === category ? '' : name)}>
              <Icon size={16}/><span>{name}</span><progress max={max} value={count} aria-hidden="true"/>
              <strong>{available ? count : <span aria-label="Not measured">&mdash;</span>}</strong>
            </button>
          })}
        </div>
      </section>
    </div>
    <section className="card issues">
      <div className="toolbar">
        <h2>Findings <span className="counter">{visible.length}</span></h2>
        <div className="filters">
          <label className="control"><Search/><input type="search" value={search} aria-label="Search findings"
            placeholder="Search findings" onChange={e => setSearch(e.target.value)}/></label>
          <label className="control"><ListFilter/><select aria-label="Filter by priority" value={priority}
            onChange={e => setPriority(e.target.value)}><option value="">All priorities</option>
            {severities.map(p => <option key={p}>{p}</option>)}</select></label>
        </div>
      </div>
      {category && <button className="filter-chip" onClick={() => setCategory('')}>{category} &times;</button>}
      <div className="issue-grid column-labels"><span>Priority</span><span>Finding</span><span>Category</span><span>Page</span><span/></div>
      <Paged rows={visible} key={`${priority}-${search}-${category}`}>{f => {
        const key = `${f.url}:${f.code}`
        return <div key={key} className="issue">
          <button type="button" aria-expanded={expanded === key} className="issue-grid issue-header"
            onClick={() => setExpanded(expanded === key ? '' : key)}>
            <span className={`badge ${f.severity}`}><i/>{f.severity}</span>
            <strong>{f.title}</strong><span className="issue-type">{f.category}</span>
            <span className="issue-path" title={f.url}>{new URL(f.url).pathname}</span>
            <ChevronRight className="chevron" size={17}/>
          </button>
          {expanded === key && <div className="issue-details">
            <div className="muted">{f.url}</div><p><b>Evidence</b> {f.evidence}</p>
            <p><b>How to fix</b> {f.fix}</p><p><b>Verify</b> {f.verify}</p>
          </div>}
        </div>
      }}</Paged>
      {!visible.length && <div className="empty">{findings.length ? 'No matching findings. Clear the search or filters.' :
        'No findings from the checks performed. Unavailable checks are not passes.'}</div>}
    </section>
    <p className="footnote"><Info/>Source findings only. Results are a bounded sample, not proof of indexing or accessibility conformance.
      A dash means no measurement.</p>
  </>
}

function PageDetails({ page, index, via }: { page: PageObservation; index: number; via: string }) {
  const html = page.html
  return <details className="page-details">
    <summary><span className="counter">{index + 1}</span><strong>{new URL(page.url).pathname}</strong>
      <span>HTTP {page.status ?? 'unavailable'}</span><span>{page.findings.length} findings</span><ChevronRight className="chevron" size={16}/></summary>
    <dl className="readings">
      <dt>URL</dt><dd>{page.url}</dd><dt>Sample path</dt><dd>{via}</dd>
      <dt>Robots / noindex</dt><dd>{page.robots} / {page.noindex}</dd>
      <dt>In sitemap / sample inlinks</dt><dd>{page.sitemap} / {page.inlinks}</dd>
      <dt>Canonical</dt><dd>{page.canonical ?? 'Not observed'}</dd><dt>Redirect</dt><dd>{page.redirect ?? 'Not observed'}</dd>
      {html && <>
        <dt>Title</dt><dd>{html.title || 'Missing'}</dd><dt>Description</dt><dd>{html.description || 'Missing'}</dd>
        <dt>H1</dt><dd>{html.h1.join(' / ') || 'Missing'}</dd><dt>Outline</dt><dd>{html.headings.map(n => `H${n}`).join(' > ') || 'Missing'}</dd>
        <dt>Internal / external links</dt><dd>{html.internal} / {html.external}</dd>
        <dt>Images / missing alt</dt><dd>{html.images} / {html.missingAlt}</dd>
        <dt>JSON-LD</dt><dd>{html.blocks} blocks {html.schemas.join(', ')}</dd>
        <dt>Accessibility rules</dt><dd>{html.accessibilityChecked ? 'Source checked' : 'Incomplete'}</dd>
        {html.signals && <>
          <dt>Device width / zoom limits</dt><dd>{html.signals.deviceWidth ? 'Declared' : 'Not found'} / {html.signals.restrictsZoom ? 'Found' : 'Not found'}</dd>
          <dt>Unsized images / sync head scripts</dt><dd>{html.signals.unsizedImages} / {html.signals.blockingScripts}</dd>
          <dt>Open Graph fields</dt><dd>{html.signals.sharing.join(', ') || 'None of the four checked'}</dd>
          <dt>Call / mail links / forms</dt><dd>{html.signals.callLinks} / {html.signals.mailLinks} / {html.signals.forms}</dd>
        </>}
      </>}
    </dl>
  </details>
}

function Inventory({ audit, path }: { audit: Audit; path: string }) {
  const [filter, setFilter] = useState('')
  const [query, setQuery] = useState('')
  const graph = useMemo(() => siteStructure(audit), [audit])
  const bands = ['Start', '1 hop', '2 hops', '3 hops', '4+ hops', 'No path']
  const band = (hops: number | null) => bands[hops === null ? 5 : Math.min(4, hops)]
  const rows = graph.filter(({ page, hops }) => (!filter || band(hops) === filter) &&
    `${page.url} ${page.status ?? page.robots} ${page.html?.title ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()))
  return <section className="card">
    <div className="toolbar"><h2>URL inventory</h2>
      <DownloadFile src={`${path}/inventory.csv`} name="inventory.csv">Download CSV</DownloadFile></div>
    <div className="padded">
      <h3>Website structure</h3>
      <p>Shortest observed path from the start using sampled links and redirects. Select a depth to filter.
        No path means no connection in this sample, not necessarily an orphan.</p>
      <div className="depth-chart">{bands.map(label => {
        const count = graph.filter(row => band(row.hops) === label).length
        return <button type="button" key={label} aria-pressed={filter === label} disabled={!count}
          onClick={() => setFilter(filter === label ? '' : label)}>
          {label}<strong>{count}</strong><progress aria-hidden="true" max={graph.length || 1} value={count}/>
        </button>
      })}</div>
      <label className="field narrow">Filter URL, title or HTTP status<input type="search" value={query} onChange={e => setQuery(e.target.value)}/></label>
      <p className="muted">{rows.length} of {graph.length} records. Links exclude queries. Inlinks count distinct sampled referring pages.</p>
    </div>
    <Paged rows={rows} key={`${filter}:${query}`}>{({ page, index, hops, parent, onward }) => {
      const via = hops === null ? 'No observed path' : parent === undefined ? 'Start' : `${hops} hop(s) via record ${parent + 1}`
      return <PageDetails key={page.url} page={page} index={index} via={`${via}. ${onward} sampled next destinations.`}/>
    }}</Paged>
    <p className="padded muted">Metadata and outlines are excerpts. JSON-LD validation covers selected profiles only.</p>
  </section>
}

function Counters({ counts }: { counts: CrawlCounts }) {
  return <dl className="crawl-stats">
    {(['discovered', 'queued', 'checked', 'skipped', 'blocked', 'failed'] as const).map(name =>
      <div key={name}><dt>{name}</dt><dd>{counts[name]}</dd></div>)}
  </dl>
}

function Progress({ path, team, run, offline, refresh }: {
  path: string; team: Workspace; run: Run; offline: boolean; refresh: () => void
}) {
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [allowed, setAllowed] = useState(false)
  const crawl = run.crawl
  if (!crawl) return <Loading text={run.progress}/>
  const { counts, limitPages, ownerOnly, finishing } = crawl
  const editor = team.role === 'owner' || (team.role === 'editor' && !ownerOnly)
  const processed = counts.discovered - counts.queued
  const paused = run.state === 'paused'
  async function control(command: 'resume' | 'cancel' | 'pause') {
    setError('')
    setSending(true)
    try {
      await post(`${path}/control`, { command, authorized: allowed })
      setAllowed(false)
      refresh()
    } catch (error) { setError(errorMessage(error)) }
    finally { setSending(false); setConfirm(false) }
  }
  return <section className="card padded crawl-progress">
    <div className="section-head"><h2>{auditMode(limitPages)} audit</h2><b>{processed} / {limitPages} URL budget</b></div>
    <progress value={processed} max={limitPages} aria-label="URL budget used"/>
    <p role="status">{run.progress}</p>
    <Counters counts={counts}/>
    <p className="muted">Skipped includes non-HTML. Failed includes HTTP errors. The queue can grow as links are found.
      Pausing or cancelling waits for the current operation.</p>
    {paused && <p className="hint">Resume checks robots.txt again and keeps completed records. Google checks are skipped on resume.
      Replay is skipped if the first URL was already saved.</p>}
    <Message text={error}/>
    {editor && run.state !== 'cancelling' && <div className="actions">
      {paused && !offline && <label className="check"><input type="checkbox" checked={allowed}
        onChange={e => setAllowed(e.target.checked)}/>I still have permission for this audit and its original scope.</label>}
      {paused ? <button className="button primary" disabled={sending || (!offline && !allowed)} onClick={() => control('resume')}>Resume audit</button> :
        !finishing && run.state !== 'pausing' && <button className="button" disabled={sending} onClick={() => control('pause')}>Pause audit</button>}
      <button className="link" disabled={sending} onClick={() => setConfirm(true)}>Cancel audit</button>
    </div>}
    {confirm && <Dialog title="Cancel this audit" close={() => setConfirm(false)}>
      <p>This discards this run's checkpoints. Earlier reports are unaffected. Pause instead to keep your progress.</p>
      <button className="button primary" disabled={sending} onClick={() => control('cancel')}>Confirm cancellation</button>
    </Dialog>}
  </section>
}

function Comparison({ audit, team, run }: { audit: Audit; team: Workspace; run: Run }) {
  const older = team.runs.filter(r => r.id < run.id && r.siteId === run.siteId && r.findings !== null)
  const [id, setId] = useState(older[0]?.id)
  const { data, error } = useRemote<Audit>(id ? `${base(team.id)}/audits/${id}` : null)
  const diff = data && compareAudits(data, audit)
  return <section className="card padded">
    <h2>Compare audits</h2>
    {!id ? <p>No earlier report for this address. Run another audit of the same starting URL to compare results.</p> : <>
      <label className="field">Previous report<select value={id} onChange={e => setId(Number(e.target.value))}>
        {older.map(r => <option value={r.id} key={r.id}>{dateLabel(r.created)} / #{r.id}</option>)}
      </select></label>
      <Message text={error}/>
      {diff && data && <>
        <p>Findings in each sample: <b>{allFindings(data).length} before</b> / <b>{allFindings(audit).length} now</b>.</p>
        {diff.responses.length > 0 && <><h3>HTTP status changes</h3>
          <Paged rows={diff.responses}>{text => <p key={text}>{text}</p>}</Paged></>}
        <p className="muted">Comparing {diff.comparable} shared HTML pages with completed source checks.
          Performance, redirects, sampled index groups and unavailable checks are excluded. A change is not proof of a fix.</p>
        {diff.comparable > 0 && <div className="split">
          {(['added', 'removed'] as const).map(key => <div key={key}><h3>{key === 'added' ? 'Newly observed' : 'Not seen this time'} ({diff[key].length})</h3>
            <Paged rows={diff[key]}>{text => <p key={text}>{text}</p>}</Paged></div>)}
        </div>}
      </>}
    </>}
  </section>
}

function Competitors({ audit, team, path, start }: {
  audit: Audit; team: Workspace; path: string; start: (url?: string) => void
}) {
  const { id, peer, picker, available } = usePeer(team, audit)
  const comparison = peer && benchmark(audit, peer)
  return <section className="card padded">
    <h2>Competitor comparison</h2>
    <p>Compare saved reports from different hosts. No website requests are made here.</p>
    {available ? picker : <>
      <p className="muted">Run an authorized audit of another website in this workspace first.</p>
      {team.role !== 'viewer' && <button className="link" onClick={() => start(isExample(audit.url) ? (audit.url === exampleUrl ? peerUrl : exampleUrl) : '')}>
        {isExample(audit.url) ? 'Try the other offline example' : 'Add another website'} <ArrowRight/></button>}
    </>}
    {comparison && peer && <>
      <div className="split benchmark-sites">
        {[audit, peer].map((report, i) => <div key={report.url} className="hint">
          {i ? 'Other website' : 'This website'}{isExample(report.url) && ' / Synthetic'}
          <h3>{shortUrl(report.url)}</h3>{dateLabel(report.captured)} &middot; {report.pages.length} URL records
        </div>)}
      </div>
      <table className="comparison-table"><thead><tr><th>Measure</th><th>This website</th><th>Other website</th></tr></thead>
        <tbody>{comparison.rows.map(r => <tr key={r.label}><th scope="row">{r.label}</th><td>{r.current}</td><td>{r.peer}</td></tr>)}</tbody>
      </table>
      <p className="muted">Rates divide affected pages by eligible observations in each sample. Dates and page mix may differ.
        Lab scores are excluded. {comparison.field ? `CrUX: ${comparison.field}.` : 'No matching CrUX device and period.'}</p>
      <DownloadFile src={`${path}/report.pdf?peer=${id}`} name="website-comparison.pdf">Export comparison PDF</DownloadFile>
    </>}
  </section>
}

type ReportProps = { team: Workspace; run: Run; sample: Audit | null; providers: Providers; start: (url?: string) => void; refresh: () => void }

export function Report({ team, run, sample, providers, start, refresh }: ReportProps) {
  const [tab, setTab] = useState<typeof tabs[number]>('Overview')
  const site = team.sites.find(s => s.id === run.siteId)
  const path = sample ? '/api/example' : `${base(team.id)}/audits/${run.id}`
  const { data, error } = useRemote<Audit>(sample || run.findings === null ? null : path)
  const audit = sample ?? data
  if (!site) return <Message text="Website not found."/>
  const performance = tab === 'Performance'
  const busy = team.runs.some(r => r.siteId === site.id && pendingRun(r))
  return <>
    <div className="heading">
      <div className="site-heading">
        <span className="site-tile"><Globe/></span>
        <div>
          <div className="site-title"><h1>{shortUrl(site.url)}</h1>
            {isExample(site.url) && <span className="demo-tag">Example</span>}</div>
          <div className="meta">
            {run.state === 'complete' ? <span className="good"><CheckCircle2/>Completed</span> :
              <span><CircleAlert/>{run.state}</span>}
            {run.pages !== null && <span><Layers3/>{run.pages} URLs</span>}
            <span><Clock3/>{dateLabel(run.created)}</span>
          </div>
        </div>
      </div>
      <div className="actions">
        {audit && !site.archived && <a className="button" href={`#${team.id}/review/${site.id}`}>Site review <ArrowRight/></a>}
        {audit && <DownloadFile src={`${path}/report.pdf`} name="website-audit.pdf">Export PDF</DownloadFile>}
        {(sample || team.role !== 'viewer') && <button className="button primary" disabled={busy} onClick={() => start(sample ? '' : site.url)}>
          {sample ? <><Plus/>New audit</> : <><RefreshCw/>Run again</>}</button>}
      </div>
    </div>
    {run.state === 'failed' || error ? <Message text={error || run.progress}/> :
      run.state === 'cancelled' ? <p className="hint">{run.progress}</p> :
      !audit ? <Progress path={path} run={run} team={team} offline={isExample(site.url)} refresh={refresh}/> : <>
        <nav className="tabs" aria-label="Report sections">
          {tabs.map(name => <button className={name === tab ? 'active' : ''} aria-current={name === tab ? 'page' : undefined}
            key={name} onClick={() => setTab(name)}>{name}{name === 'Pages' && <span className="counter">{audit.pages.length}</span>}</button>)}
        </nav>
        {audit.notes.slice(0, 5).map((note, i) => <Message key={i} text={note}/>)}
        {audit.notes.length > 5 && <details><summary>{audit.notes.length - 5} more collection notes</summary>
          <Paged rows={audit.notes.slice(5)}>{(note, i) => <p key={i}>{note}</p>}</Paged></details>}
        {audit.coverage && (tab === 'Overview' || tab === 'Pages') && <details className="coverage hint">
          <summary>{auditMode(audit.limitPages)} &middot; {audit.pages.length} of {audit.coverage.discovered} discovered URLs recorded. {audit.coverage.reason}</summary>
          <Counters counts={audit.coverage}/>
          <p>Queued = left unchecked. Skipped includes non-HTML. Failed includes HTTP errors. Discovery is bounded; this is not a complete site census.</p>
          {audit.coverage.resumed && <p>Resumed audit: any saved observations were kept. Robots policy was checked on resume.</p>}
        </details>}
        {!performance && audit.vitals.notes.map(note => <Message key={note} text={note}/>)}
        {tab === 'Overview' && audit.browser && <p className="hint replay-link">Offline browser check available.
          <button className="link" onClick={() => setTab('Performance')}>View Lighthouse and rendered HTML <ArrowRight/></button></p>}
        {tab === 'Overview' && <Overview audit={audit}/>}
        {tab === 'Action plan' && <Plan audit={audit} team={team} providers={providers} path={path}/>}
        {tab === 'Pages' && <Inventory path={path} audit={audit}/>}
        {tab === 'Indexability' && <div className="stack">
          <section className="card padded"><h2>Crawl coverage</h2>
            <p>Robots: {audit.robots}. Sitemap: {audit.sitemap}.</p>
            <p>Up to {audit.limitPages} same-origin URLs. Public HTML does not establish owner intent or Google indexing.
              The action list shows up to three examples per reconciliation group. See full counts below.</p>
            <button className="link" onClick={() => go(team.id, `inventory/${site.id}`)}>Check an approved move map <ArrowRight/></button>
            {!isExample(site.url) && !site.archived && <a className="link" href={`#${team.id}/inspection/${site.id}`}>URL Inspection <ArrowRight/></a>}
            {!isExample(site.url) && !site.archived && <a className="link" href={`#${team.id}/indexing/${site.id}`}>Index history <ArrowRight/></a>}
          </section>
          {audit.index ? <IndexSummary data={audit.index}/> : <Message text="Index reconciliation unavailable."/>}
        </div>}
        {performance && <div className="stack">
          <VitalsSummary data={audit.vitals} replay={audit.browser?.lab}/>
          <Replay audit={audit}/>
          <section className="card padded"><h2>Local response measurements</h2>
            <p>Request to response headers includes DNS and connection setup. This is not a Web Vital.</p>
            <table className="comparison-table"><thead><tr><th>Path</th><th>Time to headers</th><th>Decoded HTML (bytes)</th></tr></thead>
              <tbody><Paged rows={audit.pages} columns={3}>{p => <tr key={p.url}><td>{new URL(p.url).pathname}</td>
                <td>{number(p.ttfbMs, ' ms')}</td><td>{number(p.bytes)}</td></tr>}</Paged></tbody></table>
            <button className="link" onClick={() => go(team.id, `vitals/${site.id}`)}>Open performance imports <ArrowRight/></button>
          </section>
        </div>}
        {tab === 'Compare' && <div className="stack">
          <Comparison team={team} run={run} audit={audit}/>
          <Competitors audit={audit} team={team} path={path} start={start}/>
        </div>}
      </>}
  </>
}
