import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowRight, ChevronRight, ClipboardList } from 'lucide-react'
import { categories, googleSource, isExample } from './contracts.ts'
import type { Audit, PageTraffic, Run, Workspace } from './contracts.ts'
import { guidance, repairBrief } from './guidance.ts'
import { fixStages, trafficByFinding } from './insights.ts'
import type { Action, TrackedFix } from './insights.ts'
import { base, dateLabel, DownloadFile, errorMessage, Message, Paged, post, TrafficRows, useSiteEvidence } from './ui.tsx'

type QueueProps = {
  audit: Audit; team: Workspace; run: Run; items: Action[]; fixes: TrackedFix[] | null
  busy: boolean; refresh: () => void; inspect: (url: string) => void
  selection: { category: string; code: string }; ask: (code: string) => void; source: (code: string) => void
}

function Tracking({ team, run, refresh, busy, fix, item }: Pick<QueueProps, 'team' | 'run' | 'refresh' | 'busy'> & {
  fix: TrackedFix | undefined; item: Action
}) {
  const [stage, setStage] = useState<string>(fix?.stage ?? fixStages[0])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      await post(`${base(team.id)}/sites/${run.siteId}/fixes`, {
        runId: run.id, code: item.code, stage: stage || null, revision: fix?.revision ?? 0,
      })
      refresh()
    } catch (error) { setError(errorMessage(error)) }
    finally { setSaving(false) }
  }
  return <>
    <form className="member-form" onSubmit={submit}>
      <label className="field">Task stage<select value={stage} onChange={e => setStage(e.target.value)}>
        {fixStages.map(s => <option key={s}>{s}</option>)}
        {fix && <option value="">Stop tracking</option>}
      </select></label>
      <button className="button primary" disabled={busy || saving || stage === fix?.stage}>
        <ClipboardList/>{saving ? 'Saving...' : !stage ? 'Stop tracking' : fix ? 'Save stage' : 'Track fix'}
      </button>
    </form>
    {!stage && <p>Removes this task and its baseline from the queue. Audit history stays intact.</p>}
    {stage === 'Ready for retest' && stage !== fix?.stage &&
      <p>Only audits after #{run.id} will count for this retest. This does not start an audit.</p>}
    <Message text={error}/>
  </>
}

function recheckLabel(fix: TrackedFix) {
  const result = fix.retest
  return result ? `${result.recurring.length} seen again / ${result.notSeen.length} not seen / ${result.unverified.length + result.unlisted} unverified`
    : `Waiting for an audit after #${fix.afterId}`
}

function Retest({ team, run, fix }: { team: Workspace; run: Run; fix: TrackedFix }) {
  const result = fix.retest
  return <div className="hint retest">
    <b>Baseline: </b><a className="link" href={`#${team.id}/report/${fix.baselineId}`}>Audit #{fix.baselineId}</a>
    {' '}&middot; Affected URLs: {fix.item.count}
    <p role="status">{result && `Recheck #${run.id}: `}{recheckLabel(fix)}</p>
    {result && <>
      {([['Seen again', result.recurring], ['Not seen', result.notSeen], ['Unverified', result.unverified]] as const)
        .map(([label, urls]) => urls.length > 0 && <details key={label}><summary>{label} ({urls.length})</summary>
          <Paged rows={urls}>{url => <p key={url}>{url}</p>}</Paged></details>)}
      {result.unlisted > 0 && <p>{result.unlisted} other affected records were not named by the original analysis. Check the full inventory.</p>}
      <p>Only original URLs count here. Unavailable or incomparable checks stay unverified. A missing finding is not proof of a repair.</p>
    </>}
  </div>
}

function FindingTraffic({ audit, rows, count, inspect }: Pick<QueueProps, 'audit' | 'inspect'> & {
  rows: PageTraffic[]; count: number
}) {
  if (!rows.length) return <p className="hint">No listed affected page matched both windows. Traffic change is unknown.</p>
  function totals(metric: 'clicks' | 'impressions') {
    const prior = rows.reduce((sum, row) => sum + row.prior[metric], 0)
    const current = rows.reduce((sum, row) => sum + row.current[metric], 0)
    return `${prior} to ${current} (${current > prior ? '+' : ''}${current - prior})`
  }
  return <div className="hint">
    <b>Search Console: {rows.length} of {count} affected URLs matched both windows.</b>
    <p>Clicks: {totals('clicks')}. Impressions: {totals('impressions')}.{rows.length < count && ' Other URLs are unknown.'}</p>
    <TrafficRows audit={audit} rows={rows} inspect={inspect}/>
  </div>
}

