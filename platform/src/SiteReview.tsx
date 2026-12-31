import { lazy, Suspense, useMemo, useState } from 'react'
import { ArrowRight, CalendarClock, ChevronRight, Clock3, Globe, Plus, RefreshCw } from 'lucide-react'
import { evidenceNames, hasExampleEvidence, isExample, pendingRun } from './contracts.ts'
import type { Audit, Evidence, EvidenceKind, FieldData, Run, Workspace } from './contracts.ts'
import { AskSitefold } from './AskSitefold.tsx'
import { FixQueue } from './FixQueue.tsx'
import { actionPlan, expertChecks, journeySignals } from './insights.ts'
import type { Action, TrackedFix } from './insights.ts'
import { auditChange } from './monitoring.ts'
import { GoalChoices, GrowthLab, PageTools } from './ReviewTools.tsx'
import type { Goal } from './ReviewTools.tsx'
import { seoReading } from './seo.ts'
import { Specialists } from './Specialists.tsx'
import { base, categoryIcons, dateLabel, go, Loading, Message, shortUrl, Status, useRemote, useSiteEvidence } from './ui.tsx'

const SourceReview = lazy(() => import('./SourceReview.tsx'))
const sections = {
  overview: 'Overview', fixes: 'Fix queue', experts: 'Specialists', growth: 'Growth lab', pages: 'Page tools',
  ask: 'Ask Sitefold', source: 'Source review',
}
const evidenceKinds = ['inventory', 'search', 'inspection', 'analytics', 'traffic', 'seo', 'citations', 'vitals'] as const
const fieldLine = (field: FieldData) => `LCP ${field.lcpMs === null ? 'unknown' : `${field.lcpMs} ms`} / INP ${field.inpMs === null ?
  'unknown' : `${field.inpMs} ms`} / CLS ${field.cls ?? 'unknown'}`

