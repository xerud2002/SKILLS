import { useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, Plus, Upload } from 'lucide-react'
import { evidenceNames, hasExampleEvidence, isExample, latestGoogleEnd } from './contracts.ts'
import type { Audit, Evidence, EvidenceKind, Providers, SearchResult, Session, Site, Workspace } from './contracts.ts'
import { IndexSummary, VitalsSummary } from './Report.tsx'
import { base, dateLabel, DownloadFile, errorMessage, go, Loading, Message, post, TrafficRows, useRemote } from './ui.tsx'

const help = {
  inventory: 'Compare observed redirects and canonicals with owner intent. Download a Pages CSV, then add reviewed intent and optional expected_target columns before importing.',
  search: 'Compare two final, comparable Search Analytics windows. Raw queries stay out of saved reports. Missing rows do not mean zero traffic.',
  inspection: 'Read Google’s stored index status for one public URL. This is not a live test or a request for indexing.',
  analytics: 'Read GA4 totals for the exact hostname, across paths and protocols. Tag coverage, consent and event configuration affect the counts.',
  citations: 'Count observed citations and mentions of the exact website hostname in saved answers. No scraping or paid prompts.',
  vitals: 'Import a Lighthouse report, PageSpeed response or CrUX URL record for the exact starting page. Lab and field measurements stay separate.',
}
const percent = (value: number | null) => value === null ? 'Unknown' : `${+value.toFixed(2)}%`

function Summary({ data }: { data: Evidence }) {
  if (data.kind === 'inventory') return <IndexSummary data={data.result}/>
  if (data.kind === 'vitals') return <VitalsSummary data={data.result}/>
  if (data.kind === 'traffic') return <Message text="Open this report in Traffic & conversions."/>
  if (data.kind === 'seo') return <Message text="Open this report in SEO intelligence."/>
  if (data.kind === 'analytics') {
    const { host, start, end, timeZone, activeUsers, sessions, keyEvents, warnings } = data.result
    return <section className="card padded">
      <h2>GA4 / {host}</h2>
      <p>{start} to {end} &middot; Property time zone: {timeZone}</p>
      <dl className="readings">
        <dt>Active users</dt><dd>{activeUsers}</dd>
        <dt>Sessions</dt><dd>{sessions}</dd>
        <dt>Key events</dt><dd>{keyEvents}</dd>
      </dl>
      {warnings.map(text => <p className="hint" key={text}>{text}</p>)}
      <p>Key events are configured in GA4. They are not necessarily leads or sales. These totals are not steps of a session funnel.</p>
    </section>
  }
  if (data.kind === 'inspection') {
    const result = data.result
    return <section className="card padded">
      <h2>Google index observation</h2>
      <p>{result.url}</p>
      <dl className="readings">
        <dt>Verdict</dt><dd>{result.verdict}</dd>
        <dt>Coverage</dt><dd>{result.coverage ?? 'Not reported'}</dd>
        <dt>Last Google crawl</dt><dd>{result.lastCrawl ? dateLabel(result.lastCrawl) : 'Not reported'}</dd>
        <dt>Robots</dt><dd>{result.robots ?? 'Not reported'}</dd>
        <dt>Indexing directive</dt><dd>{result.indexing ?? 'Not reported'}</dd>
        <dt>Fetch</dt><dd>{result.fetchState ?? 'Not reported'}</dd>
        <dt>Google-selected canonical</dt><dd>{result.googleCanonical ?? 'Not reported'}</dd>
        <dt>Declared canonical seen by Google</dt><dd>{result.userCanonical ?? 'Not reported'}</dd>
      </dl>
      <p>Confirm the intended page and compare the last Google crawl with your release date. Exclusions and alternate canonicals can be intentional.</p>
    </section>
  }
  if (data.kind === 'search') {
    const { bridge, totals, dates, quality } = data.result
    return <section className="card padded">
      <h2>Observed traffic</h2>
      {data.result.originOnly && <p>Google web search within the selected origin and property, grouped by page. Not restricted to the starting path.</p>}
      <p className="muted">Search Analytics rows only. Privacy suppression and export limits can change coverage.</p>
      {(quality.prior.at_row_limit || quality.current.at_row_limit) && <Message text="An export reached its row limit. Coverage may be incomplete."/>}
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Traffic by window">
        <table><thead><tr><th>Window (PT)</th><th>Clicks</th><th>Impressions</th><th>Weighted CTR</th></tr></thead>
        <tbody>{(['prior', 'current'] as const).map(key => <tr key={key}>
          <td>{dates[key].join(' to ')}</td><td>{totals[key].clicks}</td><td>{totals[key].impressions}</td><td>{percent(totals[key].ctr_pct)}</td>
        </tr>)}
        <tr><td>Change</td><td>{totals.delta.clicks}</td><td>{totals.delta.impressions}</td>
          <td>{totals.delta.ctr_pp === null ? 'Unknown' : `${totals.delta.ctr_pp} pp`}</td></tr>
        </tbody></table></div>
      <h3>Key overlap: {bridge.overlap}</h3>
      <p>{bridge.matched_keys} shared keys. Matched click gains: +{bridge.matched_gains}; losses: {bridge.matched_losses}.
        Current-only clicks: {bridge.current_only_clicks}; prior-only clicks: {bridge.prior_only_clicks}.</p>
      <p className="muted">The difference is descriptive, not a cause. See the JSON for segment coverage and control totals.</p>
    </section>
  }
  const { groups, runs, comparison } = data.result
  return <section className="card padded"><h2>{runs} logged answers</h2>
    <p>Supplied labels only. Excluded observations are outside the assessed denominator. One answer counts once, regardless of source count.</p>
    <div className="table-wrap" tabIndex={0} role="region" aria-label="Citation rates by cohort">
      <table><thead><tr><th>Cohort</th><th>Cited / assessed</th><th>Mention only</th><th>Excluded</th><th>Rate</th><th>Equal prompt weight</th></tr></thead>
      <tbody>{groups.map(g => <tr key={`${g.engine}:${g.market}:${g.date}`}>
        <td>{g.engine} / {g.market} / {g.date}</td><td>{g.cited} / {g.assessed}</td>
        <td>{g.mention_only}</td><td>{g.excluded}</td><td>{percent(g.citation_pct)}</td>
        <td>{percent(g.prompts.equal_weight_citation_pct)}</td>
      </tr>)}</tbody></table></div>
    {comparison && <p>{comparison.shared_prompts} matched prompts. Equal-weight difference: {comparison.delta_pp === null ?
      'unknown' : `${comparison.delta_pp} percentage points`}.</p>}
    <p className="muted">Check the captured evidence independently. These rates do not measure rankings or predict future answers.</p>
  </section>
}

