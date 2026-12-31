import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { stringify } from 'csv-stringify/browser/esm/sync'
import { ArrowRight, Plus, RefreshCw } from 'lucide-react'
import { inspectionLimit, isExample } from './contracts.ts'
import type { Audit, IndexCapture, IndexReading, IndexSample, PageObservation, Providers, Site, Workspace } from './contracts.ts'
import { changes, compareIndex, confirmed, indexPlan, indexTimeline, stateLabels } from './indexHistory.ts'
import type { IndexComparison } from './indexHistory.ts'
import { base, dateLabel, DownloadFile, errorMessage, go, Loading, Message, Paged, post, useRemote } from './ui.tsx'

type SiteProps = { team: Workspace; providers: Providers; site: Site; reportId: number | undefined }
type Context = {
  team: Workspace; path: string; report: IndexCapture; scope: IndexCapture[]; sample: IndexSample
  audit: Audit | null; runId: number | null; choose: ((urls: string[]) => void) | undefined
}
type Review = IndexComparison & {
  source: { page: PageObservation; record: number } | undefined
  plan: ReturnType<typeof indexPlan>
}
const reportLabel = (r: IndexCapture) => `#${r.id} / ${dateLabel(r.created)} / ${r.total} URLs`
const state = (row?: IndexReading) => row ? stateLabels[row.state] : 'Not selected'
const unclear = ({ counts }: IndexCapture) => counts.unknown + counts.failed + counts.skipped

function Selection({ site, path, audit, runId, initial, property, cancel }: {
  site: Site; path: string; audit: Audit | null; runId: number | null; initial: string[]
  property: string; cancel: (() => void) | undefined
}) {
  const eligible = useMemo(() => new Set([site.url, ...(audit?.pages.map(p => p.url) ?? [])]), [site.url, audit])
  const [selected, setSelected] = useState(() => new Set(initial.filter(url => eligible.has(url))))
  const [prefix, setPrefix] = useState(property)
  const [query, setQuery] = useState('')
  const [only, setOnly] = useState(false)
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const matches = [...eligible].filter(url => url.toLowerCase().includes(query.trim().toLowerCase()))
  const removed = initial.filter(url => !eligible.has(url))
  function replace(urls: Set<string>) {
    setSelected(urls)
    setApproved(false)
    setError('')
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = await post<{ url: string }>(`${path}/google`, {
        kind: 'indexing', property: prefix, runId, urls: [...selected], authorized: approved,
      })
      location.assign(result.url)
    } catch (error) { setError(errorMessage(error)); setBusy(false) }
  }
  return <section className="card padded">
    <div className="section-head"><h2>New index report</h2>{cancel && <button className="link" disabled={busy} onClick={cancel}>Cancel</button>}</div>
    <p>{runId ? `${eligible.size} eligible addresses from the starting URL and audit #${runId}.` :
      'Only the starting URL is available. Run an authorized technical audit to add more pages.'} Select public pages only.</p>
    <form className="form" onSubmit={submit}>
      <label className="field">Search Console property<input required disabled={busy} autoComplete="off" maxLength={2048} value={prefix}
        onChange={e => { setPrefix(e.target.value); setApproved(false) }}/></label>
      <p>Use the verified URL prefix with trailing slash or Domain property such as <code>sc-domain:example.org</code>.
        Use the same property for future comparisons.</p>
      {!!removed.length && <details className="hint"><summary>{removed.length} earlier URLs unavailable in the latest audit. Not selected.</summary>
        <Paged rows={removed}>{url => <p key={url}>{url}</p>}</Paged></details>}
      <fieldset className="audit-options" disabled={busy}>
        <legend>Choose URLs</legend>
        <label className="field">Filter eligible URLs<input type="search" value={query}
          onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }}
          onChange={e => { setQuery(e.target.value); setOnly(false) }}/></label>
        <div className="actions">
          {Array.from({ length: Math.ceil(matches.length / inspectionLimit) }, (_, i) => {
            const first = i * inspectionLimit, group = matches.slice(first, first + inspectionLimit)
            return <button key={i} type="button" className="link" onClick={() => {
              replace(new Set(group)); setOnly(true)
            }}>{matches.length <= inspectionLimit ? `Select all ${matches.length} matches` :
                `Select matches ${first + 1} to ${first + group.length}`}</button>
          })}
          <button type="button" className="link" onClick={() => { replace(new Set()); setOnly(false) }}>Clear selection</button>
        </div>
        <small>Group buttons replace the selection. Filtering alone does not change it.</small>
        <label className="check"><input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)}/>
          Show all selected URLs ({selected.size}) instead of search results</label>
        <div className="index-picker">
          <Paged key={`${query}-${only}`} rows={only ? [...selected] : matches}>{url => <label className="check" key={url}>
            <input type="checkbox" checked={selected.has(url)} disabled={!selected.has(url) && selected.size >= inspectionLimit}
              onChange={e => {
                const next = new Set(selected)
                if (e.target.checked) next.add(url)
                else next.delete(url)
                replace(next)
              }}/>{url}
          </label>}</Paged>
          {!(only ? selected.size : matches.length) && <p>No URLs in this view.</p>}
        </div>
      </fieldset>
      <div className="hint">
        <strong role="status">1 property check + up to {selected.size} URL inspections</strong>
        <p>Google limits inspections to 2,000 per site per day and 600 per minute, shared with other tools.
          Check your remaining quota. Large selections can take several minutes. Collection continues if you leave this view.</p>
      </div>
      <label className="check"><input type="checkbox" checked={approved} required disabled={busy} onChange={e => setApproved(e.target.checked)}/>
        I reviewed the full selection and authorize this one-time Google read. These public URLs, property and dated results
        can be stored locally and shared with workspace members. No indexing request or token storage.</label>
      <Message text={error}/>
      <div><button className="button primary" disabled={!selected.size || !approved || busy}>
        <ArrowRight/>{busy ? 'Opening Google...' : 'Continue to Google'}</button></div>
    </form>
  </section>
}

