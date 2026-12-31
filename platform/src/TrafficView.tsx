import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowRight, Moon, Plus, Sun } from 'lucide-react'
import { evidenceNames, isExample, latestGoogleEnd } from './contracts.ts'
import type { EvidenceItem, Providers, Site, Workspace } from './contracts.ts'
import { checkTrafficEnd, countsTemplate, fileSources, profileMetrics, readCounts, trafficNames, validTimeZone, windowsFor } from './traffic.ts'
import type { BusinessReport, Period } from './traffic.ts'
import { Indicators, rangeLabel, SavedTraffic } from './TrafficDetails.tsx'
import { base, dateLabel, DownloadFile, errorMessage, go, Loading, Message, post, useRemote } from './ui.tsx'

type Context = { team: Workspace; site: Site; providers: Providers; refresh: () => void }
type Props = Omit<Context, 'site'> & {
  siteId: number | undefined; entry: EvidenceItem | undefined; preview: string | undefined; business: boolean
}
const methods = ['ga4', 'bing', 'business', 'firestore', 'realtime', 'file'] as const
type Method = typeof methods[number]
const methodNames = { ...trafficNames, file: 'Aggregate CSV' }
const methodHelp = {
  ga4: 'All paths and protocols on this hostname. Five GA4 queries per period: totals, session sources, selected events, dates and devices. Use the same property for Firebase web analytics.',
  bing: 'The whole verified origin, not just this path. Bing can return more dates; only selected daily clicks and impressions are kept.',
  business: 'The verified location must list this hostname. Sitefold checks it and reads daily performance. Only you see the temporary result. No team history or export.',
  firestore: 'Reads one precomputed aggregate document per period, never individual orders or users. Only the configured reporting identity is used.',
  realtime: 'Reads one precomputed aggregate node per period, never individual orders or users. Only the configured reporting identity is used.',
  file: 'Download the blank template for your source. Use whole counts only. Leave unknown values blank. Never select a raw export or personal records.',
}
const fileOptions = [...fileSources, 'business'] as const