function MatchedPages({ team, linked }: { team: Workspace; linked: NonNullable<SearchResult['linked']> }) {
  const { runId, pages } = linked
  const { data, error } = useRemote<Audit>(pages.length ? `${base(team.id)}/audits/${runId}` : null)
  return <section className="card padded">
    <h2>Matched pages / audit #{runId}</h2>
    <p>{pages.length} exact audit URLs observed in both periods. The table shows prior to current counts. Omitted pages are unknown.</p>
    <Message text={error}/>
    {data ? <TrafficRows audit={data} rows={pages}/> : !error && pages.length > 0 && <Loading text="Reading audit paths"/>}
    <a className="link" href={`#${team.id}/report/${runId}`}>Open this audit <ArrowRight/></a>
  </section>
}

function Results({ path, team }: { path: string; team: Workspace }) {
  const { data, error } = useRemote<Evidence>(path)
  if (error) return <Message text={error}/>
  if (!data) return <Loading text="Reading evidence"/>
  return <>
    <Summary data={data}/>
    {data.kind === 'search' && data.result.originOnly && (data.result.linked ?
      <MatchedPages team={team} linked={data.result.linked}/> :
      <p className="hint">No audit was available for page matching. Run an authorized audit, then compare traffic again to link findings.</p>)}
    <div className="actions">
      <DownloadFile src={path} name={`${data.kind}-summary.json`}>Download JSON</DownloadFile>
    </div>
  </>
}

function FileInput({ name, text, json = false }: { name: string; text: string; json?: boolean }) {
  return <label className="field">{text}<input name={name} type="file" accept={json ? '.json' : '.csv'} required/></label>
}

async function read(form: FormData, name: string) {
  const file = form.get(name)
  if (!(file instanceof File) || !file.size || file.size > 4 * 1024 * 1024) throw new Error('Select non-empty UTF-8 files up to 4 MiB each.')
  return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
}

