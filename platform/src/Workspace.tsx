import { useState } from 'react'
import type { FormEvent } from 'react'
import { Archive, ArrowRight, CalendarClock, ChevronRight, Globe, LockKeyhole, Plus, UserRound } from 'lucide-react'
import { activeMinutes, assetLimit, atlasUrl, auditMode, exampleUrl, fullLimit, isExample, localPageLimits, pageLimits,
  peerUrl, pendingRun, plans, sitemapLimit } from './contracts.ts'
import type { Plan, Providers, Schedule, Site, Workspace } from './contracts.ts'
import { MonitorView } from './MonitorView.tsx'
import { base, dateLabel, Dialog, errorMessage, go, Message, Paged, post, shortUrl, Status } from './ui.tsx'

export function AuthDialog({ register, registration, close, done }: {
  register: boolean; registration: boolean; close: () => void; done: () => void
}) {
  const [create, setCreate] = useState(register)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true)
    try {
      await post('/api/session', { name: data.get('name'), password: data.get('password'), create })
      done()
    } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <Dialog title={create ? 'Create a local account' : 'Sign in to Sitefold'} close={close}>
    <p className="muted">{create ? 'Your own workspace keeps websites, reports and team access separate from the example.' :
      'Use an account created on this server.'} {registration ? 'No email or payment required.' : 'Registration is closed.'}</p>
    <form className="form" onSubmit={submit}>
      <label className="field">Username<input autoFocus name="name" autoComplete="username" minLength={3} maxLength={32}
        pattern="[a-zA-Z0-9_\-]{3,32}" title="3 to 32 letters, numbers, underscores or hyphens" required/></label>
      <label className="field">Password<input type="password" name="password" autoComplete={create ? 'new-password' : 'current-password'}
        required minLength={12} maxLength={128} placeholder="At least 12 characters"/></label>
      <Message text={error}/>
      <button className="button primary" disabled={busy}><LockKeyhole/>{create ? 'Create account' : 'Sign in'}</button>
      {registration && <button type="button" className="link centered" onClick={() => { setCreate(!create); setError('') }}>
        {create ? 'Already have an account? Sign in' : 'Create a local account'}</button>}
    </form>
  </Dialog>
}

type WorkProps = { team: Workspace; refresh: () => void; start: (url?: string) => void }

function PageBudget({ team, value, change, label }: {
  team: Workspace; value: number; change: (value: number) => void; label: string
}) {
  const choices = team.localAudits ? localPageLimits : pageLimits.filter(n => n <= plans[team.plan].pages)
  return <label className="field">{label}<select name="pages" value={value} onChange={event => change(Number(event.target.value))}>
    {!choices.includes(value) && <option value={value}>Saved limit / {value} URLs</option>}
    {choices.map(n => <option key={n} value={n}>{n === 1 ? 'Starting URL only' :
      `${team.localAudits ? auditMode(n) + ' / ' : ''}Up to ${n.toLocaleString('en-US')} URLs`}</option>)}
  </select></label>
}