function EvidenceReading({ data, audit }: { data: Evidence; audit: Audit | undefined }) {
  if (data.kind === 'inventory') {
    const { matched, mismatched, unobserved } = data.result.coverage.expected_target
    return <>
      <strong>{matched + mismatched + unobserved ? `${matched} matched / ${mismatched} mismatched / ${unobserved} unobserved` : 'No approved target map'}</strong>
      <p>{data.result.records} supplied URL records. Check inventory scope, first hops and final destinations against owner intent.</p>
    </>
  }
  if (data.kind === 'search') {
    const { dates, totals, bridge, quality } = data.result
    return <>
      <strong>{totals.prior.clicks} to {totals.current.clicks} observed clicks</strong>
      <p>{totals.prior.impressions} to {totals.current.impressions} impressions.</p>
      {data.result.originOnly && <p>Web search for this origin within the selected property, not just the audited pages.</p>}
      <p>{dates.prior.join(' to ')} vs. {dates.current.join(' to ')} (PT)</p>
      <p>{bridge.matched_keys ? `Matched gains +${bridge.matched_gains}, losses ${bridge.matched_losses}.` : 'No shared keys.'}
        {' '}{quality.prior.at_row_limit || quality.current.at_row_limit ? 'Row limit reached. Check coverage first.' :
          'Check coverage and device mix before attributing a change.'}</p>
    </>
  }
  if (data.kind === 'analytics') {
    const { host, start, end, timeZone, activeUsers, sessions, keyEvents, warnings } = data.result
    return <>
      <strong>{sessions} sessions / {activeUsers} active users</strong>
      <p>{host} across all paths and protocols &middot; {start} to {end} ({timeZone})</p>
      <p>{keyEvents} key events. Check event definitions and consent before interpreting these as business outcomes.</p>
      {warnings.map(warning => <p className="hint" key={warning}>{warning}</p>)}
    </>
  }
  if (data.kind === 'seo') {
    return <>
      <strong>{seoReading(data.result)}</strong>
      <p>DataForSEO / {data.result.target}. External research, not measured visits, conversions or Google indexing.</p>
    </>
  }
  if (data.kind === 'traffic') {
    const { current, timeZone, warnings } = data.result
    const { sessions, clicks, clickEvents, keyEvents, conversions, leads, purchases } = current.metrics
    const figures = [sessions !== undefined && `${sessions} sessions`, clicks !== undefined && `${clicks} clicks`,
      clickEvents !== undefined && `${clickEvents} click events`, keyEvents !== undefined && `${keyEvents} key events`,
      conversions !== undefined && `${conversions} conversions`, leads !== undefined && `${leads} leads`,
      purchases !== undefined && `${purchases} purchases`].filter(Boolean)
    return <>
      <strong>{figures.join(' / ') || 'Open report for measured counts'}</strong>
      <p>{current.start} to {current.end} ({timeZone}). {current.incomplete ? 'Partial coverage.' : ''}
        {' '}One source only. Do not add overlapping conversions.</p>
      {warnings.length > 0 && <p className="hint">{warnings[0]}</p>}
    </>
  }
  if (data.kind === 'inspection') {
    const result = data.result
    const page = audit?.pages.find(p => p.url === result.url)
    const canonical = result.googleCanonical
    return <>
      <strong>{result.verdict} / {result.coverage ?? 'Coverage not reported'}</strong>
      <p>{result.url}</p>
      <p>Last Google crawl: {result.lastCrawl ? dateLabel(result.lastCrawl) : 'not reported'}. Google canonical: {canonical ?? 'not reported'}</p>
      {audit && page ? <>
        <p>Audit {dateLabel(audit.captured)}: HTTP {page.status ?? 'unknown'}, noindex: {page.noindex}. Source canonical: {page.canonical ?? 'not observed'}</p>
        {canonical && URL.canParse(canonical) && page.canonical && canonical !== page.canonical &&
          <p className="hint">Canonicals differ. Check the intended destination and capture dates before changing the template.</p>}
        {result.lastCrawl && Date.parse(result.lastCrawl) < Date.parse(audit.captured) &&
          <p>Google crawled before this audit. Its observation may predate your change.</p>}
      </> : <p>No matching URL in the latest audit.</p>}
      <p>Stored index observation only. Check for intentional exclusions.</p>
    </>
  }
  if (data.kind === 'citations') {
    const { groups, runs, comparison } = data.result
    return <>
      <strong>{runs} logged answers &middot; {groups.length} cohorts</strong>
      {groups.slice(0, 2).map(group => <p key={`${group.engine}:${group.date}:${group.market}`}>
        {group.engine} / {group.market} / {group.date}: {group.assessed ? `${group.cited}/${group.assessed} cited` : 'not assessed'}, {group.excluded} excluded
      </p>)}
      <p>Supplied labels only. {comparison ? `${comparison.shared_prompts} shared prompts.` : 'Compare like prompts, not total links.'}</p>
    </>
  }
  const { field, lab } = data.result
  return field ? <><strong>CrUX p75 &middot; {field.device}</strong><p>{field.period}</p><p>{fieldLine(field)}</p></> :
    lab ? <><strong>Lab &middot; {lab.device} &middot; {lab.performance ?? 'Score unavailable'}</strong>
      <p>{dateLabel(lab.measured)}. A lab report does not measure real-user Core Web Vitals.</p></> : <p>Measurements unavailable.</p>
}

function EvidenceCard({ team, siteId, kind, audit }: { team: Workspace; siteId: number; kind: EvidenceKind; audit: Audit | undefined }) {
  const { data, error, path, saved } = useSiteEvidence(team, siteId, kind)
  const name = evidenceNames[kind]
  const add = `#${team.id}/${kind}/${siteId}`
  const ownerOnly = kind === 'inspection' || kind === 'analytics' || kind === 'traffic' || kind === 'seo'
  const editable = team.id > 0 && team.role !== 'viewer' && (!ownerOnly || team.role === 'owner')
  return <div className="feed">
    <h3>{name}{kind === 'inspection' && ' / single URL'}</h3>
    {saved && <small>{saved.source} &middot; Saved {dateLabel(saved.created)}</small>}
    {error ? <Message text={error}/> : data ? <EvidenceReading data={data} audit={audit}/> : path ?
      <p role="status">Reading evidence...</p> : <p>No {kind === 'inspection' ? 'single URL' : name} evidence attached. This is not a zero result.</p>}
    <div className="actions">
      {kind === 'inspection' && <a className="link" href={`#${team.id}/indexing/${siteId}`}>Index history ({team.sites.find(s => s.id === siteId)?.indexReports ?? 0}) <ArrowRight/></a>}
      {(saved || (!team.id && hasExampleEvidence(kind))) && <a className="link" href={saved ? `#${team.id}/evidence/${saved.id}` : add}>Open {name} <ArrowRight/></a>}
      {editable && <a className="link" href={add}>Add {name} evidence <ArrowRight/></a>}
    </div>
  </div>
}