function ReportForm({ team, site, providers, refresh, business }: Context & { business: boolean }) {
  const setup = team.trafficSetup
  const configured = {
    ga4: providers.search, business: providers.search, bing: setup?.bing,
    firestore: setup?.firebase.some(f => f.siteId === site.id && f.engine === 'firestore'),
    realtime: setup?.firebase.some(f => f.siteId === site.id && f.engine === 'realtime'),
    file: true,
  }
  const [method, setMethod] = useState<Method>(business ? 'business' : methods.find(key => configured[key]) ?? 'file')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [source, setSource] = useState<typeof fileOptions[number]>()
  const [review, setReview] = useState<{ csv: string; timeZone: string } & ReturnType<typeof readCounts>>()
  const [period, setPeriod] = useState<Period>({ days: 7, compare: false, end: latestGoogleEnd() })
  const [identifier, setIdentifier] = useState('')
  const latest = latestGoogleEnd()
  const { end, days, compare } = period
  const dates = /^\d{4}-\d{2}-\d{2}$/.test(end) && end >= '2000-01-01' && end <= latest ? windowsFor(period) : null
  const file = method === 'file'
  const localOnly = file && source === 'business'
  const profile = method === 'business'
  const firebase = method === 'firestore' || method === 'realtime'
  const target = new URL(site.url)
  const path = `${base(team.id)}/sites/${site.id}`
  function resetReview() {
    setReview(undefined)
    setError('')
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const authorized = form.has('authorized')
    setError('')
    setBusy(true)
    try {
      checkTrafficEnd(end)
      if (file && !review) {
        const selected = form.get('counts')
        const timeZone = String(form.get('zone'))
        if (!source || !(selected instanceof File) || !selected.size || selected.size > 8192) {
          throw new Error('Choose a source and a completed CSV template up to 8 KiB.')
        }
        if (!validTimeZone(timeZone)) throw new Error('Use the reporting time zone, for example Europe/Bucharest or UTC.')
        const csv = await selected.text()
        setReview({ csv, timeZone, ...readCounts(csv, localOnly, period) })
        setBusy(false)
        return
      }
      if (localOnly) throw new Error('Business Profile counts are for local preview only.')
      if (file || firebase) {
        const body = file ? { source, csv: review?.csv, timeZone: review?.timeZone } : { engine: method }
        const result = await post<{ id: number }>(`${path}/${file ? 'traffic' : 'firebase'}`, { ...body, ...period, authorized })
        refresh()
        go(team.id, `evidence/${result.id}`)
        return
      }
      const body = profile ? { kind: 'business', locationId: identifier, days, end, manageConsent: form.has('manageConsent') } :
        method === 'ga4' ? { kind: 'acquisition', propertyId: identifier, ...period } : period
      const { url } = await post<{ url: string }>(`${path}/${method === 'bing' ? 'bing' : 'google'}`, { ...body, authorized })
      location.assign(url)
    } catch (error) {
      setError(errorMessage(error))
      setBusy(false)
    }
  }
  return <form onSubmit={submit} className="form" aria-busy={busy}>
    <fieldset className="stack" disabled={busy} onChange={resetReview}>
      <legend>Report settings</legend>
      <div className="form-grid">
        <label className="field">Data source<select value={method} onChange={event => {
          const next = methods.find(m => m === event.target.value)
          if (next) {
            setMethod(next)
            setIdentifier('')
            setSource(undefined)
            if (next === 'business') setPeriod({ ...period, compare: false })
          }
        }}>
          {methods.map(m => <option value={m} key={m}>{methodNames[m]}{!configured[m] && ' (setup needed)'}</option>)}
        </select></label>
        {file ? <label className="field">File source<select required value={source ?? ''}
          onChange={event => setSource(fileOptions.find(key => key === event.target.value))}>
          <option value="">Choose a source</option>
          {fileOptions.map(key => <option key={key} value={key}>{trafficNames[key]}{key === 'business' && ' (preview only)'}</option>)}
        </select></label> : configured[method] && (profile || method === 'ga4') &&
          <label className="field">{profile ? 'Business Profile location ID' : 'GA4 property ID'}
            <input required value={identifier} onChange={event => setIdentifier(event.target.value)} inputMode="numeric"
              pattern="[1-9][0-9]{0,19}" maxLength={20} autoComplete="off" placeholder={profile ? 'Numeric location ID' : 'Numeric ID, not G-...'}/>
          </label>}
      </div>
      <div>
        <b>{method === 'bing' ? target.origin + '/' : firebase || file ? site.url : target.hostname}</b>
        <p>{methodHelp[method]}</p>
        {profile && <p className="hint">Google requires business.manage, a permission that can change listings. Sitefold uses GET only.
          Without this permission choose Aggregate CSV and Business Profile for a local preview.</p>}
      </div>
      {!configured[method] ? <p className="hint">Settings missing for this website. No provider request was made.{' '}
        <a className="link" href={`#${team.id}/connections/${site.id}`}>Set up {methodNames[method]} <ArrowRight/></a></p> : <>
        <div className="form-grid">
          <label className="field">Report end date<input type="date" required min="2000-01-01" max={latest} value={end}
            onChange={e => setPeriod({ ...period, end: e.target.value })}/></label>
          <label className="field">Period<select value={days} onChange={e => setPeriod({ ...period, days: e.target.value === '28' ? 28 : 7 })}>
            <option value="7">7 days</option><option value="28">28 days</option>
          </select></label>
        </div>
        {!profile && <label className="check"><input type="checkbox" checked={compare}
          onChange={e => setPeriod({ ...period, compare: e.target.checked })}/>Compare with the preceding {days} days</label>}
        <div className="hint" role="status">{dates ? <>
            Current: <b>{rangeLabel(dates.current)}</b>{dates.prior && <> / Previous: <b>{rangeLabel(dates.prior)}</b></>}.
          </> : 'Choose a valid reporting period.'} Use the source calendar. End dates exclude the latest three days (Pacific time).</div>
        {file && <>
          <div className="actions">
            <DownloadFile text={countsTemplate(localOnly)} name={`sitefold-${localOnly ? 'profile' : 'counts'}.csv`}>Blank CSV template</DownloadFile>
            <small>metric,current,previous &middot; UTF-8 &middot; 8 KiB maximum</small>
          </div>
          <div className="form-grid" key={source}>
            <label className="field">Reporting time zone<input required name="zone" maxLength={80} autoComplete="off" placeholder="Europe/Bucharest"/></label>
            <label className="field">Aggregate counts CSV<input required name="counts" type="file" accept=".csv,text/csv"/></label>
          </div>
          {localOnly && <p className="hint">Only independently prepared counts. Do not import API output. No upload, team history or report download.</p>}
        </>}
      </>}
    </fieldset>
    {file && review && source && <section>
      <h3>Local preview / {trafficNames[source]} / {review.timeZone}</h3>
      <Indicators current={review.current} prior={review.prior}/>
      {localOnly && <button type="button" className="button" onClick={() => { resetReview(); setSource(undefined) }}>Discard preview</button>}
    </section>}
    <Message text={error}/>
    {configured[method] && !(review && localOnly) && <>
      {(!file || review) && <div className="stack" key={`${method}-${identifier}-${end}-${days}-${compare}`}>
        {profile && <label className="check"><input name="manageConsent" required type="checkbox" disabled={busy}/>
          I understand that business.manage can edit this listing. I approve this scope for one read.</label>}
        <label className="check"><input name="authorized" required type="checkbox" disabled={busy}/>
          {profile ? 'I manage this location and authorize the website check and temporary daily preview.' : file ?
            'I confirm the website, source, dates, time zone and matching definitions. Save these aggregate counts for my workspace.' :
            firebase ? 'I authorize these reporting reads, any database charges and saving the aggregate results for my workspace.' :
              'I authorize this read, provider quota use and saving the aggregate results for my workspace.'}</label>
      </div>}
      <div className="actions"><button className="button primary" disabled={busy || !dates}>
        {busy ? 'Working...' : file ? review ? 'Save aggregate report' : 'Check counts locally' :
          firebase ? 'Read Firebase report' : method === 'bing' ? 'Continue to Bing' : 'Continue to Google'}<ArrowRight/>
      </button>
        {!file && !firebase && <small>One-time authorization. No tokens retained.</small>}
      </div>
    </>}
  </form>
}