export function AuditDialog({ url, team, examples, providers, close, refresh }: Omit<WorkProps, 'start'> & {
  url: string; examples: boolean; providers: Providers; close: () => void
}) {
  const [address, setAddress] = useState(url)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const demo = isExample(address.trim())
  const configured = (providers.pageSpeed || providers.crux) && team.role === 'owner'
  const savedLimit = team.sites.find(s => s.url === url)?.limitPages ?? 5
  const [budget, setBudget] = useState(Math.min(savedLimit, team.localAudits ? fullLimit : plans[team.plan].pages))
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    const data = new FormData(event.currentTarget)
    const measurements = { pageSpeed: data.has('pageSpeed'), crux: data.has('crux') }
    try {
      const result = await post<{ id: number }>(`${base(team.id)}/audits`, {
        url: address, authorized: data.has('authorized'), google: measurements.pageSpeed || measurements.crux,
        measurements, examples: demo, limitPages: budget,
        browser: data.has('browser'), expand: budget === fullLimit || data.has('expand'),
      })
      if (demo && !examples) {
        location.assign(`/?examples=${team.id}#${team.id}/report/${result.id}`)
        return
      }
      refresh()
      go(team.id, `report/${result.id}`)
      close()
    } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <Dialog title="New website audit" close={close}>
    <p className="muted">Check public URLs on one origin. Redirects and blocked URLs count toward the budget.
      {team.localAudits ? ' No monthly or website quota. Choose Quick (5), Standard (100), Deep (1,000) or Full website (up to 5,000).' :
        ' Each accepted run uses one monthly audit.'}</p>
    <form className="form" onSubmit={submit}>
      <label className="field">Website URL<input autoFocus readOnly={examples} value={address} onChange={e => setAddress(e.target.value)}
        required maxLength={2048} inputMode="url" placeholder="https://yourwebsite.com"/></label>
      <PageBudget label="Page limit" team={team} value={budget} change={setBudget}/>
      {!demo && team.localAudits && <p className="hint">{budget === fullLimit && 'Follow eligible discoveries until the queue empties or a safeguard stops collection. '}
        At one request per second, {budget} page requests need at least {budget >= 60 ? `${Math.ceil(budget / 60)} min (rounded up)` : `${budget} s`}.
        Allow extra time for robots, sitemaps and site delays. Active crawl cap: {activeMinutes(budget)} min.</p>}
      {demo ? <p className="hint">This is an offline example. No external requests will be made.</p> :
        <label className="check" key={`${address}-${budget}`}><input type="checkbox" required name="authorized"/>
          I have permission to check up to {budget} public URLs on this website. The URL contains no private data or query parameters.</label>}
      <fieldset className="audit-options" key={`options-${address}`}>
        <legend>Optional checks for this run</legend>
        <label className="check" key={String(budget === fullLimit)}><input type="checkbox" name="expand"
          defaultChecked={budget === fullLimit} disabled={budget === fullLimit}/>
          Follow sitemap indexes and additional maps (up to {sitemapLimit} files on this origin).</label>
        {providers.browser && team.role === 'owner' && <label className="check"><input type="checkbox" name="browser"/>
          Run offline Lighthouse and JavaScript on the starting page. I trust its scripts and authorize up to {assetLimit} extra asset requests.</label>}
        {!demo && (configured ? <>
          {providers.pageSpeed && <label className="check"><input type="checkbox" name="pageSpeed"/>
            Send the starting URL to PageSpeed Insights for a mobile lab test. Google may load the page and its resources.</label>}
          {providers.crux && <label className="check"><input type="checkbox" name="crux"/>
            Send the starting URL to CrUX for real phone visitor measurements, if available.</label>}
          <small>Google quotas apply only to the services selected for this run.</small>
        </> : <p className="hint">Use Web Vitals imports or configure Google keys in Connections. Offline replay is a lab check only.</p>)}
      </fieldset>
      <Message text={error}/>
      <button className="button primary" disabled={busy}>{busy ? 'Starting…' : 'Start audit'}<ArrowRight/></button>
      <details open={examples || demo}><summary>Practice with offline examples</summary><div className="actions demo-choices">
        {address !== exampleUrl && <button type="button" className="link" onClick={() => { setAddress(exampleUrl); setError('') }}>Use the offline example instead</button>}
        {address !== peerUrl && <button type="button" className="link" onClick={() => { setAddress(peerUrl); setError('') }}>Use Harbor example</button>}
        {team.localAudits && address !== atlasUrl && <button type="button" className="link"
          onClick={() => { setAddress(atlasUrl); setBudget(fullLimit); setError('') }}>Try Atlas (1,201 offline URLs)</button>}
      </div></details>
    </form>
  </Dialog>
}