function LinkedEvidence({ team, siteId, audit }: { team: Workspace; siteId: number; audit?: Audit }) {
  const example = isExample(team.sites.find(s => s.id === siteId)!.url)
  return <section className="card padded">
    <div className="section-head"><h2>Specialist evidence</h2>
      {!example && <a className="link" href={`#${team.id}/connections/${siteId}`}>Data sources <ArrowRight/></a>}
    </div>
    <p className="muted">{team.id ? 'Most recently saved report per workflow for this website. Check its scope and dates separately from the audit.' :
      'Independent synthetic examples processed by the local specialists. They do not describe actual traffic.'}</p>
    <div className="feed-grid">{evidenceKinds.filter(kind => !example || hasExampleEvidence(kind) || kind === 'vitals')
      .map(kind => <EvidenceCard key={kind} kind={kind} team={team} siteId={siteId} audit={audit}/>)}</div>
  </section>
}

function Snapshot({ audit, run, previous, team, items, tracked, open }: {
  audit: Audit; run: Run; previous: Run | undefined; team: Workspace; items: Action[]; tracked: number | null; open: (code: string) => void
}) {
  const saved = run.change?.previous === previous?.id ? run.change : undefined
  const { data, error } = useRemote<Audit>(previous && !saved ? `${base(team.id)}/audits/${previous.id}` : null)
  const change = saved ?? (data && previous ? auditChange(previous.id, data, audit) : null)
  const first = items[0]
  return <div className="split review-snapshot">
    <section className="card padded next-step">
      <div className="section-head"><span>First priority</span>{first && <span className={`badge ${first.severity}`}><i/>{first.severity}</span>}</div>
      <h2>{first?.title ?? 'No listed findings'}</h2>
      {first && <p className="trace">{first.evidence.length > 180 ? `${first.evidence.slice(0, 180)}...` : first.evidence}</p>}
      <p>{first ? first.fix : 'Check sample coverage and any missing measurements before drawing conclusions.'}</p>
      {first && <div className="section-head">
        <span>{first.owner} &middot; {first.count} {first.count === 1 ? 'URL' : 'URLs'}</span>
        <button className="button" onClick={() => open(first.code)}>Review fix <ArrowRight/></button>
      </div>}
    </section>
    <section className="card padded">
      <h2>Latest audit</h2>
      <dl className="review-metrics">
        <div><dt>HTML / URLs</dt><dd>{audit.pages.filter(p => p.html).length}/{audit.pages.length}</dd></div>
        <div><dt>High priority</dt><dd>{items.filter(a => a.severity === 'High').length}</dd></div>
        <div><dt>Actions</dt><dd>{items.length}</dd></div>
        <div><dt>Tracked</dt><dd>{tracked ?? '-'}</dd></div>
      </dl>
      {error ? <Message text={error}/> : previous ? <>
        <a className="link" href={`#${team.id}/report/${previous.id}`}>Previous audit #{previous.id} &middot; {dateLabel(previous.created)}</a>
        {change && <p>{change.comparable ? `Shared HTML pages checked: ${change.comparable}. New findings: ${change.added}. Not seen again: ${change.notSeen}.` :
          'No shared, fully checked HTML pages. Source change is unknown.'} HTTP status changes: {change.responses}.</p>}
      </> : <p>Run another authorized audit of the same starting URL to compare shared pages.</p>}
      <p className="muted">Sample only. Counts can overlap. Changes are not verified fixes.</p>
    </section>
  </div>
}

