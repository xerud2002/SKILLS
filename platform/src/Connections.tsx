import { useState } from 'react'
import type { FormEvent } from 'react'
import { Activity, ArrowRight, BarChart3, Gauge, Plus, RefreshCw, Sparkles } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { analyticsScope, bingCallbackPath, businessScope, googleCallbackPath, googleSource, pendingRun, searchScope } from './contracts.ts'
import type { Audit, Providers, Site, Workspace } from './contracts.ts'
import { DailyReports } from './DailyReports.tsx'
import { base, dateLabel, DownloadFile, errorMessage, go, Message, post, useRemote } from './ui.tsx'

type Guide = {
  id: Exclude<keyof Providers, 'browser'>; name: string; icon: LucideIcon; goal: string; setup: string
  variables: string[]; check: string; alternative: string; callback?: string
}

function setupGuide(providers: Providers) {
  const guides: Guide[] = [
    {
      id: 'search', name: 'Search Console', icon: BarChart3,
      goal: 'Read clicks and impressions or track indexing by URL. GA4 uses the same client with separate consent.',
      setup: 'Enable the Search Console API and/or Google Analytics Data API. Create a Google OAuth web client with the exact redirect URI.',
      callback: location.origin + googleCallbackPath,
      variables: ['SITEFOLD_GOOGLE_CLIENT_ID', 'SITEFOLD_GOOGLE_CLIENT_SECRET'],
      check: 'Choose a saved site. Check property access, compare traffic, repeat a selection in Index history or read GA4 counts using the numeric property ID.',
      alternative: 'Search Analytics exports can compare traffic, not prove indexing.',
    },
    {
      id: 'localAI', name: 'Local AI drafts', icon: Sparkles,
      goal: 'Get a second opinion on a suggested fix.',
      setup: 'Run Ollama offline on 127.0.0.1:11434 with cloud forwarding and logs off. Use an installed model name and tag that supports structured JSON.',
      variables: ['SITEFOLD_OLLAMA_MODEL'],
      check: 'Use Check local model to confirm the model is listed. Then try a draft in Ask Sitefold. It sends a fixed instruction, rule, priority and count, not your question or files.',
      alternative: 'Ask Sitefold already explains findings using local rules.',
    },
    {
      id: 'pageSpeed', name: 'PageSpeed Insights', icon: Gauge,
      goal: 'Test page speed on a simulated phone.',
      setup: 'Enable the PageSpeed Insights API and restrict a key to that API. Google may load the page and its resources.',
      variables: ['SITEFOLD_PAGESPEED_API_KEY'],
      check: 'Select PageSpeed on an authorized audit. Look under Performance for the mobile lab result, not real visitor data.',
      alternative: 'Import a saved Lighthouse report in Web Vitals.',
    },
    {
      id: 'crux', name: 'Chrome UX Report', icon: Activity,
      goal: 'See how fast the page felt to real visitors.',
      setup: 'Enable the Chrome UX Report API and restrict a key to that API. The exact URL needs enough real visits.',
      variables: ['SITEFOLD_CRUX_API_KEY'],
      check: 'Select CrUX on an authorized audit. Look under Performance for phone field data. Missing data is not a bad score.',
      alternative: 'Import a saved CrUX page record in Web Vitals.',
    },
  ]
  return guides.map(guide => ({
    ...guide, configured: guide.id === 'localAI' && location.protocol !== 'http:' ? null : providers[guide.id],
  }))
}

const status = (configured: boolean | null) =>
  configured === null ? 'Disabled here' : configured ? 'Settings found' : 'Not configured'