function Progress({ report, path, owner }: { report: IndexCapture; path: string; owner: boolean }) {
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState('')
  const done = report.total - report.counts.pending
  async function stop() {
    setStopping(true)
    setError('')
    try { await post(`${path}/${report.id}/stop`) }
    catch (error) { setError(errorMessage(error)); setStopping(false) }
  }
  return <section className="card padded crawl-progress">
    <h2>Reading Google index report #{report.id}</h2>
    <progress value={done} max={report.total} aria-label="Inspection progress"/>
    <p role="status">{done} of {report.total} processed. {report.property}. Results are saved as they arrive.</p>
    {owner && <button className="button" disabled={stopping} onClick={stop}>{stopping ? 'Stopping...' : 'Stop after current URL'}</button>}
    <Message text={error}/>
  </section>
}

function Trend({ scope, report }: Pick<Context, 'scope' | 'report'>) {
  const recent = scope.filter(r => r.id <= report.id).slice(0, 12).reverse()
  const scale = Math.max(...recent.map(r => r.total))
  const step = 180 / recent.length
  const width = Math.min(24, step * .7)
  const metrics = [
    ['Indexed', 'pages', (r: IndexCapture) => r.counts.indexed],
    ['Excluded or indexing error', 'high', (r: IndexCapture) => r.counts.excluded + r.counts.error],
    ['Unclear, failed or skipped', 'findings', unclear],
  ] as const
  return <>
    <div className="trend-grid">
      {metrics.map(([label, style, count]) => <div className={`trend ${style}`} key={label}>
        <small>{label}</small><strong>{count(report)}</strong>
        <svg aria-hidden="true" viewBox="0 0 180 48" preserveAspectRatio="none">
          {recent.map((r, i) => {
            const height = count(r) * 46 / scale
            return <rect key={r.id} x={step * (i + .5) - width / 2} y={48 - height} width={width} height={height} rx="1"/>
          })}
        </svg>
      </div>)}
    </div>
    <p>Report #{report.id}: {report.total} selected, {report.total - report.counts.skipped - report.counts.failed} results,
      {' '}{report.counts.failed} failed, {report.counts.skipped} skipped. {report.counts.excluded} excluded and {report.counts.error} indexing errors.</p>
    <p className="muted">Sample counts, not property totals. {recent.length} reports through this selection, oldest first, scale 0 to {scale}.
      Different selections can change the totals without any URL changing state.</p>
    <details><summary>Report dates and counts</summary>
      <div className="table-wrap" role="region" tabIndex={0} aria-label="Google index samples">
        <table><thead><tr><th>Report / start (UTC)</th><th>Selected</th><th>Indexed</th><th>Excluded</th><th>Index errors</th>
          <th>Unclear</th><th>Failed</th><th>Skipped</th></tr></thead>
        <tbody>{recent.map(({ id, created, total, counts }) => <tr key={id}><th>#{id} / {created}</th>
          <td>{total}</td><td>{counts.indexed}</td><td>{counts.excluded}</td><td>{counts.error}</td>
          <td>{counts.unknown}</td><td>{counts.failed}</td><td>{counts.skipped}</td></tr>)}</tbody></table>
      </div>
    </details>
  </>
}