export function FixQueue({ audit, team, run, items, fixes, busy, refresh, inspect, selection, ask, source }: QueueProps) {
  const [category, setCategory] = useState(selection.category)
  const [stage, setStage] = useState('')
  const search = useSiteEvidence(team, run.siteId, 'search', googleSource)
  const result = search.data?.kind === 'search' ? search.data.result : undefined
  const traffic = useMemo(() => trafficByFinding(audit, run.id, result?.linked), [audit, run.id, result])
  const current = new Set(items.map(item => item.code))
  const tracked = new Map(fixes?.map(f => [f.item.code, f]))
  const earlier = fixes?.filter(f => !current.has(f.item.code)).map(f => f.item) ?? []
  const visible = [...items, ...earlier].filter(item => {
    if (category && item.category !== category) return false
    const fix = tracked.get(item.code)
    return !fixes || !stage || (stage === 'Tracked' ? !!fix : stage === 'Untracked' ? !fix : fix?.stage === stage)
  })
  return <div className="stack">
    <section className="card padded">
      <div className="section-head">
        <h2>Fix queue <span className="counter">{items.length} current</span></h2>
        {items.length > 0 && <DownloadFile name="website-repair-brief.txt" text={repairBrief(audit, items)}>Download repair brief</DownloadFile>}
      </div>
      <p>Priority first, then affected URLs. Owners and effort are estimates. The brief covers all current actions, not earlier tasks.</p>
      <p className="muted">{!team.id ? 'Create a workspace and run an audit to track fixes.' :
        !fixes ? 'Current actions are read-only while task tracking is unavailable.' :
        team.role === 'viewer' ? 'View only. An editor or owner can update tasks.' :
        'Track a rule across audits. Choose Ready for retest after making an approved change, then run another audit.'}
        {' '}Task stages do not change a website or certify a fix.</p>
      {!isExample(audit.url) && <div className="hint">
        <Message text={search.error}/>
        {result && search.saved ? <>
          <a className="link" href={`#${team.id}/evidence/${search.saved.id}`}>Search Console &middot; Saved {dateLabel(search.saved.created)} <ArrowRight/></a>
          {traffic ? <>
            <p>{result.dates.prior.join(' to ')} vs. {result.dates.current.join(' to ')} (PT). Matched pages only, audit #{run.id}.
              Rules can overlap. Do not add their totals. A change in traffic does not prove a cause.</p>
            {(result.quality.prior.at_row_limit || result.quality.current.at_row_limit) && <p>Google row limit reached. Coverage is incomplete or uncertain.</p>}
          </> : <p>The saved comparison is not linked to audit #{run.id}. Its counts are not applied to these findings.</p>}
        </> : !search.error && <p>{search.path ? 'Reading Search Console...' : 'No Google comparison for this website. Traffic impact is unknown.'}</p>}
        {team.role === 'owner' && <a className="link" href={`#${team.id}/search/${run.siteId}`}>Compare search traffic <ArrowRight/></a>}
      </div>}
      <div className="form-grid">
        <label className="field">Discipline<select value={category} onChange={e => setCategory(e.target.value)}>
          <option value="">All disciplines</option>{categories.map(c => <option key={c}>{c}</option>)}
        </select></label>
        {fixes && <label className="field">Show tasks<select value={stage} onChange={e => setStage(e.target.value)}>
          <option value="">All actions</option>{['Tracked', 'Untracked', ...fixStages].map(s => <option key={s}>{s}</option>)}
        </select></label>}
      </div>
    </section>
    {!visible.length && <p className="hint">No actions in this selection. Unavailable checks are not passes.</p>}
    <div className="fix-list">
      {visible.map(item => {
        const fix = tracked.get(item.code)
        const guide = guidance(item)
        const present = current.has(item.code)
        return <details key={item.code} className="card fix" open={selection.code === item.code}>
          <summary>
            <span className={`badge ${item.severity}`}><i/>{item.severity}</span>
            <span><strong>{item.title}</strong><small>{present ? `Affected URLs: ${item.count}` : 'Earlier audit only'} &middot; {item.owner}</small>
              {fix && <small>{recheckLabel(fix)}</small>}</span>
            <span className={fix ? 'demo-tag' : 'counter'}>{fix?.stage ?? (fixes ? 'Untracked' : 'Preview')}</span><ChevronRight className="chevron" size={17}/>
          </summary>
          <div className="fix-body">
            <p className="muted">{item.code} &middot; Effort: {item.effort} &middot; {guide.confidence}</p>
            <p><b>First example:</b> {item.evidence}</p>
            <div className="actions">{item.samples.map(url => present ?
              <button className="link path-link" key={url} onClick={() => inspect(url)}>{new URL(url).pathname} <ArrowRight/></button> :
              <small key={url}>{url}</small>)}</div>
            {present && traffic && <FindingTraffic key={search.saved?.id} audit={audit} rows={traffic.get(item.code) ?? []} count={item.count} inspect={inspect}/>}
            <p><b>Why it matters:</b> {guide.why}</p>
            <p><b>Proposed change:</b> {item.fix}</p>
            <p><b>Implementation:</b> {guide.change}</p>
            {guide.pattern && <><h3>HTML example</h3>
              <p>Adapt to the actual template. Replace placeholders and preserve existing attributes and behavior.</p>
              <pre className="code-preview"><code>{guide.pattern}</code></pre>
            </>}
            <p><b>Verify:</b> {item.verify}</p><p><b>Rollback:</b> {guide.rollback}</p>
            {present && <div className="actions">
              <button className="link" onClick={() => ask(item.code)}>Ask about this finding <ArrowRight/></button>
              <button className="link" onClick={() => source(item.code)}>Review source <ArrowRight/></button>
            </div>}
            {fix && <Retest fix={fix} team={team} run={run}/>}
            {fixes && team.role !== 'viewer' && <Tracking key={fix?.revision ?? 0} team={team} run={run}
              refresh={refresh} busy={busy} fix={fix} item={item}/>}
          </div>
        </details>
      })}
    </div>
  </div>
}