function Monitor({ site, team, refresh, start }: WorkProps & { site: Site }) {
  const [schedule, setSchedule] = useState<Schedule>(site.schedule)
  const [budget, setBudget] = useState(site.limitPages)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      await post(`${base(team.id)}/sites/${site.id}/schedule`, { schedule, authorized: data.has('authorized'), limitPages: budget })
      refresh()
    } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <section className="card padded">
    <h2>Schedule / {shortUrl(site.url)}</h2>
    <p className="muted">{site.nextRun ? `${site.schedule} / Next: ${dateLabel(site.nextRun)}` : 'Monitoring off'} &middot; Up to {site.limitPages} URLs</p>
    {site.scheduleError && <Message text={`Last check skipped: ${site.scheduleError}`}/>}
    {!team.id ? <button className="link" onClick={() => start()}>Create a workspace to schedule checks <ArrowRight/></button> :
      team.role === 'owner' && <form className="form" onSubmit={submit}>
        <div className="segmented">{(['off', 'daily', 'weekly'] as const).map(period => <button key={period}
          type="button" aria-pressed={schedule === period} onClick={() => setSchedule(period)}>{period}</button>)}</div>
        {schedule !== 'off' && team.localAudits && <PageBudget label="Schedule limit" team={team} value={budget} change={setBudget}/>}
        {(schedule !== site.schedule || (schedule !== 'off' && budget !== site.limitPages)) && <>
          {schedule !== 'off' && <label className="check" key={`${schedule}-${budget}`}><input type="checkbox" name="authorized" required/>
            I authorize {schedule} checks of up to {budget} URLs{budget === fullLimit && ` and up to ${sitemapLimit} sitemap files`}.</label>}
          <div><button className="button primary" disabled={busy}>Save schedule</button></div>
        </>}
        <Message text={error}/>
      </form>}
  </section>
}

export function Projects({ page, initialSite, examples, ...props }: WorkProps & {
  page: 'sites' | 'history' | 'monitoring'; initialSite: number; examples: boolean
}) {
  const { team, start, refresh } = props
  const [filter, setFilter] = useState(initialSite)
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState<Site>()
  const sites = team.sites.filter(s => !s.archived)
  const editor = !team.id || team.role !== 'viewer'
  const history = page === 'history'
  const monitor = page === 'monitoring'
  const chosen = sites.find(site => site.id === filter) ?? sites[0]
  const limits = plans[team.plan]
  async function archive(site: Site) {
    try {
      await post(`${base(team.id)}/sites/${site.id}/archive`)
      setConfirm(undefined)
      refresh()
    } catch (error) { setError(errorMessage(error)) }
  }
  return <div className="stack">
    <div className="heading">
      <div><h1>{history ? 'Audit history' : monitor ? 'Monitoring' : 'Websites'}</h1>
        <p className="lead muted">{history ? 'All manual and scheduled runs, including archived websites.' :
          monitor ? 'Runs while the server is on. Missed intervals run once on restart. No browser or Google measurements. Full website includes additional sitemaps.' :
          examples ? 'These websites are synthetic. No requests are sent to Google or a public website.' :
          team.localAudits ? `${sites.length} active websites / Only saved observations are shown here.` :
            `${sites.length} active websites / Workspace limits: ${limits.sites} sites, ${team.used} of ${limits.runs} audits this month, including examples`}</p>
      </div>
      {editor && <div className="actions">
        {!examples && !history && !monitor && sites.length > 0 && <a className="button" href={`#${team.id}/connections`}>Connect a website</a>}
        <button className="button primary" onClick={() => start()}><Plus/>New audit</button>
      </div>}
    </div>
    {history && team.runs.length > 0 ? <>
      <label className="field narrow">Website<select value={filter} onChange={e => setFilter(Number(e.target.value))}>
        <option value={0}>All websites</option>
        {team.sites.map(s => <option value={s.id} key={s.id}>{shortUrl(s.url)}{s.archived ? ' (archived)' : ''}</option>)}</select>
      </label>
      <div className="card">
        <Paged rows={team.runs.filter(run => !filter || run.siteId === filter)} key={filter}>{run => {
          const site = team.sites.find(s => s.id === run.siteId)
          return site && <button className="history-row" key={run.id} onClick={() => go(team.id, `report/${run.id}`)}>
            <span><strong>{shortUrl(site.url)}</strong><small>{dateLabel(run.created)} / {run.source} / #{run.id}</small></span>
            <Status run={run}/><span>{run.findings === null ? run.progress : `${run.pages} URLs / ${run.findings} findings`}</span>
            <ChevronRight size={17}/>
          </button>
        }}</Paged>
      </div>
    </> : history ? <div className="card empty"><h2>No audits yet</h2>
      <p>Saving a website or connecting a data source does not start an audit.</p>
    </div> : !sites.length ? <div className="card empty">
      <div className="site-tile"><Globe/></div><h2>Start with a website</h2>
      <p>{examples ? 'Practice without external requests.' :
        'Save an address to connect your data without crawling. A technical audit works without a Google account.'}</p>
      {editor && (examples ? <button className="button" onClick={() => start(exampleUrl)}>Try the example</button> :
        <a className="button primary" href={`#${team.id}/connections`}>Connect a website <ArrowRight/></a>)}
    </div> : monitor && chosen ? <>
      <MonitorView team={team} sites={sites} site={chosen} refresh={refresh} choose={setFilter}/>
      <Monitor key={`${chosen.id}-${chosen.schedule}-${chosen.limitPages}`} site={chosen} {...props}/>
    </> :
      <div className="site-grid">{sites.map(site => {
        const run = team.runs.find(r => r.siteId === site.id)
        return <section className="card padded site-card" key={site.id}>
          <div className="section-head"><span className="site-tile"><Globe/></span>
            {team.role === 'owner' && <button className="icon" title="Archive website" aria-label={`Archive ${site.url}`}
              onClick={() => { setError(''); setConfirm(site) }}><Archive size={17}/></button>}</div>
          <h2>{shortUrl(site.url)}</h2>
          {!examples && <a className="link" href={`#${team.id}/connections/${site.id}`}>Data sources <ArrowRight/></a>}
          {!run && <>
            <p>No technical audit yet. Saved measurements are separate from audit findings.</p>
            <div className="section-head">
              <a className="link" href={`#${team.id}/review/${site.id}`}>Site review <ArrowRight/></a>
              {editor && <button className="button" onClick={() => start(site.url)}>Run audit</button>}
            </div>
          </>}
          {run && <><div className="meta"><Status run={run}/><span>{dateLabel(run.created)}</span></div>
            <p>{run.findings === null ? run.progress : `${run.pages} URLs / ${run.findings} findings / ${run.high} high priority`}</p>
            {!!site.tracked && <p>{site.tracked} tracked {site.tracked === 1 ? 'fix' : 'fixes'}</p>}
            {!!site.openAlerts && <a className="link" href={`#${team.id}/monitoring/${site.id}`}>{site.openAlerts} open {site.openAlerts === 1 ? 'alert' : 'alerts'} <ArrowRight/></a>}
            {site.nextRun && <span className="meta"><CalendarClock size={15}/>Next run: {dateLabel(site.nextRun)}</span>}
            <div className="section-head"><div className="actions">
              <a className="link" href={`#${team.id}/review/${site.id}`}>Site review <ArrowRight/></a>
              <button className="link" onClick={() => go(team.id, `report/${run.id}`)}>View audit</button>
            </div>
              {team.id > 0 && editor && <button className="button" disabled={pendingRun(run)}
                onClick={() => start(site.url)}>Run again</button>}</div>
          </>}
        </section>
      })}</div>}
    {confirm && <Dialog title="Archive website" close={() => setConfirm(undefined)}>
      <p>Stop monitoring {shortUrl(confirm.url)} and hide it from active websites. Reports stay in history.
        {' '}{examples ? 'Audit this example again' : 'Save the same URL in Connections'} to restore it.</p>
      <Message text={error}/><button className="button primary" onClick={() => archive(confirm)}>Archive website</button>
    </Dialog>}
  </div>
}