function ExpertChecks({ audit, items, filter }: { audit: Audit; items: Action[]; filter: (category: string) => void }) {
  const { field, lab } = audit.vitals
  const offline = audit.browser?.lab
  return <section className="card padded">
    <div className="section-head">
      <h2>Expert checks</h2>
      <button className="link" onClick={() => filter('')}>All actions <ArrowRight/></button>
    </div>
    <p className="muted">One measure per discipline. Each denominator includes only eligible pages. Private code, databases and business outcomes are not visible here.</p>
    <div className="expert-grid">{expertChecks(audit).map(check => {
      const Icon = categoryIcons[check.category]
      const count = items.filter(item => item.category === check.category).length
      return <div key={check.category}>
        <h3><Icon size={18}/>{check.title}</h3>
        <strong>{check.result}</strong><small>{check.measure}</small>
        <p>{check.next}</p>
        {count > 0 && <button className="link" onClick={() => filter(check.category)}>
          {count} {check.category} {count === 1 ? 'action' : 'actions'} <ChevronRight/></button>}
      </div>
    })}</div>
    <div className="hint measurements">
      <p><b>Starting URL &middot; CrUX p75:</b> {field ? `${field.device} / ${field.period} / ${fieldLine(field)}` : 'No field data in this audit.'}</p>
      <p><b>PageSpeed lab:</b> {lab?.performance == null ? 'No score' : `${lab.performance}/100`} &middot; <b>Offline Lighthouse:</b> {offline?.performance == null ?
        'No score' : `${offline.performance}/100`}. Lab scores and field measurements are separate.</p>
    </div>
  </section>
}

type ReviewProps = {
  team: Workspace; sample: Audit | null; section: string | undefined; revision: number; refresh: () => void
  localAI: boolean; sourceRef: string | undefined
}

function ReviewPanel({ team, run, previous, sample, section, revision, refresh, busy, tracked, localAI, sourceRef }: ReviewProps & {
  run: Run; previous: Run | undefined; busy: boolean; tracked: number | null
}) {
  const [selection, setSelection] = useState({ category: '', code: '' })
  const [goal, setGoal] = useState<Goal>('leads')
  const [address, setAddress] = useState('')
  const { data, error } = useRemote<Audit>(team.id ? `${base(team.id)}/audits/${run.id}` : null)
  const readTasks = section === 'fixes' && tracked !== null
  const tasks = useRemote<TrackedFix[]>(readTasks ? `${base(team.id)}/sites/${run.siteId}/fixes?runId=${run.id}` : null, revision)
  const audit = sample ?? data
  const items = useMemo(() => audit ? actionPlan(audit) : [], [audit])
  if (error) return <Message text={error}/>
  if (!audit) return <Loading text="Reading the latest audit"/>
  const tab = section && Object.hasOwn(sections, section) ? section : 'overview'
  const target = sourceRef && /^(\d+)-(\d+)-([a-z-]+)$/.exec(sourceRef)
  const page = target && Number(target[1]) === run.id ? audit.pages[Number(target[2]) - 1] : undefined
  const visit = (name: string) => go(team.id, `review/${run.siteId}/${name}`)
  function openQueue(category: string, code = '') {
    setSelection({ category, code })
    visit('fixes')
  }
  function source(code: string) {
    setSelection({ category: '', code })
    visit('source')
  }
  function inspect(url: string) {
    setAddress(url)
    visit('pages')
  }
  return <>
    <nav aria-label="Site review sections" className="tabs review-tabs">
      {Object.entries(sections).map(([name, label]) => <button key={name} className={tab === name ? 'active' : ''}
        aria-current={tab === name ? 'page' : undefined} onClick={() => name === 'fixes' ? openQueue('') : visit(name)}>{label}</button>)}
    </nav>
    {tasks.error && <div className="actions"><Message text={`Task tracking unavailable. ${tasks.error}`}/>
      <button className="link" onClick={refresh}>Refresh review</button></div>}
    {team.id > 0 && tracked === null && <Message text="Restart the updated Sitefold server to enable task tracking and new source checks."/>}
    {run.state === 'partial' && <p className="hint partial-note">Partial report. Open the audit for collection limits and unavailable checks.</p>}
    {tab === 'overview' && <div className="stack">
      <Snapshot audit={audit} run={run} items={items} previous={previous} team={team} tracked={tracked} open={code => openQueue('', code)}/>
      <ExpertChecks audit={audit} items={items} filter={openQueue}/>
      <section className="card padded">
        <h2>Customer journeys</h2>
        <p>Source indicators only. Pick a goal to review its pages, measure drop-off and plan an experiment.</p>
        <GoalChoices signals={journeySignals(audit)} select={next => { setGoal(next); visit('growth') }}/>
      </section>
      <LinkedEvidence team={team} siteId={run.siteId} audit={audit}/>
    </div>}
    {tab === 'fixes' && (readTasks && !tasks.data && !tasks.error ?
      <Loading text="Reading tracked tasks"/> :
      <FixQueue audit={audit} team={team} run={run} items={items} fixes={tasks.data}
        busy={busy || tasks.refreshing} refresh={refresh} inspect={inspect} selection={selection}
        source={source} ask={code => { setSelection({ category: '', code }); visit('ask') }}/>)}
    {tab === 'growth' && <GrowthLab audit={audit} active={goal} select={setGoal} inspect={inspect}/>}
    {tab === 'experts' && <Specialists audit={audit} team={team} run={run} inspect={inspect}/>}
    {tab === 'ask' && <AskSitefold team={team} run={run} audit={audit} previous={previous} items={items}
      localAI={localAI && team.role === 'owner'} initial={selection.code} open={code => openQueue('', code)} source={source} visit={visit} inspect={inspect}/>}
    {tab === 'source' && <Suspense fallback={<Loading text="Loading source tools"/>}>
      {sourceRef && (!target || !page?.findings.some(f => f.code === target[3])) ?
        <Message text="The selected audit or finding has changed. Reopen Index history and check the latest source evidence."/> :
        <SourceReview key={sourceRef} audit={audit} owner={!!team.localTools && team.role === 'owner'}
          initial={target ? target[3]! : selection.code} initialUrl={page?.url} track={code => openQueue('', code)}/>}
    </Suspense>}
    {tab === 'pages' && <PageTools audit={audit} url={address || audit.url} inspect={inspect}/>}
  </>
}