const measurements = 'Only selected speed services receive the starting URL. Google quotas apply. Audit results remain dated snapshots.'
const cloud = 'https://console.cloud.google.com'
const searchConsole = 'https://search.google.com/search-console'
const analytics = 'https://analytics.google.com/'
const bing = 'https://www.bing.com/webmasters/'
const business = 'https://developers.google.com/my-business/content/prereqs'
const apiAccess = 'https://app.dataforseo.com/api-access'
const spending = 'https://app.dataforseo.com/api-settings'
const googleAPIs = [
  ['Search Console & URL Inspection', 'searchconsole.googleapis.com'], ['Google Analytics Data', 'analyticsdata.googleapis.com'],
  ['Analytics Admin (optional GA4 discovery)', 'analyticsadmin.googleapis.com'],
  ['PageSpeed Insights', 'pagespeedonline.googleapis.com'], ['Chrome UX Report', 'chromeuxreport.googleapis.com'],
] as const
const sources = [
  ['search', 'Search Console', 'Compare clicks, impressions and CTR for two periods.'],
  ['inspection', 'URL Inspection', 'Read one URL or use Index history to compare selected pages across Google checks.'],
  ['analytics', 'Google Analytics 4', 'Read active users, sessions and key events for this hostname.'],
] as const

function checklist(services: ReturnType<typeof setupGuide>, command: string) {
  return [
    `Sitefold | Setup checklist for ${location.origin}`,
    'Choose only the services you need. This list shows settings, not verified access.',
    'Sign in > Connections > Save website. This does not crawl it. Start a technical audit to get page-level fixes.',
    `Verify access to the correct site property: ${searchConsole}\nFor GA4, find the numeric property ID in Admin > Property details: ${analytics}`,
    ...googleAPIs.map(([name, api]) => `${name}: ${cloud}/apis/library/${api}`),
    `Set up Google Auth Platform, add your test user if needed and create a Web application client: ${cloud}/auth/clients`,
    `Read-only scopes under Data Access, as needed:\nSearch Console and URL Inspection: ${searchScope}\nAnalytics: ${analyticsScope}`,
    `Register this exact redirect URI: ${location.origin + googleCallbackPath}\nDownload the web client JSON outside the repository. Optional restricted speed keys: ${cloud}/apis/credentials`,
    'Never put credential values in this checklist, chat or source control.',
    command ? `From the platform directory in a private Windows terminal:\n${command}\nEnter the JSON path and optional keys, then SAVE. This replaces the entire Google profile. Choose Load Windows settings after saving and after server restarts. To remove the profile, run the same command with -Disconnect, confirm REMOVE and reload settings.` :
      'On local Windows, sign in as owner and use the command in Connections if available. Otherwise configure the private server environment, restart the same instance and recheck settings.',
    'Only a workspace owner can request a provider check. ' + measurements,
    ...services.map(service => [
      `${service.name} | ${status(service.configured)}`, service.goal, service.setup, service.callback,
      `Settings: ${service.variables.join(', ')}`, `Test: ${service.check}`, `Without a connection: ${service.alternative}`,
    ].filter(Boolean).join('\n')),
    'Traffic & conversions > GA4 acquisition: same Analytics read scope. Use the linked GA4 web property for Firebase Analytics. Verify event definitions, hostname and measurement consent.',
    `Optional Google Business Profile: ${business}. Enable Business Information and Business Profile Performance APIs after approval. ${businessScope} can change listings. Sitefold only reads the selected location with separate confirmation and shows a temporary owner preview.`,
    `Bing Webmaster Tools: ${bing} > Settings > API Access > OAuth Client. Verify the root site. Redirect URI: ${location.origin + bingCallbackPath}. Server settings: SITEFOLD_BING_CLIENT_ID and SITEFOLD_BING_CLIENT_SECRET. Scope: webmaster.read.`,
    'Optional Firebase: ask the server operator to bind a dedicated read-only aggregate dataset via SITEFOLD_FIREBASE_CONFIG. Never provide an admin key or customer records.',
    `Optional DataForSEO: set a daily spend limit (UTC) in ${spending}. Get API Login and API Password from ${apiAccess}, not the account password. Use the separate DataForSEO setup in Connections or SITEFOLD_DATAFORSEO_CONFIG. SEO intelligence > Preview cost is local. Confirm only one paid report at a time.`,
    'Business Profile files are preview-only. Manual OAuth reads are one-time. Daily OAuth requires SITEFOLD_SYNC_KEY_FILE and separate owner approval. Removing settings does not erase saved reports.',
    'Index history > New index report: review the URLs and quota, authorize a baseline, then repeat the same selection later. Unobserved pages are not deindexed. Review intent and the latest audit before changing source.',
    'Run an audit before Search Console > Also compare traffic. Review the matched pages in Site review > Fix queue. Use Review source to prepare a patch, review it on staging and retest after an approved change.',
  ].join('\n\n')
}