function comparisonCsv(rows: Review[], beforeId: number | null, report: IndexCapture) {
  function fields(row?: IndexReading) {
    const r = row?.result
    return [row?.observed, state(row), r?.verdict, r?.coverage, r?.lastCrawl, r?.fetchState, r?.robots, r?.indexing,
      r?.googleCanonical, r?.userCanonical, row?.issue]
  }
  const labels = ['observed_utc', 'state', 'verdict', 'coverage', 'last_google_crawl', 'fetch', 'robots',
    'indexing', 'google_canonical', 'declared_canonical', 'read_error']
  return stringify([
    ['property', 'url', 'change', 'review', 'before_report', 'after_report',
      ...['before', 'after'].flatMap(prefix => labels.map(key => `${prefix}_${key}`))],
    ...rows.map(row => [report.property, row.url, changes[row.change], row.plan.title, beforeId, report.id,
      ...fields(row.before), ...fields(row.after)]),
  ], { escape_formulas: true, record_delimiter: 'windows' })
}

function Reading({ row }: { row: IndexReading }) {
  const r = row.result
  return <div>
    <h3>#{row.reportId} / {state(row)}</h3>
    <p>{row.observed ?? 'No attempt recorded'} {row.issue}</p>
    {r && <dl className="readings">
      <dt>Google verdict</dt><dd>{r.verdict}</dd>
      <dt>Coverage</dt><dd>{r.coverage ?? 'Not reported'}</dd>
      <dt>Last Google crawl</dt><dd>{r.lastCrawl ?? 'Not reported'}</dd>
      <dt>Fetch</dt><dd>{r.fetchState ?? 'Not reported'}</dd>
      <dt>Robots.txt</dt><dd>{r.robots ?? 'Not reported'}</dd>
      <dt>Indexing</dt><dd>{r.indexing ?? 'Not reported'}</dd>
      <dt>Google canonical</dt><dd>{r.googleCanonical ?? 'Not reported'}</dd>
      <dt>Declared canonical</dt><dd>{r.userCanonical ?? 'Not reported'}</dd>
    </dl>}
  </div>
}