export function Settings({ team, refresh, start, providers }: WorkProps & { providers: Providers }) {
  const owner = team.role === 'owner'
  const [plan, setPlan] = useState<Plan>(team.plan)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function save(path: 'settings' | 'members', body: unknown) {
    setBusy(true)
    setNotice('')
    setError('')
    try {
      await post(`${base(team.id)}/${path}`, body)
      refresh()
      setNotice(path === 'settings' ? 'Workspace settings saved.' : 'Team access updated.')
    } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <div className="stack">
    <div><h1>Team &amp; plan</h1><p className="lead muted">{team.localAudits ?
      `${team.localTools ? 'Local' : 'Extended'} crawling has no website or monthly quota. Plans control team size and PDF branding only.` :
      'Plans enforce limits without charging money. Usage resets on the first of each UTC month.'}</p></div>
    {!team.id ? <section className="card padded"><h2>Example workspace</h2>
      <p>Create your own workspace to save websites, work with a team and customize PDF reports.</p>
      <button className="button primary" onClick={() => start()}>Get started <ArrowRight/></button></section> : <>
      <section className="card padded">
        <h2>Workspace settings</h2>
        <p>{team.used}{!team.localAudits && ` of ${plans[team.plan].runs}`} audits this UTC month, including examples, queued, scheduled and failed runs.</p>
        <form className="form" onSubmit={event => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          void save('settings', { name: data.get('name'), plan, brand: data.get('brand') || '' })
        }}>
          <label className="field">Workspace name<input name="name" defaultValue={team.name} disabled={!owner} maxLength={60} required/></label>
          <div className="split">{(['Starter', 'Studio'] as const).map(key => {
            const limits = plans[key]
            return <button className="plan" key={key} type="button" disabled={!owner} aria-pressed={plan === key} onClick={() => setPlan(key)}>
              <strong>{key}</strong><span>{team.localAudits ? key === 'Studio' ? 'Custom PDF name' : 'Sitefold PDF name' :
                `${limits.sites} sites / ${limits.runs} runs per month`}</span>
              <span>{!team.localAudits && `${limits.pages} URLs per run / `}{limits.seats} seat{limits.seats > 1 && 's'}</span>
            </button>
          })}</div>
          {plan === 'Studio' && <label className="field">White-label PDF name<input name="brand" disabled={!owner}
            maxLength={60} defaultValue={team.brand} placeholder="Sitefold"/></label>}
          {owner && <div><button className="button primary" disabled={busy}>Save settings</button></div>}
        </form>
      </section>
      <Message text={error}/>{notice && <p role="status" className="hint">{notice}</p>}
      <section className="card padded"><h2>Team access</h2>
        <p className="muted">Viewers can read and export saved reports. Editors can also audit websites, review alerts and import specialist evidence.
          Only owners can authorize providers including paid DataForSEO reports, import traffic totals, preview Business Profile or control schedules, local source selection, browser replay, local AI and plans.</p>
        {team.members.map(m => <div className="member" key={m.name}><UserRound size={16}/><strong>{m.name}</strong>
          <span>{m.role}</span>{owner && m.role !== 'owner' &&
            <button className="link" disabled={busy} onClick={() => save('members', { name: m.name, role: 'remove' })}>Remove</button>}</div>)}
        {owner && team.plan === 'Studio' && <form className="member-form" onSubmit={event => {
          event.preventDefault()
          void save('members', Object.fromEntries(new FormData(event.currentTarget)))
        }}>
          <label className="field">Existing local username<input name="name" required/></label>
          <label className="field">Role<select name="role"><option>viewer</option><option>editor</option></select></label>
          <button className="button" disabled={busy}>Add or update</button>
        </form>}
      </section>
    </>}
    <section className="card padded">
      <div className="section-head"><h2>Optional connections</h2>
        <a className="link" href={`#${team.id}/connections`}>Setup guide <ArrowRight/></a>
      </div>
      <p className="muted">Configure providers on the server, never in a report. Settings do not verify access. Authorize each read separately in Connections.</p>
      <dl className="readings">
        <dt>Google OAuth (Search Console, URL Inspection, GA4, optional Business Profile)</dt><dd>{providers.search ? 'Settings found' : 'Not configured'}</dd>
        {team.trafficSetup && <>
          <dt>Bing Webmaster Tools</dt><dd>{team.trafficSetup.bing ? 'Settings found' : 'Not configured'}</dd>
          <dt>Firebase reporting</dt><dd>{team.trafficSetup.firebase.length ? 'Check bindings in Connections' : 'Not configured'}</dd>
        </>}
        {team.seoSetup && <><dt>DataForSEO (paid, manual)</dt><dd>{team.seoSetup.maxCostUsd === null ? 'Not configured' : 'Settings found'}</dd></>}
        <dt>PageSpeed Insights</dt><dd>{providers.pageSpeed ? 'Configured' : 'Not configured'}</dd>
        <dt>Chrome UX Report</dt><dd>{providers.crux ? 'Configured' : 'Not configured'}</dd>
        <dt>Browser replay</dt><dd>{providers.browser ? 'Owner opt-in' : 'Disabled'}</dd>
        <dt>Local AI drafts</dt><dd>{location.protocol === 'https:' ? 'Disabled' : providers.localAI ? 'Configured' : 'Not configured'}</dd>
      </dl>
    </section>
  </div>
}