function WebsiteForm({ team, refresh }: { team: Workspace; refresh: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [url, setUrl] = useState('')
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      const saved = await post<{ id: number }>(`${base(team.id)}/sites`, { url, authorized: form.has('authorized') })
      setUrl('')
      refresh()
      go(team.id, `connections/${saved.id}`)
    } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <form className="form" onSubmit={save}>
    <label className="field">Public website URL<input inputMode="url" required maxLength={2048} value={url}
      placeholder="Enter the public starting URL" onChange={event => setUrl(event.target.value)}/></label>
    <label className="check" key={url}><input type="checkbox" name="authorized" required/>
      I can save this public address and share its reports with this workspace. No private data or query parameters.</label>
    <Message text={error}/>
    <div className="actions"><button type="submit" className="button primary" disabled={busy}>{busy ? 'Saving...' : 'Save website'}</button>
      <small>No crawl or Google request. Saving an archived address restores it without monitoring.</small></div>
  </form>
}

function WebsiteSources({ team, site, start, providers }: {
  team: Workspace; site: Site; start: (url?: string) => void; providers: Providers
}) {
  const runs = team.runs.filter(run => run.siteId === site.id)
  const last = runs.find(run => run.findings !== null)
  const busy = runs.some(pendingRun)
  const traffic = team.evidence.filter(e => e.kind === 'traffic' && e.siteId === site.id)
  const seo = team.evidence.find(e => e.kind === 'seo' && e.siteId === site.id)
  const { data, error } = useRemote<Audit>(last ? `${base(team.id)}/audits/${last.id}` : null)
  return <>
    <div className="feed-grid">
      <div className="feed">
        <h3>Technical audit</h3>
        {last ? <p>Audit #{last.id} / {dateLabel(last.created)} / {last.pages} URL records / {last.state}</p> :
          <p>No audit report yet. Start here to identify pages that need work.</p>}
        {runs[0] && runs[0] !== last && <p className="hint">Latest attempt: {runs[0].state}. {runs[0].progress}</p>}
        <div className="actions">
          {team.role !== 'viewer' && <button className="link" disabled={busy} onClick={() => start(site.url)}><Plus/>Run audit</button>}
          {busy && <a className="link" href={`#${team.id}/report/${runs[0]!.id}`}>View progress <ArrowRight/></a>}
          {last && <a className="link" href={`#${team.id}/review/${site.id}/fixes`}>Review fixes <ArrowRight/></a>}
        </div>
      </div>
      {sources.map(([kind, title, description]) => {
        const saved = team.evidence.find(e => e.siteId === site.id && ((e.kind === kind && e.source === googleSource) ||
          (kind === 'analytics' && e.kind === 'traffic' && e.source === 'GA4 acquisition / daily')))
        return <div className="feed" key={kind}>
          <h3>{title}</h3>
          <p>{description}</p>
          <small>{kind === 'inspection' && site.indexReports ? `${site.indexReports} index reports including individual checks.` :
            saved ? `Google report saved ${dateLabel(saved.created)}` : 'No Google report saved.'}</small>
          <div className="actions">
            {kind === 'inspection' && <a className="link" href={`#${team.id}/indexing/${site.id}`}>Index history <ArrowRight/></a>}
            {saved && <a className="link" href={`#${team.id}/evidence/${saved.id}`}>{kind === 'inspection' ? 'Last single check' : 'Open report'} <ArrowRight/></a>}
            {team.role === 'owner' && providers.search && <a className="link" href={`#${team.id}/${kind}/${site.id}`}>
              {kind === 'search' ? 'Connect Search Console' : kind === 'analytics' ? 'Connect GA4' : 'Inspect a URL'} <ArrowRight/></a>}
          </div>
        </div>
      })}
      <div className="feed">
        <h3>Traffic &amp; conversions</h3>
        <p>Compare GA4 acquisition, Bing, Firebase or ad and sales totals. Check Yahoo and AI referrals in GA4.</p>
        <small>{traffic.length ? `${traffic.length} saved / latest: ${traffic[0]!.source}` : 'No traffic snapshots yet.'}</small>
        <a className="link" href={`#${team.id}/traffic/${site.id}`}>Open traffic dashboard <ArrowRight/></a>
      </div>
      <div className="feed">
        <h3>Business Profile</h3>
        <p>View daily website clicks, call button clicks and directions. Owner only. No permanent copies.</p>
        {team.role === 'owner' && <a className="link" href={`#${team.id}/traffic/${site.id}/business`}>Preview a location <ArrowRight/></a>}
      </div>
      <div className="feed">
        <h3>DataForSEO</h3>
        <p>Research keywords, competitors, backlinks, search positions and AI mentions. These are not measured visits.</p>
        <small>{seo ? `Latest: ${seo.source}` : 'No SEO reports yet.'}</small>
        <a className="link" href={`#${team.id}/seo/${site.id}`}>Open SEO intelligence <ArrowRight/></a>
      </div>
    </div>
    {team.role === 'owner' && !providers.search && <p className="hint">Set up Google OAuth below for Search Console, URL Inspection and GA4 reads.
      Business Profile requires a separate management permission.</p>}
    <h3>Speed on the starting URL</h3>
    <Message text={error}/>
    {last && !data && !error ? <p role="status">Reading audit measurements...</p> : data && <>
      <p>Audit #{last?.id} &middot; PageSpeed lab: {data.vitals.lab ? dateLabel(data.vitals.lab.measured) : 'not measured'}.
        {' '}CrUX visitor data: {data.vitals.field?.period ?? 'not available'}.</p>
      {data.vitals.notes.map(note => <p className="hint" key={note}>{note}</p>)}
    </>}
    <p>Select PageSpeed or CrUX separately in a new audit. {measurements}</p>
    <div className="actions">
      {team.role === 'owner' && (providers.pageSpeed || providers.crux) &&
        <button className="button" disabled={busy} onClick={() => start(site.url)}>Choose speed checks</button>}
      {last && <a className="link" href={`#${team.id}/report/${last.id}`}>Open audit <ArrowRight/></a>}
      <a className="link" href={`#${team.id}/review/${site.id}`}>Site review <ArrowRight/></a>
      <a className="link" href={`#${team.id}/vitals/${site.id}`}>Web Vitals imports <ArrowRight/></a>
    </div>
  </>
}

