import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowRight, BarChart3, CalendarClock, ChevronDown, ChevronRight, FileBarChart, FlaskConical,
  ChartNoAxesCombined, Gauge, Globe, History, Layers3, ListChecks, LogOut, Menu, Plug, Radar, Route, SearchCheck, Settings, Sparkles, TrendingUp, X,
} from 'lucide-react'
import { allFindings, evidenceNames, exampleUrl, isExample, pendingRun, plans } from './contracts.ts'
import type { Audit, EvidenceKind, Session, Workspace } from './contracts.ts'
import { Connections } from './Connections.tsx'
import { EvidenceView } from './EvidenceView.tsx'
import { Report } from './Report.tsx'
import { SiteReview } from './SiteReview.tsx'
import { AuditDialog, AuthDialog, Projects, Settings as TeamSettings } from './Workspace.tsx'
import { base, errorMessage, go, Loading, Message, post, useRemote } from './ui.tsx'
import '@fontsource-variable/dm-sans'
import './style.css'

const IndexHistoryView = lazy(() => import('./IndexHistoryView.tsx'))
const TrafficView = lazy(() => import('./TrafficView.tsx'))
const SeoView = lazy(() => import('./SeoView.tsx'))
const nav = [
  { label: 'Workspace', items: [
    ['sites', 'Websites', Globe], ['review', 'Site review', ListChecks], ['history', 'Audit history', FileBarChart], ['monitoring', 'Monitoring', CalendarClock],
    ['connections', 'Connections', Plug],
  ] },
  { label: 'Evidence', items: [
    ['inventory', evidenceNames.inventory, Route], ['search', evidenceNames.search, BarChart3],
    ['indexing', 'Index history', History], ['inspection', evidenceNames.inspection, SearchCheck],
    ['analytics', evidenceNames.analytics, ChartNoAxesCombined], ['traffic', evidenceNames.traffic, TrendingUp],
    ['seo', evidenceNames.seo, Radar],
    ['citations', evidenceNames.citations, Sparkles], ['vitals', 'Web Vitals', Gauge],
  ] },
] as const

function sampleWorkspace(audit: Audit): Workspace {
  const findings = allFindings(audit)
  return {
    id: 0, name: 'Demo workspace', role: 'viewer', plan: 'Starter', brand: '', used: 0, members: [], evidence: [],
    sites: [{ id: 1, url: audit.url, limitPages: audit.limitPages, schedule: 'off', archived: false, nextRun: null, scheduleError: null }],
    runs: [{
      id: 1, siteId: 1, created: audit.captured, source: 'manual', state: audit.notes.length ? 'partial' : 'complete',
      progress: 'Report ready', pages: audit.pages.length, findings: findings.length, high: findings.filter(f => f.severity === 'High').length,
    }],
  }
}

const isEvidence = (page: string): page is EvidenceKind => Object.hasOwn(evidenceNames, page)

function websiteView(team: Workspace, examples: boolean): Workspace {
  const sites = team.sites.filter(s => isExample(s.url) === examples)
  const ids = new Set(sites.map(site => site.id))
  return {
    ...team, sites, runs: team.runs.filter(r => ids.has(r.siteId)), evidence: team.evidence.filter(e => ids.has(e.siteId)),
  }
}

