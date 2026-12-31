import { useState } from 'react'
import { Activity, ArrowRight, BarChart3, Gauge, Plus, RefreshCw, Sparkles } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { googleCallbackPath } from './contracts.ts'
import type { Providers, Workspace } from './contracts.ts'
import { base, dateLabel, DownloadFile, errorMessage, Message, post } from './ui.tsx'

type Guide = {
  id: Exclude<keyof Providers, 'browser'>; name: string; icon: LucideIcon; goal: string; setup: string
  variables: string[]; check: string; alternative: string; callback?: string
}

function setupGuide(providers: Providers) {
  const guides: Guide[] = [
    {
      id: 'search', name: 'Search Console', icon: BarChart3,
      goal: 'See how clicks from Google changed.',
      setup: 'Enable the Search Console API. Create a Google OAuth web client with the exact redirect URI below.',
      callback: location.origin + googleCallbackPath,
      variables: ['SITEFOLD_GOOGLE_CLIENT_ID', 'SITEFOLD_GOOGLE_CLIENT_SECRET'],
      check: 'Choose a saved public site, then Google OAuth > Check property access. Leave traffic comparison off to check read access only.',
      alternative: 'Compare two Search Console exports and their dates instead.',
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
      check: 'Opt in on an authorized new audit. Look under Performance for the mobile lab result, not real visitor data.',
      alternative: 'Import a saved Lighthouse report in Web Vitals.',
    },
    {
      id: 'crux', name: 'Chrome UX Report', icon: Activity,
      goal: 'See how fast the page felt to real visitors.',
      setup: 'Enable the Chrome UX Report API and restrict a key to that API. The exact URL needs enough real visits.',
      variables: ['SITEFOLD_CRUX_API_KEY'],
      check: 'Opt in on an authorized new audit. Look under Performance for phone field data. Missing data is not a bad score.',
      alternative: 'Import a saved CrUX page record in Web Vitals.',
    },
  ]
  return guides.map(guide => ({
    ...guide, configured: guide.id === 'localAI' && location.protocol !== 'http:' ? null : providers[guide.id],
  }))
}

const status = (configured: boolean | null) =>
  configured === null ? 'Disabled here' : configured ? 'Settings found' : 'Not configured'

const measurements = 'Opting in sends the starting URL to all configured Google measurement services. Google quotas apply.'

function checklist(services: ReturnType<typeof setupGuide>) {
  return [
    `Sitefold | Setup checklist for ${location.origin}`,
    'Choose only the services you need. This list shows settings, not verified access.',
    'Set the listed names privately in the server environment. Never put values in this checklist, chat or source control.',
    'Restart only this instance with the same port and data directory. Open Connections > Recheck settings.',
    'Only a workspace owner can request a provider check. ' + measurements,
    ...services.map(service => [
      `${service.name} | ${status(service.configured)}`, service.goal, service.setup, service.callback,
      `Settings: ${service.variables.join(', ')}`, `Test: ${service.check}`, `Without a connection: ${service.alternative}`,
    ].filter(Boolean).join('\n')),
    'To disable a connection, remove its settings and restart this instance.',
  ].join('\n\n')
}

export function Connections({ team, providers, start, reload, refreshing }: {
  team: Workspace; providers: Providers; start: () => void; reload: () => void; refreshing: boolean
}) {
  const [refreshed, setRefreshed] = useState(false)
  const [checking, setChecking] = useState(false)
  const [checked, setChecked] = useState('')
  const [error, setError] = useState('')
  const owner = team.role === 'owner'
  const guides = setupGuide(providers)
  const services = guides.filter(g => g.configured !== null)

  function recheck() {
    setChecked('')
    setError('')
    setRefreshed(true)
    reload()
  }
  async function checkModel() {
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
        <p className="muted lead">All services are optional. Only workspace owners can request provider checks.</p>
      </div>
      <button className="button" disabled={refreshing || checking} onClick={recheck}>
        <RefreshCw className={refreshing ? 'spin' : ''}/>Recheck settings
      </button>
    </div>
    <section className="card padded">
      <h2>Start with one goal</h2>
      <ol className="setup-steps">
        <li><strong>Choose a service</strong>You can also use the alternatives below without any keys.</li>
        <li><strong>Set it up privately</strong>Use the server environment. Keep keys out of the browser, reports and chat.</li>
        <li><strong>Restart and recheck</strong>Keep the same port and data folder. Recheck settings here, then test access as owner.</li>
      </ol>
      <p role="status" className="hint">{refreshing ? 'Reading server settings…' : <>
        {refreshed && 'Settings refreshed. '}{services.filter(g => g.configured).length} of {services.length} services configured.
        This checks for settings only, not provider access.
      </>}</p>
      {!refreshing && <div className="actions report-actions">
        <DownloadFile name="sitefold-setup.txt" text={checklist(services)}>Download setup checklist</DownloadFile>
        <small>Includes setting names, never their values.</small>
      </div>}
    </section>
    <div className="split">
      {guides.map(({ id, name, icon: Icon, configured, goal, setup, variables, check, alternative, callback }) =>
        <section key={id} className="card padded">
          <div className="section-head">
            <h2><Icon size={19}/>{name}</h2>
            <span className={configured ? 'demo-tag' : 'counter'}>{status(configured)}</span>
          </div>
          <p><strong>{goal}</strong></p>
          {configured === null ? <p>Local AI is disabled on private HTTPS servers.</p> : <>
            <p>{configured ? check : setup}</p>
            {callback && <><b>Redirect URI</b><code className="callback">{callback}</code></>}
            <details className="reading-note">
              <summary>Settings and test steps</summary>
              {configured && <p>{setup}</p>}
              {variables.map(key => <p key={key}><code>{key}</code></p>)}
              {!configured && <p>{check}</p>}
            </details>
          </>}
          <p className="muted">{alternative}</p>
          {id === 'search' && <a className="link" href={`#${team.id}/search`}>Open Search Console <ArrowRight/></a>}
          {id === 'localAI' && owner && configured && <>
            <button className="button" disabled={checking || refreshing} onClick={checkModel}>
              {checking ? 'Checking…' : 'Check local model'}
            </button>
            {checked && <p role="status">Model listed at {checked}. No inference was run.</p>}
            <Message text={error}/>
          </>}
        </section>)}
    </div>
    <section className="card padded">
      <h2>Google speed checks</h2>
      <p>{measurements}</p>
      <div className="actions">
        {owner && (providers.pageSpeed || providers.crux) && <button className="button" onClick={() => start()}><Plus/>New audit</button>}
        <a className="link" href={`#${team.id}/vitals`}>Open Web Vitals <ArrowRight/></a>
      </div>
    </section>
  </div>
}