function DataForSeoSetup({ team, refresh }: { team: Workspace | null; refresh: () => void }) {
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const setup = team?.seoSetup
  async function load() {
    if (!team || !setup?.windows) return
    setLoading(true)
    setError('')
    setNotice('')
    try {
      const { loaded } = await post<{ loaded: boolean }>(`${base(team.id)}/connections/dataforseo`)
      setNotice(loaded ? 'DataForSEO settings loaded. No provider request made.' :
        'No DataForSEO profile found. Paid requests are disabled for this workspace.')
      refresh()
    } catch (error) { setError(`${errorMessage(error)} Running settings have not changed.`) }
    finally { setLoading(false) }
  }
  return <section className="card padded">
    <div className="section-head">
      <h2>DataForSEO setup</h2>
      {setup && <span className="counter">{status(setup.maxCostUsd !== null)}</span>}
    </div>
    <p>Each approved report uses paid API credits. Set a <a className="link" target="_blank" rel="noreferrer" href={spending}>daily spending limit (UTC)</a> first.
      {' '}Get the login and generated API password from <a className="link" target="_blank" rel="noreferrer" href={apiAccess}>API Access</a>.
      Never use the account password or paste credentials here or in chat.</p>
    {setup?.windows && team ? <>
      <p>In a private Windows terminal in the platform folder, run:</p>
      <code className="callback">{`npm.cmd run connect -- -DataForSEO -Port ${location.port} -Workspace ${team.id} -Instance ${setup.instance}`}</code>
      <p>Enter both hidden values and your maximum estimate in USD per report, then SAVE. This encrypted profile is separate from Google.
        Load it here after saving or restarting. To remove it, add <code>-Disconnect</code>, type REMOVE, then load again.</p>
      <button className="button" disabled={loading} onClick={load}>{loading ? 'Loading...' : 'Load DataForSEO settings'}</button>
      {notice && <p role="status">{notice}</p>}<Message text={error}/>
    </> : setup && team ? <p>Private server binding: <code>SITEFOLD_DATAFORSEO_CONFIG</code>.
      {' '}Instance: <code>{setup.instance}</code> / Workspace: {team.id}. Restart after binding changes.</p> :
      <p>Only a signed-in owner can see setup details and authorize a report.</p>}
    <p>Choose a website, then SEO intelligence and Preview cost. The preview is free and local.
      {setup?.maxCostUsd != null && ` Estimate ceiling: $${setup.maxCostUsd} per report. Settings do not verify API access.`}</p>
  </section>
}