function Shell({ session, reload, refreshing: checkingSession }: { session: Session; reload: () => void; refreshing: boolean }) {
  const [hash, setHash] = useState(location.hash)
  const [revision, update] = useState(0)
  const [drawer, setDrawer] = useState(false)
  const [auth, setAuth] = useState<'create' | 'login' | 'audit' | null>(null)
  const [address, setAddress] = useState<string>()
  const [notice, setNotice] = useState('')
  const { account, registration } = session
  const [workspace, page, rawId, section, sourceRef] = hash.substring(1).split('/')
  const active = account?.workspaces.find(team => team.id === Number(workspace)) ?? account?.workspaces[0]
  const teamId = active?.id ?? 0
  const demo = !account && workspace === '0' && !!page && page !== 'connections'
  const examples = demo || (!!account && new URLSearchParams(location.search).get('examples') === String(teamId))
  const screen = workspace === String(teamId) && page ? page : workspace === 'connections' ? 'connections' : 'sites'
  const id = Number(rawId || 1)
  const { data, error, refreshing } = useRemote<Workspace>(teamId ? base(teamId) : null, revision)
  const { data: sample, error: demoError } = useRemote<Audit>(demo ? '/api/example' : null)
  const team = data ? websiteView(data, examples) : sample ? sampleWorkspace(sample) : null
  const providers = { ...session.providers, ...team?.windowsGoogle }
  const busy = team?.runs.some(run => pendingRun(run) && run.state !== 'paused')
  const refresh = () => update(n => n + 1)
  useEffect(() => {
    function changed() {
      setHash(location.hash)
      setDrawer(false)
      setNotice('')
      window.scrollTo(0, 0)
    }
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') setDrawer(false) }
    window.addEventListener('hashchange', changed)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('hashchange', changed)
      window.removeEventListener('keydown', escape)
    }
  }, [])
  useEffect(() => {
    if (!teamId) return
    const timer = setInterval(refresh, busy ? 800 : 30_000)
    return () => clearInterval(timer)
  }, [teamId, busy])
  useEffect(() => {
    if (workspace === 'error') {
      const error = new URLSearchParams(`error=${page}`).get('error')
      setNotice(`Connection: ${error?.slice(0, 200)}`)
    }
  }, [workspace, page])

  function start(url = '') {
    if (!account) setAuth('audit')
    else setAddress(url || (examples ? exampleUrl : ''))
  }
  function signedIn() {
    if (auth === 'audit') setAddress('')
    setAuth(null)
    location.hash = screen === 'connections' ? 'connections' : ''
    reload()
  }
  async function logout() {
    try {
      await post('/api/logout')
      history.replaceState(null, '', '/')
      location.reload()
    } catch (error) { setNotice(errorMessage(error)) }
  }
  if (error || demoError) return <div className="recovery"><Message text={error || demoError}/>
    <button className="button" onClick={() => location.assign('/')}>Return to workspace</button></div>
  const authentication = auth && <AuthDialog register={registration && auth !== 'login'} registration={registration}
    close={() => setAuth(null)} done={signedIn}/>
  if (!account && !demo) return <div className="welcome">
    <header className="section-head">
      <a className="brand" href="/"><img src="/mark.svg" alt=""/>Sitefold</a>
      <button className="login" onClick={() => setAuth('login')}>Sign in <ArrowRight size={16}/></button>
    </header>
    <main>
      <Message text={notice}/>
      {screen === 'connections' ? <>
        <a className="link back" href="/">Back to start</a>
        <Connections team={null} providers={providers} reload={reload} refresh={refresh} refreshing={checkingSession}
          start={() => setAuth(registration ? 'create' : 'login')}/>
      </> : <div className="card intro">
        <section>
          <span className="demo-tag">{registration ? 'Local workspace' : 'Private workspace'}</span>
          <h1>Start with your website</h1>
          <p>Sign in to see your own audits and measurements. No example traffic, scores or findings are added to your websites.</p>
          <div className="actions">
            <button className="button primary" onClick={() => setAuth(registration ? 'create' : 'login')}>
              {registration ? 'Create account' : 'Open workspace'} <ArrowRight/></button>
            <a className="link" href="#connections">Connection guide</a>
          </div>
        </section>
        <section>
          <h2><Globe/>Check a public website</h2><p>Save an address without scanning it. Start a technical audit only when you are ready.</p>
          <h2><Plug/>Connect your data</h2><p>Compare traffic, clicks and key events. Check Google indexing and visitor speed separately.</p>
          <h2><ListChecks/>Review a fix</h2><p>Check the affected pages, review a patch and retest. Your website is never edited automatically.</p>
        </section>
      </div>}
      <a className="link launch-demo" href="#0/report/1"><FlaskConical/>Explore offline demo</a>
    </main>
    {authentication}
  </div>
  if (!team || team.id !== teamId) return <Loading/>
  const run = team.runs.find(r => r.id === id)
  const item = team.evidence.find(e => e.id === id)
  const evidence = isEvidence(screen) ? screen : screen === 'evidence' ? item?.kind : undefined
  const reviewId = screen === 'report' ? run?.siteId : screen === 'evidence' ? item?.siteId : rawId ? id : undefined
  const reviewSite = team.sites.find(s => s.id === reviewId && !s.archived)
  const selected = screen === 'report' ? 'history' : screen === 'evidence' ? item?.kind : screen
  const label = nav.flatMap(group => [...group.items]).find(([key]) => key === selected)?.[1] ?? 'Team & plan'
  const subpage = screen === 'report' ? 'Audit report' : screen === 'evidence' ? 'Saved report' : ''
  const work = { team, start, refresh }
  const limits = plans[team.plan]
  const alerts = team.sites.reduce((total, site) => total + (site.archived ? 0 : site.openAlerts ?? 0), 0)
  return <div className="app">
    {drawer && <button className="scrim" aria-label="Dismiss navigation" onClick={() => setDrawer(false)}/>}
    <aside className={drawer ? 'sidebar open' : 'sidebar'}>
      <div className="logo-line">
        <a className="brand" href={team.id ? `#${team.id}/sites` : '#0/report/1'}><img src="/mark.svg" alt=""/>Sitefold</a>
        <button className="mobile icon" aria-label="Close navigation" onClick={() => setDrawer(false)}><X/></button>
      </div>
      <div className="workspace-picker">
        <span><Layers3 size={17}/></span><strong>{team.name}</strong>
        {account && <><ChevronDown size={15}/><select value={teamId} aria-label="Switch workspace"
          onChange={event => go(Number(event.target.value), 'sites')}>
          {account.workspaces.map(w => <option key={w.id} value={w.id}>{w.id === team.id ? team.name : w.name} ({w.role})</option>)}
        </select></>}
      </div>
      {nav.map(group => <nav className="navigation" key={group.label} aria-label={group.label}>
        <h2>{group.label}</h2>
        {group.items.map(([key, text, Icon]) => examples && (key === 'traffic' || key === 'seo') ? null : <a key={key} href={`#${team.id}/${key}${reviewSite &&
          (key === 'review' || key === 'connections' || key === 'indexing' || isEvidence(key)) ? `/${reviewSite.id}` : ''}`}
          aria-current={key === selected ? 'page' : undefined} onClick={() => setDrawer(false)}>
          <Icon/>{text}{key === 'monitoring' && alerts > 0 && <span className="nav-count" aria-label={`${alerts} open alerts`}>{alerts}</span>}</a>)}
      </nav>)}
      <div className="sidebar-footer">
        {account ? <div className="usage">
          <div>{team.plan} plan <span>{team.localAudits ? team.localTools ? 'Local' : 'Extended' : `${team.used} / ${limits.runs}`}</span></div>
          {!team.localAudits && <progress max={limits.runs} value={team.used} aria-label="Monthly audits used"/>}
          <small>{team.localAudits ? 'No monthly audit quota' : 'Monthly audits used, including examples'}</small>
        </div> : <div className="demo-box">
          <div><FlaskConical size={16}/>Demo mode</div>
          <p>Explore example data or sign in to save website audits.</p>
          {registration && <button type="button" onClick={() => { setDrawer(false); setAuth('create') }}>Create account <ArrowRight size={15}/></button>}
        </div>}
        {account && !examples && <a className="settings-link" href={`/?examples=${team.id}#${team.id}/sites`}><FlaskConical/>Offline examples</a>}
        <a className="settings-link" href={`#${team.id}/settings`} aria-current={selected === 'settings' ? 'page' : undefined}>
          <Settings/>Team &amp; plan</a>
      </div>
    </aside>
    <div className="content">
      <header className="top">
        <button className="mobile icon" aria-label="Open navigation" onClick={() => setDrawer(true)}><Menu/></button>
        <div className="crumb">{subpage && <><a href={`#${team.id}/${selected}${screen === 'evidence' && item ? `/${item.siteId}` : ''}`}>{label}</a><ChevronRight/></>}
          <strong>{subpage || label}</strong></div>
        <div className="account"><span className="server"><i/>{registration ? 'Local server' : 'Private server'}</span>
          {account ? <><span className="user">{account.name}</span><button className="icon" aria-label="Sign out" title="Sign out" onClick={logout}><LogOut size={17}/></button></> :
            <button className="login" onClick={() => setAuth('login')}>Sign in <ArrowRight size={16}/></button>}</div>
      </header>
      <main>
        {examples && <div className="hint example-notice section-head"><strong>Offline examples only. Not your website data.</strong>
          <a className="link" href={account ? `/#${team.id}/sites` : '/'}>{account ? 'Return to my websites' : 'Exit demo'} <ArrowRight/></a></div>}
        <Message text={notice}/>
        {(screen === 'report' && !run) || (screen === 'evidence' && !item) ?
          refreshing && team.id > 0 ? <Loading text="Finding report"/> : <Message text="Report not found in this workspace."/>
          : screen === 'report' && run ?
          <Report key={`${team.id}-${run.id}`} {...work} run={run} sample={sample} providers={providers}/>
          : screen === 'sites' || screen === 'history' || screen === 'monitoring' ?
            <Projects key={`${team.id}-${screen}-${rawId}`} {...work} examples={examples} page={screen} initialSite={screen === 'monitoring' && rawId ? id : 0}/>
          : screen === 'review' ?
            <SiteReview {...work} siteId={rawId ? id : undefined} sample={sample} section={section}
              sourceRef={sourceRef} revision={revision} localAI={providers.localAI}/>
          : screen === 'connections' ?
            <Connections key={`${team.id}-${rawId}`} {...work} examples={examples} siteId={rawId ? id : undefined}
              providers={providers} reload={reload} refreshing={checkingSession || refreshing}/>
          : screen === 'indexing' ? <Suspense fallback={<Loading text="Loading index history"/>}>
            <IndexHistoryView key={`${team.id}-${rawId}-${section}`} team={team} providers={providers}
              siteId={rawId ? id : undefined} reportId={section ? Number(section) : undefined}/>
          </Suspense>
          : evidence === 'traffic' ? <Suspense fallback={<Loading text="Loading traffic dashboard"/>}>
            <TrafficView key={`${team.id}-${reviewId}`} {...work} siteId={reviewId} providers={providers} business={section === 'business'}
              entry={screen === 'evidence' ? item : undefined}
              preview={screen === 'traffic' && section === 'profile' ? sourceRef : undefined}/>
          </Suspense>
          : evidence === 'seo' ? <Suspense fallback={<Loading text="Loading SEO intelligence"/>}>
            <SeoView key={`${team.id}-${screen}-${rawId}`} team={team} refresh={refresh} siteId={reviewId}
              entry={screen === 'evidence' ? item : undefined}/>
          </Suspense>
          : evidence ?
            <EvidenceView key={`${team.id}-${screen}-${rawId}`} {...work} providers={providers}
              siteId={isEvidence(screen) && rawId ? id : undefined}
              verified={session.verified?.teamId === teamId && screen === 'search' ? session.verified : undefined}
              kind={evidence} id={screen === 'evidence' ? id : undefined}/>
          : screen === 'settings' ? <TeamSettings key={team.id} {...work} providers={providers} refresh={() => { refresh(); reload() }}/> :
            <Message text="Section unavailable. Choose a workspace section from the menu."/>}
      </main>
    </div>
    {authentication}
    {address !== undefined && account && <AuditDialog {...work} examples={examples} providers={providers} url={address} close={() => setAddress(undefined)}/>}
  </div>
}

function App() {
  const [revision, update] = useState(0)
  const { data, error, refreshing } = useRemote<Session>('/api/session', revision)
  if (error) return <div className="recovery"><Message text={error}/><button className="button" onClick={() => update(n => n + 1)}>Retry</button></div>
  return data ? <Shell session={data} reload={() => update(n => n + 1)} refreshing={refreshing}/> : <Loading/>
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root.')
createRoot(root).render(<App/>)