function Detail({ context, row, close }: { context: Context; row: Review; close: () => void }) {
  const { team, report, scope, path, audit, runId, choose } = context
  const { before, after, url, source, plan } = row
  const selected = after ?? before!
  const [intent, setIntent] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  const { data, error, refreshing } = useRemote<IndexReading[]>(`${path}/${selected.reportId}/urls/${selected.record}`, scope[0]!.id)
  const page = source?.page
  const lastCrawl = after?.result?.lastCrawl
  const latest = data?.at(-1)?.reportId === report.id
  const sourceCurrent = report.runId === runId && !!page
  const review = after?.state === 'error' || after?.state === 'excluded'
  const fix = plan.code && page?.findings.find(f => f.code === plan.code)
  return <section className="card padded">
    <div className="section-head">
      <h2 ref={heading} tabIndex={-1}>URL history / {changes[row.change]}</h2>
      <button className="link" onClick={close}>Back to results</button>
    </div>
    <p><strong>{url}</strong></p>
    <Message text={error}/>
    {data && <>
      <div className="table-wrap" role="region" tabIndex={0} aria-label="Index timeline">
        <table><thead><tr><th>Report</th><th>Observed or attempted (UTC)</th><th>Status</th><th>Change</th>
          <th>Coverage or failure</th><th>Google crawl</th></tr></thead>
        <tbody><Paged columns={6} rows={indexTimeline(scope, data)}>{step =>
          <tr key={step.report.id}>
            <th><a className="link" href={`#${team.id}/indexing/${report.siteId}/${step.report.id}`}>#{step.report.id}</a></th>
            <td>{step.current?.observed ?? 'Not observed'}</td><td>{state(step.current)}</td>
            <td>{changes[step.change]}{step.previous && confirmed(step.current?.state) &&
              ` since #${step.previous.reportId}${step.gap ? ` (${step.gap} ${step.gap === 1 ? 'gap' : 'gaps'})` : ''}`}</td>
            <td>{step.current?.result?.coverage ?? step.current?.issue ?? '-'}</td>
            <td>{step.current?.result?.lastCrawl ?? '-'}</td>
          </tr>}</Paged></tbody></table>
      </div>
      <p className="muted">Timeline changes use the last confirmed observation on this property. Gaps are reports without a confirmed status.
        The selected comparison below uses only its two endpoints.</p>
    </>}
    <div className="split">{before && <Reading row={before}/>}{after && <Reading row={after}/>}</div>
    <h3>Technical evidence</h3>
    {audit && page ? <p>Latest audit #{runId} / {dateLabel(audit.captured)}: HTTP {page.status ?? 'unknown'}, SitefoldBot: {page.robots},
      noindex: {page.noindex}{page.noindexSource && ` (${page.noindexSource})`}, canonical: {page.canonical ?? 'not observed'},
      sitemap: {page.sitemap}, sampled incoming links: {page.inlinks}.</p> :
      <p>No matching page in the latest source audit. Run an authorized audit before preparing a source fix.</p>}
    {audit && lastCrawl && Date.parse(lastCrawl) < Date.parse(audit.captured) &&
      <p className="hint">Google crawled before this audit. Compare the last crawl with your release date; the stored result may predate a fix.</p>}
    {report.runId !== runId && <p className="hint">The source sample has changed since this report. Inspect again to link a repair to the latest audit.</p>}
    {data && !latest && <p className="hint">This is not the latest selection for this URL or it was omitted. Review the timeline before acting.</p>}
    <div className="reading-note">
      <h3>{plan.title} / {plan.owner}</h3>
      {review && <label className="field narrow">Intended state
        <select value={intent} onChange={e => setIntent(e.target.value)}>
          <option value="">Not confirmed</option><option value="public">Public, preferred URL for indexing</option>
          <option value="exclude">Intentional exclusion, alternate or removal</option>
        </select>
      </label>}
      {intent === 'exclude' ? <p>Keep the intentional exclusion. Check that public links and sitemaps point to the preferred page, if any. No reindexing fix proposed.</p> :
        <>
          {review && <p>Only act if this is a public page meant to be indexed. The observations do not prove why Google excluded it.</p>}
          <p><b>Next step:</b> {plan.action}</p><p><b>Check:</b> {plan.verify}</p>
          {review && intent === 'public' && <>
            <p><b>Rollback:</b> Save the original source or configuration. Test one change on staging; restore the prior version if a control page or access rule changes.</p>
            {fix && latest && !refreshing && sourceCurrent && source && <>
              <p><b>Source finding:</b> {fix.title}. {fix.code !== 'noindex' && 'This is a separate page improvement, not a proven indexing fix.'}</p>
              {team.localTools && team.role === 'owner' ?
                <a className="button primary" href={`#${team.id}/review/${report.siteId}/source/${runId}-${source.record}-${fix.code}`}>Review HTML fix <ArrowRight/></a> :
                <p>A signed-in owner on loopback can prepare an approved HTML copy.</p>}
            </>}
            <p>After approved publication, check the live URL in Search Console. An owner or full user can request indexing there.
              For many approved canonicals, review the sitemap. Crawling may take days or weeks; inclusion is not guaranteed.</p>
          </>}
        </>}
    </div>
    <div className="actions">
      {choose && (url === team.sites.find(site => site.id === report.siteId)?.url || page) &&
        <button className="link" onClick={() => choose([url])}>Select this URL for another report <ArrowRight/></button>}
      {runId && <a className="link" href={`#${team.id}/report/${runId}`}>Latest technical audit <ArrowRight/></a>}
      <a className="link" target="_blank" rel="noreferrer" href="https://search.google.com/search-console">Open Google Search Console <ArrowRight/></a>
    </div>
  </section>
}