const fields = ['run', 'engine', 'market', 'date', 'prompt', 'status', 'mention', 'sources', 'evidence']
function Answers({ count, setCount }: { count: number; setCount: (n: number) => void }) {
  return <>
    <p>Use one entry per authorized capture. Enter IDs only, never the prompt or answer. Use a consistent reporting time zone and date.</p>
    {Array.from({ length: count }, (_, i) => <fieldset className="form-grid" key={i}><legend>Answer {i + 1}</legend>
      <label className="field">Run ID<input name={`run${i}`} required placeholder="run-1"/></label>
      <label className="field">Engine label<input name={`engine${i}`} required placeholder="ExampleAI"/></label>
      <label className="field">Market<input name={`market${i}`} required pattern="[A-Z]{2}" placeholder="GB"/></label>
      <label className="field">Date<input name={`date${i}`} type="date" required/></label>
      <label className="field">Prompt ID<input name={`prompt${i}`} required placeholder="p1"/></label>
      <label className="field">Capture ID<input name={`evidence${i}`} placeholder="cap-1"/></label>
      <label className="field">Status<select name={`status${i}`}><option>complete</option><option>partial</option><option>failed</option></select></label>
      <label className="field">Brand in text<select name={`mention${i}`}><option>unknown</option><option>yes</option><option>no</option></select></label>
      <label className="field full">Displayed source URLs (one per line)<textarea name={`sources${i}`} rows={2}/></label>
    </fieldset>)}
    <div className="actions">
      <button type="button" className="link" onClick={() => setCount(count + 1)} disabled={count >= 100}><Plus/>Another answer</button>
      {count > 1 && <button type="button" className="link" onClick={() => setCount(count - 1)}>Remove last</button>}
    </div>
  </>
}

function InspectionPicker({ team, site }: { team: Workspace; site: Site }) {
  const last = team.runs.find(run => run.siteId === site.id && run.findings !== null)
  const { data, error } = useRemote<Audit>(last ? `${base(team.id)}/audits/${last.id}` : null)
  return <>
    <label className="field">URL to inspect<select name="url" required>
      <option value={site.url}>{site.url}</option>
      {data?.pages.filter(p => p.url !== site.url).map(p => <option key={p.url}>{p.url}</option>)}
    </select></label>
    <Message text={error}/>
    <p>{last ? data ? `Starting URL and records from audit #${last.id}.` : 'Only the starting URL is available until the audit loads.' :
      'Run a technical audit to select more pages.'} Only the selected URL is sent to URL Inspection.</p>
  </>
}