function BusinessPreview({ path, close }: { path: string; close: () => void }) {
  const { data, error } = useRemote<BusinessReport>(path)
  const metrics = Object.keys(profileMetrics) as (keyof typeof profileMetrics)[]
  return <section className="card padded">
    <div className="section-head"><h2>Business Profile / private preview</h2>
      <button className="button" onClick={close}>Discard preview</button></div>
    {error ? <Message text={error}/> : !data ? <Loading text="Opening temporary report"/> : <>
      <p>{data.host} &middot; {rangeLabel(data)} &middot; Google reporting dates</p>
      <p className="hint">Only in this view for five minutes. Leaving discards the report. Call clicks do not confirm calls.
        A missing date or metric is unknown, not zero.</p>
      <div className="table-wrap business-values" tabIndex={0} role="region" aria-label="Daily Business Profile measurements">
        <table><thead><tr><th>Date</th>{metrics.map(key => <th key={key}>{profileMetrics[key]}</th>)}</tr></thead>
          <tbody>{data.rows.map(row => <tr key={row.date}><th scope="row">{row.date}</th>
            {metrics.map(key => <td key={key}>{row.metrics[key] ?? 'Unknown'}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </>}
  </section>
}

function PrivateReport({ team, site, preview }: { team: Workspace; site: Site; preview: string }) {
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    const discard = () => setExpired(true)
    const timer = setTimeout(discard, 300_000)
    window.addEventListener('pagehide', discard)
    return () => { clearTimeout(timer); window.removeEventListener('pagehide', discard) }
  }, [])
  const home = `traffic/${site.id}`
  if (team.role !== 'owner' || site.archived || expired || !/^[0-9a-f-]{36}$/.test(preview)) {
    return <div className="hint">Preview expired or unavailable. <a className="link" href={`#${team.id}/${home}`}>Back to reports</a></div>
  }
  return <BusinessPreview path={`${base(team.id)}/sites/${site.id}/business-preview/${preview}`} close={() => go(team.id, home)}/>
}

export default function TrafficView({ team, siteId, entry, providers, refresh, preview, business }: Props) {
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const sites = team.sites.filter(s => !isExample(s.url))
  const site = siteId === undefined ? sites.find(s => !s.archived) ?? sites[0] : sites.find(s => s.id === siteId)
  const history = team.evidence.filter(item => item.kind === 'traffic' && item.siteId === site?.id)
  const chosen = entry ?? history[0]
  const audit = team.runs.find(run => run.siteId === site?.id && run.findings !== null)
  return <div className={`traffic stack${dark ? ' dark' : ''}`}>
    <div className="heading">
      <div><h1>{evidenceNames.traffic}</h1>
        <p className="lead muted">One source per report. The same visit or sale can appear in several systems. Never add their totals.</p></div>
      <button type="button" className="button" aria-pressed={dark} onClick={() => setDark(!dark)}>
        {dark ? <Sun/> : <Moon/>}Dark dashboard</button>
    </div>
    {!site ? <section className="card empty">
      <h2>{siteId ? 'Website unavailable' : 'Save a website first'}</h2>
      <p>Use a real website. Saving it does not start an audit or contact a provider.</p>
      <a className="button primary" href={`/#${team.id}/connections`}>Connections <ArrowRight/></a>
    </section> : preview ? <PrivateReport key={preview} team={team} site={site} preview={preview}/> : <>
      <section className="card padded">
        <div className="form-grid">
          <label className="field">Website<select value={site.id} onChange={e => go(team.id, `traffic/${e.target.value}`)}>
            {sites.map(s => <option value={s.id} key={s.id}>{s.url}{s.archived && ' (archived)'}</option>)}</select></label>
          <label className="field">Saved reports ({history.length})
            <select disabled={!chosen} value={chosen?.id ?? ''} onChange={e => go(team.id, `evidence/${e.target.value}`)}>
              {!chosen && <option value="">No traffic reports yet</option>}
              {history.map(item => <option value={item.id} key={item.id}>#{item.id} / {item.source} / {dateLabel(item.created)}</option>)}
            </select>
          </label>
        </div>
        {!site.archived && <div className="actions report-actions">
          <a className="link" href={`#${team.id}/connections/${site.id}`}>Source setup <ArrowRight/></a>
          <a className="link" href={`#${team.id}/search/${site.id}`}>Google search clicks <ArrowRight/></a>
          <a className="link" href={`#${team.id}/citations/${site.id}`}>Answer citations <ArrowRight/></a>
          <a className="link" href={`#${team.id}/review/${site.id}`}>Site review <ArrowRight/></a>
          {audit && <a className="link" href={`#${team.id}/review/${site.id}/growth`}>Growth lab <ArrowRight/></a>}
        </div>}
      </section>
      {site.archived ? <p className="hint">Archived website. Previous reports are still available.</p> :
        team.role !== 'owner' ? <p className="hint">Only the workspace owner can import reports or authorize provider access.</p> :
          <details className="card padded" open={!chosen || business} key={`${site.id}-${chosen?.id}-${business}`}>
            <summary><Plus size={17}/> New traffic report</summary>
            {!chosen && <p>No traffic measurements saved. Choose a provider or check your own aggregate file below.</p>}
            <ReportForm team={team} site={site} refresh={refresh} providers={providers} business={business}/>
          </details>}
      {chosen && <SavedTraffic key={chosen.id} teamId={team.id} entry={chosen} site={site}/>}
    </>}
  </div>
}