function Results({ context, earlier }: { context: Context; earlier: IndexSample | null }) {
  const { sample, report, audit } = context
  const [query, setQuery] = useState('')
  const [change, setChange] = useState('')
  const [status, setStatus] = useState('')
  const [selected, setSelected] = useState('')
  const title = useRef<HTMLHeadingElement>(null)
  const rows = useMemo(() => {
    const pages = new Map(audit?.pages.map((page, i) => [page.url, { page, record: i + 1 }]))
    return compareIndex(earlier, sample).map(row => {
      const source = pages.get(row.url)
      return { ...row, source, plan: indexPlan(row, source?.page) }
    }).sort((a, b) => a.plan.priority - b.plan.priority)
  }, [audit, sample, earlier])
  const visible = useMemo(() => rows.filter(row => {
    if (change && row.change !== change) return false
    if (status && (row.after?.state ?? 'missing') !== status) return false
    const search = [row.url, row.before?.result?.coverage, row.after?.result?.coverage, row.plan.title]
    return search.join(' ').toLowerCase().includes(query.trim().toLowerCase())
  }), [rows, change, status, query])
  const csv = useMemo(() => comparisonCsv(visible, earlier?.id ?? null, report), [visible, earlier, report])
  const shared = rows.filter(row => row.before && row.after).length
  const comparable = rows.filter(row => confirmed(row.before?.state) && confirmed(row.after?.state)).length
  const detail = visible.find(row => row.url === selected)
  const counts = (key: string) => rows.filter(row => row.change === key).length
  return <>
    <section className="card padded">
      <h2 ref={title} tabIndex={-1}>{earlier ? `Changes from #${earlier.id} to #${report.id}` : 'First report on this property'}</h2>
      {earlier ? <>
        <p>{shared} URLs selected in both reports. {comparable} with two confirmed statuses.
          {' '}{rows.length - shared} selected only once. Missing, skipped and unclear checks are not losses.</p>
        {comparable > 0 ? <dl className="crawl-stats">
          <div><dt>Deindexed</dt><dd>{counts('lost')}</dd></div>
          <div><dt>Entered</dt><dd>{counts('entered')}</dd></div>
          <div><dt>Reindexed</dt><dd>{counts('recovered')}</dd></div>
          <div><dt>Same index status</dt><dd>{counts('retained') + counts('absent')}</dd></div>
          <div><dt>Baseline</dt><dd>{counts('baseline')}</dd></div>
          <div><dt>No comparison</dt><dd>{counts('unconfirmed')}</dd></div>
        </dl> : <p className="hint">No confirmed pair. Repeat the same public URLs or select another earlier report.</p>}
        <p className="muted">Deindexed means indexed then excluded or in error. Reindexed requires an earlier recorded indexed state before that loss.
          Equal endpoint states can hide changes in between. Open a path for its full timeline.</p>
      </> : <p>{counts('baseline')} of {rows.length} URLs have a confirmed baseline. This is not a change.
        Repeat this selection later to see which pages entered or left the index.</p>}
      <div className="form-grid">
        <label className="field full">Search URL, coverage or review step<input type="search" value={query}
          onChange={e => { setQuery(e.target.value); setSelected('') }}/></label>
        <label className="field">Index change<select value={change} onChange={e => { setChange(e.target.value); setSelected('') }}>
          <option value="">All changes</option>
          {Object.entries(changes).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
        </select></label>
        <label className="field">Status in #{report.id}<select value={status} onChange={e => { setStatus(e.target.value); setSelected('') }}>
          <option value="">All statuses</option>
          {Object.entries(stateLabels).filter(([key]) => key !== 'pending').map(([key, text]) => <option key={key} value={key}>{text}</option>)}
          <option value="missing">Not selected</option>
        </select></label>
      </div>
      <div className="section-head report-actions">
        <p role="status">{visible.length} of {rows.length} URLs. Losses first, then blockers. Select a path for evidence and next steps.</p>
        {visible.length > 0 && <DownloadFile name={`sitefold-index-${report.id}.csv`} text={csv}>Export filtered CSV</DownloadFile>}
      </div>
      {!!visible.length && <div className="table-wrap" role="region" tabIndex={0} aria-label="Index comparison">
        <table><thead><tr><th>Path</th>{earlier && <th>Before</th>}<th>Report #{report.id}</th><th>Change</th>
          <th>Review</th><th>Coverage or failure</th><th>Last Google crawl</th></tr></thead>
        <tbody><Paged key={`${query}-${change}-${status}`} rows={visible} columns={earlier ? 7 : 6}>{row =>
          <tr key={row.url}>
            <th><button className="link" aria-pressed={selected === row.url} onClick={() => setSelected(row.url)}>{new URL(row.url).pathname}</button></th>
            {earlier && <td>{state(row.before)}</td>}
            <td>{state(row.after)}</td>
            <td><strong className={`movement ${row.change}`}>{changes[row.change]}</strong></td>
            <td>{row.plan.title}</td>
            <td>{row.after?.result?.coverage ?? row.after?.issue ?? '-'}</td>
            <td>{row.after?.result?.lastCrawl ? dateLabel(row.after.result.lastCrawl) : '-'}</td>
          </tr>}</Paged></tbody></table>
      </div>}
      <p className="muted">CSV includes all filtered pages and their exact URLs. Keep downloads private.</p>
    </section>
    {detail && <Detail key={detail.url} context={context} row={detail} close={() => { setSelected(''); title.current?.focus() }}/>}
  </>
}

function Comparison({ context }: { context: Context }) {
  const { report, scope, path, sample, choose, team } = context
  const prior = scope.filter(r => r.id < report.id)
  const [beforeId, setBeforeId] = useState(sample.overlaps[0]?.id ?? prior[0]?.id)
  const { data, error } = useRemote<IndexSample>(beforeId ? `${path}/${beforeId}` : null)
  const remaining = sample.rows.filter(row => row.state === 'failed' || row.state === 'skipped')
  const matches = new Map(sample.overlaps.map(row => [row.id, row.shared]))
  return <>
    <section className="card padded">
      <div className="section-head">
        <h2>{report.property}</h2>
        {choose && <button className="button primary" onClick={() => choose(sample.rows.map(row => row.url))}>
          <RefreshCw/>Repeat selection</button>}
      </div>
      <p>Report #{report.id} / {report.created} to {report.finished} (UTC)</p>
      <Message text={report.stopped ?? ''}/>
      <div className="actions">
        {report.runId ? <a className="link" href={`#${team.id}/report/${report.runId}`}>Selection audit #{report.runId} <ArrowRight/></a> :
          <small>Starting URL only, no selection audit.</small>}
        {report.evidenceId && <a className="link" href={`#${team.id}/evidence/${report.evidenceId}`}>Single URL observation <ArrowRight/></a>}
        {!!remaining.length && choose && <button className="link" onClick={() => choose(remaining.map(row => row.url))}>
          Select {remaining.length} failed or skipped URLs</button>}
      </div>
      <Trend report={report} scope={scope}/>
      {prior.length > 0 && <>
        <label className="field reading-note">Earlier report<select value={beforeId} onChange={e => setBeforeId(Number(e.target.value))}>
          {prior.map(r => <option key={r.id} value={r.id}>{reportLabel(r)} / {matches.get(r.id) ?? 0} shared</option>)}
        </select></label>
        <p className="muted">Same property only. Defaults to the most shared URLs, then the most recent report.
          The exact time Google changed a status is unknown.</p>
      </>}
    </section>
    {error ? <Message text={error}/> : beforeId && !data ? <Loading text="Reading earlier report"/> :
      <Results key={beforeId} context={context} earlier={data}/>}
  </>
}

function SiteHistory({ team, site, providers, reportId }: SiteProps) {
  const [revision, setRevision] = useState(0)
  const [selection, setSelection] = useState<string[]>()
  const path = `${base(team.id)}/sites/${site.id}`
  const history = `${path}/index-history`
  const { data, error, refreshing } = useRemote<IndexCapture[]>(history, revision + (site.indexReports ?? 0))
  const running = data?.find(r => !r.finished)
  useEffect(() => {
    if (!running || refreshing) return
    const timeout = setTimeout(() => setRevision(n => n + 1), 1500)
    return () => clearTimeout(timeout)
  }, [running, refreshing])
  const latest = team.runs.find(run => run.siteId === site.id && run.findings !== null)
  const source = useRemote<Audit>(latest ? `${base(team.id)}/audits/${latest.id}` : null)
  const current = reportId === undefined ? data?.[0] : data?.find(r => r.id === reportId)
  const sample = useRemote<IndexSample>(current?.finished ? `${history}/${current.id}` : null)
  if (error) return <Message text={error}/>
  if (!data) return <Loading text="Reading Google index history"/>
  if (!current && reportId !== undefined) return <Message text="Index report not found for this website."/>
  const owner = team.role === 'owner'
  const runId = latest?.id ?? null
  const choose = owner && providers.search && !running && (!latest || source.data) ? (urls: string[]) => {
    setSelection(urls)
    window.scrollTo(0, 0)
  } : undefined
  const legacy = team.evidence.filter(e => e.kind === 'inspection' && e.siteId === site.id).length - data.filter(r => r.evidenceId).length
  const scope = data.filter(r => r.finished && r.property === current?.property)
  return <>
    <Message text={source.error}/>
    {running && <Progress key={running.id} report={running} path={history} owner={owner}/>}
    {legacy > 0 && <p className="hint">{legacy} older single checks lack a saved property. They remain in URL Inspection and are not compared.</p>}
    {!current && <p className="hint">No index reports yet. The first confirmed check is a baseline. Google cannot supply previous URL states through this API.</p>}
    {!owner ? <p className="hint">Only a workspace owner can authorize new Google reads.</p> :
      !providers.search && <p className="hint">Set up Google OAuth in Connections before requesting an index report.</p>}
    {latest && !source.data && !source.error ? <Loading text="Reading the latest technical audit"/> :
      choose && (selection || !current) ?
      <Selection key={runId} site={site} path={path} audit={source.data} runId={runId} initial={selection ?? [site.url]}
        property={current?.property ?? new URL(site.url).origin + '/'} cancel={current ? () => setSelection(undefined) : undefined}/> :
      current && <>
        <div className="member-form">
          <label className="field">Index report<select value={current.id} onChange={e => go(team.id, `indexing/${site.id}/${e.target.value}`)}>
            {data.map(r => <option key={r.id} value={r.id}>{reportLabel(r)} / {r.property}{r.finished ? '' : ' / running'}</option>)}
          </select></label>
          {choose && <button className="button" onClick={() => choose([])}><Plus/>New index report</button>}
        </div>
        {sample.error ? <Message text={sample.error}/> : sample.data ?
          <Comparison key={current.id} context={{ team, path: history, report: current, scope, sample: sample.data,
            audit: source.data, runId, choose }}/> : current.finished && <Loading text="Reading index report"/>}
      </>}
  </>
}

export default function IndexHistoryView({ team, providers, siteId, reportId }: Omit<SiteProps, 'site'> & { siteId: number | undefined }) {
  const sites = team.sites.filter(s => !s.archived && !isExample(s.url))
  const site = siteId === undefined ? sites[0] : sites.find(s => s.id === siteId)
  return <div className="stack index-history">
    <div>
      <h1>Index history</h1>
      <p className="muted lead">Compare Google Search Console URL Inspection results over time. This is the stored Google index,
        not a live test, traffic report or complete list of indexed pages.</p>
    </div>
    {!team.id || !sites.length ? <p className="hint">Use a signed-in workspace with a real, active website. Examples have no Google history.{' '}
      <a className="link" href={team.id ? `/#${team.id}/connections` : '/#connections'}>Connections <ArrowRight/></a></p> :
      <>
        <div className="section-head">
          <label className="field">Website<select value={site?.id ?? ''} onChange={e => go(team.id, `indexing/${e.target.value}`)}>
            {!site && <option value="">Choose an active website</option>}
            {sites.map(s => <option key={s.id} value={s.id}>{s.url}</option>)}
          </select></label>
          {site && <div className="actions">
            <a className="link" href={`#${team.id}/connections/${site.id}`}>Connections &amp; audit <ArrowRight/></a>
            <a className="link" href={`#${team.id}/inspection/${site.id}`}>Single URL checks <ArrowRight/></a>
          </div>}
        </div>
        {site ? <SiteHistory key={site.id} team={team} site={site} providers={providers} reportId={reportId}/> :
          <Message text="Website unavailable. Select an active website in this workspace."/>}
      </>}
  </div>
}