function ImportForm({ kind, site, team, providers, refresh, verified }: {
  kind: EvidenceKind; site: Site; team: Workspace; providers: Providers; refresh: () => void
  verified: Session['verified']
}) {
  const googleOnly = kind === 'analytics' || kind === 'inspection'
  const live = (kind === 'search' || googleOnly) && !isExample(site.url) && team.role === 'owner' && providers.search
  const [mode, setMode] = useState<'file' | 'manual' | 'google'>(live ? 'google' : 'file')
  const [includeData, setIncludeData] = useState(false)
  const [count, setCount] = useState(1)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const target = new URL(site.url)
  const checkOnly = kind === 'search' && !includeData
  const latest = latestGoogleEnd()
  if (googleOnly && !live) return <div className="hint">
    {isExample(site.url) ? 'Google reads are unavailable for offline examples.' : team.role !== 'owner' ?
      'A workspace owner can authorize a read.' :
      <a className="link" href={`#${team.id}/connections/${site.id}`}>Configure Google OAuth in Connections <ArrowRight/></a>}
  </div>

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const form = new FormData(event.currentTarget)
    const path = `${base(team.id)}/sites/${site.id}`
    try {
      if (mode === 'google') {
        const period = { days: Number(form.get('days')), end: form.get('end') }
        const { url } = await post<{ url: string }>(`${path}/google`, {
          kind, ...(kind === 'analytics' ? { propertyId: form.get('propertyId') } : { property: form.get('property') }),
          ...(kind === 'inspection' ? { url: form.get('url') } : checkOnly ? { checkOnly } : period),
        })
        location.assign(url)
        return
      }
      let body: Record<string, unknown> = { kind }
      if (kind === 'inventory') body.inventory = await read(form, 'inventory')
      if (kind === 'vitals') body.report = await read(form, 'report')
      if (kind === 'search') {
        const [prior, current, receipts] = await Promise.all(['prior', 'current', 'receipts'].map(name => read(form, name)))
        body = { kind, prior, current, receipts, by: form.get('by') }
      }
      if (kind === 'citations') {
        if (mode === 'manual') {
          const entries = Array.from({ length: count }, (_, i) => Object.fromEntries(fields.map(key => [key, form.get(`${key}${i}`)])))
          body = { kind: 'answers', entries }
        } else body.ledger = await read(form, 'ledger')
        const left = form.get('left'), right = form.get('right')
        if (left || right) body.cohorts = [left, right]
      }
      const result = await post<{ id: number }>(`${path}/evidence`, body)
      refresh()
      go(team.id, `evidence/${result.id}`)
    } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <section className="card padded">
    <div className="section-head"><h2>{mode === 'google' ? 'One-time Google read' : 'Add evidence'}</h2>
      {(kind === 'citations' || (live && !googleOnly)) && <div className="segmented">
        <button type="button" aria-pressed={mode === 'file'} onClick={() => setMode('file')}>Import files</button>
        {live ? <button type="button" aria-pressed={mode === 'google'} onClick={() => setMode('google')}>Google OAuth</button> :
          <button type="button" aria-pressed={mode === 'manual'} onClick={() => setMode('manual')}>Record answers</button>}
      </div>}
    </div>
    <form className="form" onSubmit={submit}>
      {kind === 'inventory' && <FileInput name="inventory" text="URL inventory CSV"/>}
      {kind === 'vitals' && <FileInput name="report" text="Performance report JSON" json/>}
      {mode === 'google' && <>
        {kind === 'analytics' ? <>
          <label className="field">GA4 property ID<input required name="propertyId" inputMode="numeric" pattern="[1-9][0-9]{0,19}"
            maxLength={20} autoComplete="off" placeholder="Numeric ID, not G-..."/></label>
          <p>Find it in Google Analytics &gt; Admin &gt; Property details. Use a property that measures {target.hostname}.
            No tag is installed. No user identifiers or event details are requested.</p>
        </> : <>
          <label className="field">Search Console property<input required name="property" maxLength={2048}
            defaultValue={verified?.property ?? `${target.origin}/`}/></label>
          <p>Use the exact URL prefix including its trailing slash, or the verified Domain property, for example <code>sc-domain:example.org</code>.</p>
          {verified && <p role="status" className="hint">Google confirmed read access to {verified.property} at {dateLabel(verified.checked)}.
            No traffic imported. Select Also compare traffic and authorize again to save counts.</p>}
        </>}
        {kind === 'inspection' && <InspectionPicker team={team} site={site}/>}
        {kind === 'search' && <>
          <label className="check"><input type="checkbox" checked={includeData} onChange={e => setIncludeData(e.target.checked)}/>
            Also compare traffic for {target.origin} and save a summary for the team. Up to 25,000 page rows per period.</label>
          {includeData && <p>Run a technical audit first to match affected pages. Only exact URLs observed in both windows can be linked.</p>}
        </>}
        {(includeData || kind === 'analytics') && <div className="form-grid">
          <label className="field">End date ({kind === 'search' ? 'PT' : 'property time zone'})<input required name="end" type="date"
            max={latest} defaultValue={latest}/></label>
          <label className="field">{kind === 'search' ? 'Compare consecutive windows' : 'Report period'}
            <select name="days"><option value="7">7 days</option><option value="28">28 days</option></select></label>
        </div>}
        <p className="hint">Authorizes this read only. Google quotas apply. No OAuth tokens are saved. {checkOnly ?
          'A property check alone does not request traffic data or save a report.' :
          'Continue only if authorized to share these measurements with workspace members. The summary stays in the local database.'}</p>
      </>}
      {kind === 'search' && mode === 'file' && <>
        <div className="form-grid"><FileInput name="prior" text="Prior CSV"/><FileInput name="current" text="Current CSV"/>
          <FileInput name="receipts" text="Window receipts JSON" json/>
          <label className="field">Group by<select name="by">{['key', 'country', 'device', 'page', 'query'].map(key => <option key={key}>{key}</option>)}</select></label>
        </div>
        {!live && <p className="muted">Google OAuth requires a public project and owner access.{' '}
          {!isExample(site.url) && <a className="link" href={`#${team.id}/connections/${site.id}`}>Connection guide <ArrowRight/></a>}</p>}
      </>}
      {kind === 'citations' && <>
        {mode === 'manual' ? <Answers count={count} setCount={setCount}/> : <FileInput name="ledger" text="Answer ledger CSV"/>}
        <details><summary>Compare two cohorts (optional)</summary>
          <p>Use engine:market:YYYY-MM-DD labels differing in one dimension only.</p>
          <div className="form-grid">
            <label className="field">First cohort<input name="left" placeholder="ExampleAI:GB:2026-12-01"/></label>
            <label className="field">Second cohort<input name="right" placeholder="ExampleAI:IE:2026-12-01"/></label>
          </div>
        </details>
      </>}
      {mode !== 'google' && <p className="muted">Authorized, sanitized evidence only. UTF-8, up to 4 MiB per file. Only the summary is kept for your workspace.</p>}
      <Message text={error}/>
      <div><button className="button primary" disabled={busy}>{mode === 'google' ? <ArrowRight/> : <Upload/>}{busy ? 'Working…' :
        mode === 'google' ? (checkOnly ? 'Check property access' : 'Continue to Google') : 'Analyze & save'}</button></div>
    </form>
  </section>
}

