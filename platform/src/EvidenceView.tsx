import { useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowLeft, ArrowRight, CheckCircle2, Plus, Upload } from 'lucide-react'
import { evidenceNames, isExample } from './contracts.ts'
import type { Evidence, EvidenceKind, Providers, Session, Site, Workspace } from './contracts.ts'
import { IndexSummary, VitalsSummary } from './Report.tsx'
import { base, dateLabel, DownloadFile, errorMessage, go, Loading, Message, post, shortUrl, useRemote } from './ui.tsx'

const help = {
  inventory: 'Compare observed redirects and canonicals with owner intent. Download a Pages CSV, then add reviewed intent and optional expected_target columns before importing.',
  search: 'Compare two final, comparable Search Analytics windows. Raw queries stay out of saved reports. Missing rows do not mean zero traffic.',
  citations: 'Count observed citations and mentions of the exact website hostname in saved answers. No scraping or paid prompts.',
  vitals: 'Import a Lighthouse report, PageSpeed response or CrUX URL record for the exact starting page. Lab and field measurements stay separate.',
}
const percent = (value: number | null) => value === null ? 'Unknown' : `${+value.toFixed(2)}%`

function Summary({ data }: { data: Evidence }) {
  if (data.kind === 'inventory') return <IndexSummary data={data.result}/>
  if (data.kind === 'vitals') return <VitalsSummary data={data.result}/>
  if (data.kind === 'search') {
    const { bridge, totals, dates, quality } = data.result
    return <section className="card padded">
      <h2>Observed traffic</h2>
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

function Results({ path }: { path: string }) {
  const { data, error } = useRemote<Evidence>(path)
  if (error) return <Message text={error}/>
  if (!data) return <Loading text="Reading evidence"/>
  return <>
    <Summary data={data}/>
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

function ImportForm({ kind, site, team, providers, refresh }: {
  kind: EvidenceKind; site: Site; team: Workspace; providers: Providers; refresh: () => void
}) {
  const [mode, setMode] = useState<'file' | 'manual' | 'google'>('file')
  const [includeData, setIncludeData] = useState(false)
  const [count, setCount] = useState(1)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const live = kind === 'search' && !isExample(site.url) && team.role === 'owner' && providers.search

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const form = new FormData(event.currentTarget)
    const path = `${base(team.id)}/sites/${site.id}`
    try {
      if (mode === 'google') {
        const { url } = await post<{ url: string }>(`${path}/google`, {
          property: form.get('property'), checkOnly: !includeData,
          ...(includeData ? { days: Number(form.get('days')), end: form.get('end') } : {}),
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
    <div className="section-head"><h2>Add evidence</h2>
      {(kind === 'citations' || live) && <div className="segmented">
        <button type="button" aria-pressed={mode === 'file'} onClick={() => setMode('file')}>Import files</button>
        {live ? <button type="button" aria-pressed={mode === 'google'} onClick={() => setMode('google')}>Google OAuth</button> :
          <button type="button" aria-pressed={mode === 'manual'} onClick={() => setMode('manual')}>Record answers</button>}
      </div>}
    </div>
    <form className="form" onSubmit={submit}>
      {kind === 'inventory' && <FileInput name="inventory" text="URL inventory CSV"/>}
      {kind === 'vitals' && <FileInput name="report" text="Performance report JSON" json/>}
      {kind === 'search' && (mode === 'google' ? <>
        <p>Check read access to this exact property with Google. No tokens are saved. A check alone does not request traffic data.</p>
        <label className="field">Search Console property<input required name="property" maxLength={2048} defaultValue={`${new URL(site.url).origin}/`}/></label>
        <label className="check"><input type="checkbox" checked={includeData} onChange={e => setIncludeData(e.target.checked)}/>
          Also compare traffic and save a summary for the team. Up to 25,000 page rows per period.</label>
        {includeData && <>
          <label className="field">End date (PT, at least three days ago)<input required name="end" type="date"/></label>
          <label className="field">Compare consecutive windows<select name="days"><option value="7">7 days</option><option value="28">28 days</option></select></label>
        </>}
      </> : <>
        <div className="form-grid"><FileInput name="prior" text="Prior CSV"/><FileInput name="current" text="Current CSV"/>
          <FileInput name="receipts" text="Window receipts JSON" json/>
          <label className="field">Group by<select name="by">{['key', 'country', 'device', 'page', 'query'].map(key => <option key={key}>{key}</option>)}</select></label>
        </div>
        {!live && <p className="muted">Google OAuth requires a configured client, a public project and owner access.</p>}
      </>)}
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
      <div><button className="button primary" disabled={busy}><Upload/>{busy ? 'Working…' :
        mode === 'google' ? (includeData ? 'Continue to Google' : 'Check property access') : 'Analyze & save'}</button></div>
    </form>
  </section>
}

export function EvidenceView({ team, providers, verified, kind, id, siteId, refresh, start }: {
  team: Workspace; providers: Providers; verified: Session['verified']; kind: EvidenceKind; id?: number | undefined
  siteId?: number | undefined
  refresh: () => void; start: () => void
}) {
  const active = team.sites.filter(s => !s.archived)
  const [selected, setSelected] = useState(siteId ?? verified?.siteId ?? active[0]?.id)
  const current = team.evidence.find(item => item.id === id)
  const site = current ? team.sites.find(s => s.id === current.siteId) : active.find(s => s.id === selected)
  const saved = team.evidence.filter(item => item.kind === kind)
  if (!current && selected !== undefined && !site) return <Message text="This website is not active. Select another website from Site review."/>
  return <div className="stack">
    <div>
      {id && <button className="link back" onClick={() => go(team.id, kind)}><ArrowLeft/>Back to evidence</button>}
      <h1>{evidenceNames[kind]}</h1><p className="muted lead">{help[kind]}</p>
    </div>
    {!team.id ? <>
      <section className="card padded section-head"><div><h2>Example workspace</h2>
        <p className="muted">{kind === 'vitals' ? 'This example has no real-user performance data.' :
          'The results below come from a synthetic sample processed locally.'}</p></div>
        <button className="button primary" onClick={start}>Use my evidence <ArrowRight/></button>
      </section>
      {kind !== 'vitals' && <Results path={`/api/example/evidence/${kind}`}/>}
    </> : current && site ? <>
      <div className="meta"><span><CheckCircle2/>{shortUrl(site.url)}</span><span>{current.source}</span><span>{dateLabel(current.created)}</span>
        {!site.archived && <a className="link" href={`#${team.id}/review/${site.id}`}>Site review <ArrowRight/></a>}</div>
      <Results path={`${base(team.id)}/evidence/${current.id}`}/>
    </> : <>
      {team.role !== 'viewer' && (site ? <>
        <label className="field narrow">Website<select value={site.id} onChange={e => setSelected(Number(e.target.value))}>
          {active.map(s => <option key={s.id} value={s.id}>{shortUrl(s.url)}</option>)}</select></label>
        {verified?.siteId === site.id && <p role="status" className="hint">Google confirmed read access to {verified.property} at {dateLabel(verified.checked)}.
          No traffic imported. A comparison requires a new authorization.</p>}
        <ImportForm key={`${kind}-${site.id}`} kind={kind} team={team} site={site} providers={providers} refresh={refresh}/>
      </> : <div className="card empty"><p>Add a website or run the local example before attaching evidence.</p>
        <button className="button primary" onClick={start}><Plus/>New audit</button></div>)}
      <section className="card padded"><h2>Saved comparisons &amp; reports</h2>
        {!saved.length && <p className="muted">No saved reports for this workflow yet.</p>}
        {saved.map(entry => <button key={entry.id} className="saved-row" onClick={() => go(team.id, `evidence/${entry.id}`)}>
          <strong>{team.sites.find(s => s.id === entry.siteId)?.url}</strong><span>{entry.source}</span><span>{dateLabel(entry.created)}</span><ArrowRight size={16}/>
        </button>)}
      </section>
    </>}
  </div>
}