export function SiteReview({ siteId, start, ...props }: ReviewProps & { siteId: number | undefined; start: (url?: string) => void }) {
  const { team } = props
  const active = team.sites.filter(s => !s.archived)
  const site = siteId === undefined ? active[0] : active.find(s => s.id === siteId)
  const editor = !team.id || team.role !== 'viewer'
  if (!site) return <section className="card empty">
    <Globe/><h1>Site review</h1>
    <p>{siteId === undefined ? 'Start with an authorized audit or a local example.' : 'This website is not active in this workspace.'}</p>
    {editor && <button className="button primary" onClick={() => start()}><Plus/>New audit</button>}
    <a className="link" href={`#${team.id}/sites`}>View websites <ArrowRight/></a>
  </section>
  const runs = team.runs.filter(r => r.siteId === site.id)
  const [run, previous] = runs.filter(r => r.findings !== null)
  const newest = runs[0]
  const busy = !!newest && pendingRun(newest)
  return <div className="site-review">
    <div className="heading">
      <div className="site-heading">
        <span className="site-tile"><Globe/></span>
        <div>
          <div className="site-title"><h1>{shortUrl(site.url)}</h1>
            {isExample(site.url) && <span className="demo-tag">Example</span>}</div>
          {run && <div className="meta"><Status run={run}/><span><Clock3/>#{run.id} &middot; {dateLabel(run.created)}</span>
            {site.nextRun && <span><CalendarClock/>{site.schedule} checks</span>}</div>}
        </div>
      </div>
      <div className="actions">
        {run && <a className="button" href={`#${team.id}/report/${run.id}`}>Open audit <ArrowRight/></a>}
        {editor && <button className="button primary" disabled={busy} onClick={() => start(team.id ? site.url : '')}>
          {team.id && run ? <><RefreshCw/>Run again</> : <><Plus/>New audit</>}</button>}
      </div>
    </div>
    {active.length > 1 && <label className="field narrow site-choice">Review website<select value={site.id}
      onChange={e => go(team.id, `review/${e.target.value}`)}>{active.map(s => <option key={s.id} value={s.id}>{s.url}</option>)}</select></label>}
    {newest && newest.id !== run?.id && <p role="status" className="hint run-note">Audit #{newest.id} {newest.state}: {newest.progress}.
      {run ? ` Showing the latest available report, #${run.id}.` : ' No audit report available yet.'}
      {busy && <a className="link" href={`#${team.id}/report/${newest.id}`}>View progress <ArrowRight/></a>}</p>}
    {run ? <ReviewPanel key={`${team.id}-${run.id}`} {...props} run={run} previous={previous} busy={busy} tracked={site.tracked ?? null}/> :
      <>
        {!newest && <p className="hint run-note">No technical audit yet. Run one with permission to build the fix queue.</p>}
        <LinkedEvidence team={team} siteId={site.id}/>
      </>}
  </div>
}
