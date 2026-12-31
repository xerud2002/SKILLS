import { useState } from 'react'
import { ArrowRight, Bell, Check } from 'lucide-react'
import type { AuditAlert, Run, Site, Workspace } from './contracts.ts'
import type { TrackedFix } from './insights.ts'
import { changeSummary, trendCsv } from './monitoring.ts'
import { base, dateLabel, DownloadFile, errorMessage, Message, Paged, post, shortUrl, useRemote } from './ui.tsx'

type MonitorProps = { team: Workspace; sites: Site[]; refresh: () => void; choose: (siteId: number) => void }

function Alerts({ team, sites, refresh, choose }: MonitorProps) {
  const [reviewed, setReviewed] = useState(false)
  const [saving, setSaving] = useState(0)
  const [error, setError] = useState('')
  const path = `${base(team.id)}/alerts`
  const open = sites.reduce((n, site) => n + (site.openAlerts ?? 0), 0)
  const { data, error: readError, refreshing } = useRemote<AuditAlert[]>(team.id ? path : null, open)
  const names = new Map(sites.map(site => [site.id, shortUrl(site.url)]))
  const visible = data?.filter(event => names.has(event.siteId) && Boolean(event.reviewed) === reviewed) ?? []
  async function acknowledge(id: number) {
    setSaving(id)
    setError('')
    try { await post(`${path}/${id}/review`) }
    catch (error) { setError(errorMessage(error)) }
    finally { setSaving(0); refresh() }
  }
  return <section className="card padded">
    <div className="section-head">
      <h2><Bell size={17}/> Alert center</h2>
      <div className="segmented">
        <button aria-pressed={!reviewed} onClick={() => setReviewed(false)}>Open ({open})</button>
        <button aria-pressed={reviewed} onClick={() => setReviewed(true)}>Reviewed</button>
      </div>
    </div>
    <p>All {sites.length} active websites &middot; {sites.filter(s => s.schedule !== 'off').length} scheduled.
      Alerts stay in this workspace. Reviewing one does not resolve a finding.</p>
    <Message text={readError || error}/>
    {!team.id ? <p className="hint">Sign in to keep a history of changes, incomplete audits and skipped checks.</p> :
      !readError && !visible.length && <p role="status" className="hint">{refreshing ? 'Reading alerts...' :
        `No ${reviewed ? 'reviewed' : 'open'} alerts. This does not mean all checks passed.`}</p>}
    <Paged rows={visible} key={String(reviewed)}>{event =>
      <article className="reading-note" key={event.id}>
        <div className="section-head">
          <strong>{names.get(event.siteId)}</strong><small>{dateLabel(event.created)}</small>
        </div>
        <p>{event.message}</p>
        <div className="actions">
          {event.runId !== null && <a className="link" href={`#${team.id}/report/${event.runId}`}>Audit #{event.runId} <ArrowRight/></a>}
          <button className="link" onClick={() => {
            choose(event.siteId)
            document.getElementById('trends')?.focus()
          }}>Website trends <ArrowRight/></button>
          {event.reviewed ? <small>Reviewed {dateLabel(event.reviewed)}</small> : team.role !== 'viewer' &&
            <button className="button" disabled={!!saving || refreshing} onClick={() => acknowledge(event.id)}>
              <Check/>{saving === event.id ? 'Saving...' : 'Mark reviewed'}</button>}
        </div>
      </article>}
    </Paged>
  </section>
}

const metrics = [['pages', 'URL records'], ['findings', 'Listed findings'], ['high', 'High priority']] as const
type CountedRun = Run & { pages: number; findings: number; high: number }

function Trends({ reports, teamId }: { reports: CountedRun[]; teamId: number }) {
  const last = reports.at(-1)!
  return <>
    <div className="trend-grid">
      {metrics.map(([key, label]) => {
        const max = Math.max(1, ...reports.map(r => r[key]))
        const step = 180 / reports.length
        const width = Math.min(24, step * .7)
        return <div className={`trend ${key}`} key={key}>
          <small>{label}</small><strong>{last[key]}</strong>
          <svg viewBox="0 0 180 48" aria-hidden="true" preserveAspectRatio="none">
            {reports.map((r, i) => {
              const height = r[key] * 46 / max
              return <rect key={r.id} x={step * (i + .5) - width / 2} y={48 - height} width={width} height={height} rx="1"/>
            })}
          </svg>
        </div>
      })}
    </div>
    <p className="muted">Latest totals and {reports.length} reports in audit order, oldest first. Each chart has its own scale.
      Failed, cancelled and pending runs are not zeroes. A different sample can change totals.</p>
    <p className="hint">{last.change ? changeSummary(last.change) :
      'No stored comparison for this audit. Use a second audit of the same address to detect changes.'}
      {' '}Only shared, checked HTML counts for finding changes. Missing pages do not prove repairs.</p>
    <div className="actions report-actions">
      <DownloadFile name={`sitefold-trends-${last.siteId}.csv`} text={trendCsv(reports)}>Export trends CSV</DownloadFile>
      <DownloadFile name="sitefold-monitoring.pdf" src={teamId ?
        `${base(teamId)}/audits/${last.id}/report.pdf` : '/api/example/report.pdf'}>Latest report PDF</DownloadFile>
    </div>
  </>
}

function Repairs({ team, site, run }: { team: Workspace; site: Site; run: Run }) {
  const { data, error } = useRemote<TrackedFix[]>(`${base(team.id)}/sites/${site.id}/fixes?runId=${run.id}`, site.tracked)
  const checks = data?.flatMap(row => row.retest ? [row.retest] : []) ?? []
  return <div className="reading-note">
    <h3>Tracked repairs</h3>
    <Message text={error}/>
    {data && <p>{data.length} tracked rules. {data.length - checks.length} awaiting a later audit.
      {checks.length > 0 && <> Original rule and URL pairs: {checks.reduce((n, c) => n + c.recurring.length, 0)} seen again,{' '}
        {checks.reduce((n, c) => n + c.notSeen.length, 0)} not seen,{' '}
        {checks.reduce((n, c) => n + c.unverified.length + c.unlisted, 0)} unverified.</>}</p>}
    <a className="link" href={`#${team.id}/review/${site.id}/fixes`}>Review task evidence <ArrowRight/></a>
  </div>
}

export function MonitorView({ site, ...props }: MonitorProps & { site: Site }) {
  const { team, sites, choose } = props
  const [limit, setLimit] = useState(12)
  const reports = team.runs.filter((r): r is CountedRun =>
    r.siteId === site.id && r.pages !== null && r.findings !== null && r.high !== null).slice(0, limit).reverse()
  const last = reports.at(-1)
  return <>
    <Alerts {...props}/>
    <section className="card padded" id="trends" tabIndex={-1}>
      <h2>Website trends</h2>
      <div className="form-grid trend-picker">
        <label className="field">Monitored website<select value={site.id} onChange={e => choose(Number(e.target.value))}>
          {sites.map(s => <option key={s.id} value={s.id}>{shortUrl(s.url)}</option>)}
        </select></label>
        <label className="field">Report window<select value={limit} onChange={e => setLimit(Number(e.target.value))}>
          {[12, 30, 90].map(n => <option value={n} key={n}>Last {n} reports</option>)}
        </select></label>
      </div>
      {!last ? <p>No report available for this website yet. Check Audit history for the latest attempt.</p> : <>
        <Trends reports={reports} teamId={team.id}/>
        <details className="reading-note"><summary>Report values and dates</summary>
          <table className="comparison-table"><thead><tr><th>Audit</th>{metrics.map(([key, label]) => <th key={key}>{label}</th>)}</tr></thead>
            <tbody>{reports.map(r => <tr key={r.id}>
              <th scope="row"><a className="link" href={`#${team.id}/report/${r.id}`}>#{r.id}</a>
                <small>{dateLabel(r.created)} / {r.source} / {r.state}</small></th>
              {metrics.map(([key]) => <td key={key}>{r[key]}</td>)}
            </tr>)}</tbody>
          </table>
        </details>
        {!!site.tracked && <Repairs team={team} site={site} run={last}/>}
      </>}
    </section>
  </>
}