export function Connections({ team, providers, start, reload, refresh, refreshing, siteId }: {
  team: Workspace | null; siteId?: number | undefined; providers: Providers; start: (url?: string) => void
  reload: () => void; refresh: () => void; refreshing: boolean
}) {
  const [refreshed, setRefreshed] = useState(false)
  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [outcome, setOutcome] = useState('')
  const [setupError, setSetupError] = useState('')
  const owner = team?.role === 'owner'
  const active = team?.sites.filter(site => !site.archived) ?? []
  const site = siteId === undefined ? active[0] : active.find(site => site.id === siteId)
  const command = owner && team?.windowsInstance ?
    `npm.cmd run connect -- -Port ${location.port} -Workspace ${team.id} -Instance ${team.windowsInstance}` : ''
  const guides = setupGuide(providers)
  const services = guides.filter(g => g.configured !== null)

  function recheck() {
    setChecked('')
    setError('')
    setRefreshed(true)
    reload()
    refresh()
  }
  async function loadProfile() {
    if (!team || !command) return
    setLoading(true)
    setOutcome('')
    setSetupError('')
    try {
      const result = await post<{ loaded: boolean }>(`${base(team.id)}/connections/windows`)
      setOutcome(result.loaded ? 'Windows settings loaded. Use the website actions above to authorize a read.' :
        'No Windows profile found. Google settings are off for this workspace. Run the setup command first.')
      refresh()
    } catch (error) { setSetupError(`${errorMessage(error)} Running settings have not changed.`) }
    finally { setLoading(false) }
  }
  async function checkModel() {
    if (!team) return
    setChecking(true)
    setChecked('')
    setError('')
    try {
      const result = await post<{ checked: string }>(`${base(team.id)}/connections/model`)
      setChecked(dateLabel(result.checked))
    } catch (error) { setError(errorMessage(error)) }
    finally { setChecking(false) }
  }

  return <div className="stack connections">
    <div className="heading">
      <div><h1>Connections</h1>
        <p className="muted lead">Connect sources one website at a time. Only an owner can authorize provider reads. A saved report is a dated snapshot, not a permanent connection.</p>
      </div>
      <button className="button" disabled={refreshing || checking} onClick={recheck}>
        <RefreshCw className={refreshing ? 'spin' : ''}/>Recheck settings
      </button>
    </div>
    {!team ? <section className="card padded"><h2>First, sign in to Sitefold</h2>
      <p>Save your public URL, then choose a source. A technical audit needs no Google account.</p>
      <button className="button primary" onClick={() => start()}>Open workspace <ArrowRight/></button>
    </section> :
      <section className="card padded">
        <div className="section-head"><h2>Your website</h2>
          {active.length > 0 && <label className="field narrow">Select website<select value={site?.id ?? ''}
            onChange={e => go(team.id, `connections/${e.target.value}`)}>
            {!site && <option value="">Choose an active website</option>}
            {active.map(s => <option key={s.id} value={s.id}>{s.url}</option>)}</select></label>}
        </div>
        {team.role !== 'viewer' && (active.length ?
          <details className="reading-note"><summary>Add another website</summary><WebsiteForm team={team} refresh={refresh}/></details> :
          <WebsiteForm team={team} refresh={refresh}/>)}
        {site && owner && <DailyReports key={site.id} team={team} site={site} refresh={refresh}/>}
        {site && <WebsiteSources team={team} site={site} providers={providers} start={start}/>}
        {!site && !refreshing && siteId !== undefined && <Message text="Website not active. Select another website."/>}
        {!active.length && team.role === 'viewer' && <p>Ask an owner or editor to save a website first.</p>}
      </section>}
    <section className="card padded">
      <h2>Google setup</h2>
      <p>First, confirm access to the website in <a className="link" target="_blank" rel="noreferrer" href={searchConsole}>Search Console</a>.
        {' '}For <a className="link" target="_blank" rel="noreferrer" href={analytics}>Google Analytics 4</a>, check that the site is already collecting data.
        Enabling an API does not verify a website or install a tag.</p>
      <ol className="setup-steps">
        <li><strong>Enable the APIs you need</strong>Use one Google Cloud project. Open the services below to enable them.
          {googleAPIs.map(([label, api]) => <a className="link" key={api} target="_blank" rel="noreferrer"
            href={`${cloud}/apis/library/${api}`}>{label} <ArrowRight/></a>)}</li>
        <li><strong>Create a web client</strong>Configure the consent screen and add your Google account as a test user if needed.
          In Data Access, add the read-only scopes for the services you need.
          <details><summary>Read-only scopes</summary>
            <p>Search Console and URL Inspection: <code>{searchScope}</code></p>
            <p>Google Analytics 4: <code>{analyticsScope}</code></p>
          </details>
          Create a Web application client using the redirect URI below. Download its JSON outside the project.
          <a className="link" target="_blank" rel="noreferrer" href={`${cloud}/auth/clients`}>Google Auth Platform <ArrowRight/></a></li>
        <li><strong>Optional speed keys</strong>Create a separate restricted API key for each speed service. Do not paste keys into chat or this dashboard.
          <a className="link" target="_blank" rel="noreferrer" href={`${cloud}/apis/credentials`}>API credentials <ArrowRight/></a></li>
      </ol>
      <p><b>Authorized redirect URI</b> &middot; must match exactly</p>
      <code className="callback">{location.origin + googleCallbackPath}</code>
      {command ? <>
        <h3>Private Windows setup</h3>
        <p>In a private terminal in the platform folder, run:</p>
        <code className="callback">{command}</code>
        <p>Enter the path to the downloaded JSON and the optional keys. Press Enter to skip a service.
          SAVE replaces this encrypted Google profile. Load it here after saving or restarting the server.</p>
        <button className="button primary" onClick={loadProfile} disabled={loading || refreshing}>
          {loading ? 'Loading...' : 'Load Windows settings'}</button>
        {outcome && <p role="status">{outcome}</p>}<Message text={setupError}/>
        <details className="reading-note"><summary>Disconnect and remove settings</summary>
          <p>Run the command with <code>-Disconnect</code>, confirm removal, then load Windows settings again.
            This stops new reads, not work already in progress. Existing workspace reports remain.</p>
        </details>
      </> : <p>{!team ? 'Sign in as an owner to see the Windows setup command on a supported local instance. ' : ''}
        For manual setup, use private server environment settings and restart the same instance.</p>}
      <p role="status" className="hint">{refreshing ? 'Reading server settings…' : <>
        {refreshed && 'Settings refreshed. '}{services.filter(g => g.configured).length} of {services.length} configurations found.
        This checks for settings only, not provider access.
      </>}</p>
      {!refreshing && <div className="actions report-actions">
        <DownloadFile name="sitefold-setup.txt" text={checklist(services, command)}>Download setup checklist</DownloadFile>
        <small>Includes setting names, never their values.</small>
      </div>}
    </section>
    <section className="card padded">
      <h2>Traffic, listings &amp; conversions</h2>
      <p>Open Traffic &amp; conversions after saving a site. Settings are not proof of access. Only the source you authorize is contacted.</p>
      <div className="feed-grid">
        <div className="feed">
          <h3>GA4 &amp; Firebase Analytics</h3>
          <p>Use the numeric GA4 property ID. Check web events in Analytics first. The linked Firebase property measures the same traffic.</p>
          <p>Yahoo and AI sources are labels on attributed visits, not direct connections to those platforms or proof of a citation.</p>
        </div>
        <div className="feed">
          <h3>Google Business Profile</h3>
          <p>For a verified location, <a className="link" target="_blank" rel="noreferrer" href={business}>request API access</a>.
            Enable Business Information and Business Profile Performance. Use the Google callback above and the numeric ID from locations/ID, not a Maps Place ID.</p>
          <p>The extra scope <code>{businessScope}</code> can edit listings. Sitefold only reads, asks separately each time and never saves the preview.</p>
        </div>
        <div className="feed">
          <h3>Bing Webmaster Tools</h3>
          <p>Verify the root site in <a className="link" target="_blank" rel="noreferrer" href={bing}>Bing Webmaster Tools</a>.
            Under Settings &gt; API Access register an OAuth Client with this exact redirect URI:</p>
          <code className="callback">{location.origin + bingCallbackPath}</code>
          <p>Set <code>SITEFOLD_BING_CLIENT_ID</code> and <code>SITEFOLD_BING_CLIENT_SECRET</code> privately on the server and restart.
            Only <code>webmaster.read</code> is requested.</p>
          {team?.trafficSetup && <small>{status(team.trafficSetup.bing)}</small>}
        </div>
        <div className="feed">
          <h3>Firestore &amp; Realtime Database</h3>
          <p>The operator can bind existing aggregate reports to this exact project using <code>SITEFOLD_FIREBASE_CONFIG</code>.
            Use a separate reporting project and a read-only identity. No Admin SDK key, individual records or writes.</p>
          {team?.trafficSetup && site && <details>
            <summary>Binding details for the operator</summary>
            <p>Instance: <code>{team.trafficSetup.instance}</code><br/>Workspace: {team.id} / Site: {site.id}<br/>{site.url}</p>
            <p>Configured: {team.trafficSetup.firebase.filter(f => f.siteId === site.id).map(f => f.engine).join(', ') || 'none'}.</p>
          </details>}
        </div>
      </div>
      <p className="hint">Without an API, use the blank aggregate CSV in the traffic dashboard. Enter totals only, not raw ad, CRM or customer files.
        Independent Business Profile counts stay in the browser.</p>
    </section>
    <DataForSeoSetup team={team} refresh={refresh}/>
    <div className="split">
      {guides.map(({ id, name, icon: Icon, configured, goal, setup, variables, check, alternative }) =>
        <section key={id} className="card padded">
          <div className="section-head">
            <h2><Icon size={19}/>{id === 'search' ? 'Google OAuth' : name}</h2>
            <span className={configured ? 'status-tag' : 'counter'}>{status(configured)}</span>
          </div>
          <p><strong>{goal}</strong></p>
          {configured === null ? <p>Local AI is disabled on private HTTPS servers.</p> : <>
            <p>{configured ? check : setup}</p>
            <details className="reading-note">
              <summary>Settings and test steps</summary>
              {configured && <p>{setup}</p>}
              {variables.map(key => <p key={key}><code>{key}</code></p>)}
              {!configured && <p>{check}</p>}
            </details>
          </>}
          <p className="muted">{alternative}</p>
          {id === 'search' && team && site && <a className="link" href={`#${team.id}/search/${site.id}`}>Open Search Console <ArrowRight/></a>}
          {id === 'localAI' && owner && configured && <>
            <button className="button" disabled={checking || refreshing} onClick={checkModel}>
              {checking ? 'Checking…' : 'Check local model'}
            </button>
            {checked && <p role="status">Model listed at {checked}. No inference was run.</p>}
            <Message text={error}/>
          </>}
        </section>)}
    </div>
  </div>
}