export function EvidenceView({ team, providers, verified, kind, id, siteId, refresh, start }: {
  team: Workspace; providers: Providers; verified: Session['verified']; kind: Exclude<EvidenceKind, 'traffic' | 'seo'>; id?: number | undefined
  siteId?: number | undefined
  refresh: () => void; start: () => void
}) {
  const active = team.sites.filter(s => !s.archived)
  const selected = siteId ?? active.find(s => s.id === verified?.siteId)?.id ?? active[0]?.id ?? team.sites[0]?.id
  const current = team.evidence.find(item => item.id === id)
  const site = team.sites.find(s => s.id === (current?.siteId ?? selected))
  const saved = team.evidence.filter(item => item.kind === kind && item.siteId === site?.id)
  if (selected !== undefined && !site) return <Message text="This website is unavailable. Select another website from Site review."/>
  return <div className="stack">
    <div>
      {id && site && <button className="link back" onClick={() => go(team.id, `${kind}/${site.id}`)}><ArrowLeft/>Back to evidence</button>}
      <h1>{evidenceNames[kind]}</h1><p className="muted lead">{help[kind]}</p>
      {team.id > 0 && site && !site.archived && !isExample(site.url) && (kind === 'inspection' || kind === 'search') &&
        <a className="link" href={`#${team.id}/indexing/${site.id}`}>Compare indexing reports <ArrowRight/></a>}
      {site && !site.archived && !isExample(site.url) && kind === 'analytics' &&
        <a className="link" href={`#${team.id}/traffic/${site.id}`}>Compare GA4 sources, clicks and key events <ArrowRight/></a>}
    </div>
    {!team.id ? <>
      <section className="card padded section-head"><div><h2>Example workspace</h2>
        <p className="muted">{!hasExampleEvidence(kind) ? 'No live Google measurements are available in this example.' :
          'The results below come from a synthetic sample processed locally.'}</p></div>
        <button className="button primary" onClick={start}>Use my evidence <ArrowRight/></button>
      </section>
      {hasExampleEvidence(kind) && <Results team={team} path={`/api/example/evidence/${kind}`}/>}
    </> : current && site ? <>
      <div className="meta"><span className="exact-url"><CheckCircle2/>{site.url}</span><span>{current.source}</span><span>Saved {dateLabel(current.created)}</span>
        {!site.archived && <>
          <a className="link" href={`#${team.id}/review/${site.id}`}>Site review <ArrowRight/></a>
          {team.runs.some(r => r.siteId === site.id && r.findings !== null) &&
            <a className="link" href={`#${team.id}/review/${site.id}/fixes`}>Latest fix queue <ArrowRight/></a>}
        </>}</div>
      <Results team={team} path={`${base(team.id)}/evidence/${current.id}`}/>
    </> : <>
      {site ? <>
        <label className="field narrow">Website<select value={site.id} onChange={e => go(team.id, `${kind}/${e.target.value}`)}>
          {team.sites.map(s => <option key={s.id} value={s.id}>{s.url}{s.archived && ' (archived)'}</option>)}</select></label>
        {team.role !== 'viewer' && !site.archived &&
          <ImportForm key={`${kind}-${site.id}-${providers.search}`} kind={kind} team={team} site={site} providers={providers}
            verified={verified?.siteId === site.id ? verified : undefined} refresh={refresh}/>}
      </> : <div className="card empty"><p>Add a website before attaching evidence.</p>
        {team.role !== 'viewer' && <a className="button primary" href={`#${team.id}/connections`}>Connections <ArrowRight/></a>}</div>}
      <section className="card padded"><h2>Saved comparisons &amp; reports</h2>
        {!saved.length && <p className="muted">No saved reports for this workflow yet.</p>}
        {saved.map(entry => <button key={entry.id} className="saved-row" onClick={() => go(team.id, `evidence/${entry.id}`)}>
          <strong>{team.sites.find(s => s.id === entry.siteId)?.url}</strong><span>{entry.source}</span><span>{dateLabel(entry.created)}</span><ArrowRight size={16}/>
        </button>)}
      </section>
    </>}
  </div>
}
