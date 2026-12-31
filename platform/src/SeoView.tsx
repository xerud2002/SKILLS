import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowRight, Moon, Plus, Sun } from 'lucide-react'
import { evidenceNames, isExample } from './contracts.ts'
import type { Evidence, EvidenceItem, Site, Workspace } from './contracts.ts'
import { aiPlatforms, engines, isMarket, isSeoKind, labsLimits, markets, seoNames, seoReading, seoTarget, supportsChatGPT, supportsYahoo } from './seo.ts'
import type { KeywordHint, Market, SeoKind, SeoQuote, SeoReceipt, SeoReport } from './seo.ts'
import { base, dateLabel, DownloadFile, errorMessage, go, Loading, Message, Paged, post, shortUrl, useRemote } from './ui.tsx'

const usd = (value: number) => `$${value.toFixed(6)}`
const number = (value: number | null) => value === null ? 'Unknown' : value.toLocaleString('en-US', { maximumFractionDigits: 2 })
const descriptions = {
  visibility: 'DataForSEO Labs snapshot of Google organic rankings in the top 3, 10 and 100 and estimated monthly traffic for the domain, not just the starting page.',
  keywords: `Up to ${labsLimits.keywords} Google organic rankings from DataForSEO Labs ordered by estimated monthly searches. Run an audit first to match more pages.`,
  competitors: `Up to ${labsLimits.competitors} domains with shared Google organic keywords, ordered by overlap. No competitor website is crawled.`,
  backlinks: 'One global summary of live links, including subdomains and indirect links. Internal backlinks are excluded.',
  serp: 'One live organic search, first page only (depth 10, or 6 on Yahoo). Check the exact website hostname locally.',
  ai: 'One aggregate for the domain and subdomains in the selected AI source index. This does not send a prompt or fetch answers.',
}

function ReportForm({ team, site, saved }: { team: Workspace; site: Site; saved: (receipt: SeoReceipt) => void }) {
  const [kind, setKind] = useState<SeoKind>('visibility')
  const [market, setMarket] = useState<Market>()
  const [quote, setQuote] = useState<SeoQuote>()
  const [approved, setApproved] = useState(false)
  const [busy, setBusy] = useState<'preview' | 'paid'>()
  const [error, setError] = useState('')
  const path = `${base(team.id)}/sites/${site.id}/dataforseo`
  const configured = team.seoSetup?.maxCostUsd != null
  function reset() {
    setQuote(undefined)
    setApproved(false)
    setError('')
  }
  useEffect(() => {
    if (!quote?.state) return
    const timer = setTimeout(() => {
      setQuote(undefined)
      setApproved(false)
      setError('This preview expired. Preview the cost again before authorizing a report.')
    }, 600_000)
    return () => clearTimeout(timer)
  }, [quote])
  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = new FormData(event.currentTarget)
    reset()
    setBusy('preview')
    try {
      setQuote(await post<SeoQuote>(`${path}/quote`, Object.fromEntries(form)))
    } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(undefined) }
  }
  async function run() {
    if (!quote?.state || !approved || busy) return
    reset()
    setBusy('paid')
    try {
      saved(await post<SeoReceipt>(path, { state: quote.state, estimateUsd: quote.estimateUsd, authorized: approved }))
    } catch (error) {
      setError(`${errorMessage(error)} No automatic retry. Check saved reports and provider billing before starting again.`)
    } finally { setBusy(undefined) }
  }
  return <form className="form" aria-busy={!!busy} onSubmit={preview}>
    {!configured && <p className="hint">No DataForSEO settings. You can preview costs without an account.
      {' '}<a className="link" href={`#${team.id}/connections/${site.id}`}>Set up DataForSEO <ArrowRight/></a></p>}
    <fieldset className="stack" disabled={!!busy} onChange={reset}>
      <legend>One DataForSEO request</legend>
      <div className="form-grid">
        <label className="field">Research report<select name="kind" value={kind} onChange={event => {
          const next = event.target.value
          if (isSeoKind(next)) setKind(next)
        }}>
          {Object.entries(seoNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        {kind !== 'backlinks' && <label className="field">Market<select name="market" required value={market ?? ''}
          onChange={event => setMarket(isMarket(event.target.value) ? event.target.value : undefined)}>
          <option value="">Choose country and language</option>
          {Object.entries(markets).map(([key, entry]) => <option key={key} value={key}>{entry.label}</option>)}
        </select></label>}
        {kind === 'serp' && <>
          <label className="field">Search engine<select key={market} name="engine">
            {Object.entries(engines).filter(([key]) => key !== 'yahoo' || (market && supportsYahoo(market)))
              .map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select></label>
          <label className="field">Device<select name="device"><option value="mobile">Mobile</option><option value="desktop">Desktop</option></select></label>
          <label className="field full">Public search topic<input required name="term" maxLength={80} autoComplete="off" spellCheck={false}/>
            <small>Use plain public words, not search logs, URLs, names, operators or personal data. The topic is not saved.
              DataForSEO keeps search results for 30 days.</small></label>
        </>}
        {kind === 'ai' && <label className="field">AI source<select key={market} name="platform">
          {Object.entries(aiPlatforms).filter(([key]) => key !== 'chat_gpt' || (market && supportsChatGPT(market)))
            .map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>}
      </div>
      {market && ((kind === 'ai' && !supportsChatGPT(market)) || (kind === 'serp' && !supportsYahoo(market))) &&
        <small>{kind === 'ai' ? 'ChatGPT' : 'Yahoo'} is not in the supported list for this market.</small>}
      <p>{descriptions[kind]}</p>
      <div className="actions"><button type="submit" className="button">{busy === 'preview' ? 'Calculating...' : 'Preview cost'}</button>
        <small>Local estimate only. No API request.</small></div>
    </fieldset>
    {quote && <>
      <div className="hint" role="status">
        <strong>Estimated cost: {usd(quote.estimateUsd)} USD</strong> for one {seoNames[kind]} report.
        {quote.maxCostUsd !== null && <> Estimate ceiling: {usd(quote.maxCostUsd)}.</>}
        <p>{kind === 'serp' ? `Send the public topic, engine, market and device. Match ${quote.target} locally.` :
          `Send ${quote.target}${kind === 'backlinks' ? ' only' : kind === 'ai' ? ', market and AI source' : ' and market'}, not the website path.`}</p>
        <p>Prices reviewed 31 Dec 2026. Actual charges can differ.</p>
        {quote.state ? <>Check your <a className="link" href="https://app.dataforseo.com/api-settings" target="_blank" rel="noreferrer">daily limit</a>.
          {' '}This preview expires in 10 minutes. No automatic retries.</> : quote.maxCostUsd === null ?
          'Paid requests are disabled. Configure this workspace first.' : 'Above the configured estimate ceiling. Request blocked.'}
      </div>
      {quote.state && <>
        <label className="check"><input type="checkbox" checked={approved} onChange={event => setApproved(event.target.checked)}/>
          I set a daily limit (UTC), authorize the disclosure and one charge to the configured DataForSEO account, and can share this summary with my workspace.</label>
        <div className="actions"><button type="button" className="button primary" onClick={run} disabled={!approved}>Run one paid report <ArrowRight/></button></div>
      </>}
    </>}
    {busy === 'paid' && <p role="status">Waiting for DataForSEO. Leaving will not cancel the charge. Check history before repeating.</p>}
    <Message text={error}/>
  </form>
}

function Figures({ metrics }: { metrics: Record<string, number | null> }) {
  return <dl className="indicators">{Object.entries(metrics).map(([name, value]) =>
    <div className="card" key={name}><dt>{name}</dt><dd>{number(value)}</dd></div>)}</dl>
}

function Keywords({ report, hints }: { report: Extract<SeoReport, { kind: 'keywords' }>; hints: KeywordHint[] | undefined }) {
  const [near, setNear] = useState(false)
  const rows = report.rows.map((row, i) => ({ ...row, hint: hints?.[i], row: i + 1 }))
    .filter(row => !near || (row.rank >= 4 && row.rank <= 20))
  return <>
    <p>{hints?.length ? 'Only you see the temporary keyword labels and unmatched paths for five minutes or until you leave. ' : ''}
      History keeps row numbers, not search terms. Only exact starting URLs or pages in the latest audit are saved.</p>
    <label className="check"><input type="checkbox" checked={near} onChange={e => setNear(e.target.checked)}/>Show only positions 4 to 20</label>
    {!rows.length ? <p role="status">No matching keyword rows in this sample.</p> :
      <div className="table-wrap seo-rows" tabIndex={0} role="region" aria-label="Organic keyword opportunities">
        <table><thead><tr><th>Row / topic</th><th>Rank</th><th>Est. searches/mo</th><th>Difficulty / 100</th><th>Ranking page</th><th>Updated</th></tr></thead>
          <tbody><Paged key={String(near)} rows={rows} columns={6}>{r => {
            const page = r.page ?? r.hint?.page
            return <tr key={r.row}><th scope="row">#{r.row} {r.hint?.label ?? ''}</th>
              <td>{r.rank}</td><td>{number(r.volume)}</td><td>{number(r.difficulty)}</td>
              <td>{page ? shortUrl(page) : 'No page matched'}{page && !r.page && <small>Preview only</small>}</td>
              <td>{r.updated ? dateLabel(r.updated) : 'Unknown'}</td></tr>
          }}</Paged></tbody>
        </table>
      </div>}
    <p>Check pages near the top 10 against Search Console impressions and clicks. If demand is relevant, review titles, missing answers
      and internal links before editing. Rankings alone are not a diagnosis.</p>
  </>
}

function Results({ report, hints }: { report: SeoReport; hints: KeywordHint[] | undefined }) {
  switch (report.kind) {
    case 'visibility': return <>
      <Figures metrics={{ 'Top 3': report.top3, 'Top 10': report.top10, 'Top 100': report.top100, 'Est. traffic/mo': report.etv }}/>
      <p>Position groups overlap. Do not add them. Traffic is modeled from searches and click rates, not Google Analytics sessions.</p>
      <p>Check Ranked keywords &amp; pages for opportunities. For actual clicks, use Search Console.</p>
    </>
    case 'keywords': return <Keywords report={report} hints={hints}/>
    case 'competitors': return <>
      {!!report.rows.length && <div className="table-wrap seo-rows" tabIndex={0} role="region" aria-label="Organic competition">
        <table><thead><tr><th>Domain</th><th>Shared keywords</th><th>Avg. shared rank</th><th>Est. domain traffic/mo</th></tr></thead>
          <tbody>{report.rows.map(row => <tr key={row.domain}><th scope="row">{row.domain}</th><td>{row.shared}</td>
            <td>{number(row.average)}</td><td>{number(row.etv)}</td></tr>)}</tbody>
        </table>
      </div>}
      <p>Overlap is not market share. Check whether leading domains serve the same audience. Compare topic coverage and page purpose,
        not just domain-wide traffic estimates.</p>
    </>
    case 'backlinks': return <>
      <Figures metrics={{ 'Live backlinks': report.links, 'Referring domains': report.domains, 'Main domains': report.roots, 'Broken backlinks': report.broken }}/>
      <p>DataForSEO counts referring subdomains separately. The main-domain figure groups them. This link index is not a complete list of links.</p>
      <p>{report.broken ? 'Check broken destinations against your audit and intended redirect map. Repair only verified targets.' :
        'Review relevant referring sites before drawing quality conclusions. Do not remove links based on a count.'}</p>
    </>
    case 'serp': return <>
      <p>{engines[report.engine]} / {report.device} / {dateLabel(report.observed)}. Requested depth: {report.depth}.
        {' '}{report.organic} organic results assessed. {report.page && `Matched page: ${report.page}`}</p>
      <p>Keep this report number with the topic in your private notes. Missing from one search does not mean deindexed.
        For Google, confirm with URL Inspection.</p>
    </>
    case 'ai': return <>
      <Figures metrics={{ 'Source mentions': report.mentions, 'Est. AI search volume': report.volume }}/>
      <p>{aiPlatforms[report.platform]} source coverage includes subdomains. This database sample does not prove an exact citation or a visit.
        Review collected answers in AI citations. Check attributed visits separately in GA4.</p>
    </>
  }
}

function SavedSeo({ team, site, entry, hints }: { team: Workspace; site: Site; entry: EvidenceItem; hints: KeywordHint[] | undefined }) {
  const { data, error } = useRemote<Evidence>(`${base(team.id)}/evidence/${entry.id}`)
  if (error) return <Message text={error}/>
  if (!data) return <Loading text="Reading SEO report"/>
  if (data.kind !== 'seo' || data.result.target !== seoTarget(site.url, data.result.kind) || entry.siteId !== site.id) {
    return <Message text="This SEO report does not match the selected website."/>
  }
  const report = data.result
  return <section className="card padded">
    <div className="section-head">
      <h2>#{entry.id} / {entry.source}</h2>
      <DownloadFile name={`seo-${entry.id}.json`} text={JSON.stringify({ ...entry, result: report }, null, 2)}>Summary JSON</DownloadFile>
    </div>
    <p>{report.target} &middot; Saved {dateLabel(entry.created)} &middot; Estimated {usd(report.estimateUsd)} / API reported {usd(report.costUsd)} USD</p>
    {report.costUsd > report.estimateUsd && <Message text="Reported cost exceeded the estimate. Check pricing and account limits before another request."/>}
    <h3>{seoReading(report)}</h3>
    <Results report={report} hints={hints}/>
    <p className="hint">Unknown means not reported, not zero.
      {report.kind in labsLimits && ' DataForSEO Labs is a database snapshot. Retrieval time is not the ranking date.'}</p>
  </section>
}

export default function SeoView({ team, siteId, entry, refresh }: {
  team: Workspace; siteId: number | undefined; entry: EvidenceItem | undefined; refresh: () => void
}) {
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const [receipt, setReceipt] = useState<SeoReceipt>()
  const sites = team.sites.filter(s => !isExample(s.url))
  const site = siteId === undefined ? sites.find(s => !s.archived) ?? sites[0] : sites.find(s => s.id === siteId)
  const history = team.evidence.filter(item => item.kind === 'seo' && item.siteId === site?.id)
  const chosen = entry ?? history[0]
  const owner = team.role === 'owner' && !site?.archived
  useEffect(() => {
    if (!receipt) return
    const discard = () => setReceipt(undefined)
    const timer = setTimeout(discard, 300_000)
    window.addEventListener('pagehide', discard)
    return () => { clearTimeout(timer); window.removeEventListener('pagehide', discard) }
  }, [receipt])
  return <div className={`traffic stack${dark ? ' dark' : ''}`}>
    <div className="heading">
      <div><h1>{evidenceNames.seo}</h1>
        <p className="muted lead">DataForSEO market estimates and search observations. Not measured website visits, conversions or indexing.</p></div>
      <button type="button" className="button" aria-pressed={dark} onClick={() => setDark(!dark)}>
        {dark ? <Sun/> : <Moon/>}Dark dashboard</button>
    </div>
    {!site ? <section className="card empty">
      <h2>{siteId ? 'Website unavailable' : 'Save a real website first'}</h2>
      <a className="button primary" href={`/#${team.id}/connections`}>Connections <ArrowRight/></a>
    </section> : <>
      <section className="card padded">
        <div className="form-grid">
          <label className="field">Website<select value={site.id} onChange={e => go(team.id, `seo/${e.target.value}`)}>
            {sites.map(s => <option key={s.id} value={s.id}>{s.url}{s.archived && ' (archived)'}</option>)}
          </select></label>
          <label className="field">Saved SEO reports ({history.length})
            <select disabled={!chosen} value={chosen?.id ?? ''} onChange={e => go(team.id, `evidence/${e.target.value}`)}>
              {!chosen && <option value="">No SEO reports yet</option>}
              {history.map(item => <option key={item.id} value={item.id}>#{item.id} / {item.source} / {dateLabel(item.created)}</option>)}
            </select>
          </label>
        </div>
        {!site.archived && <div className="actions report-actions">
          <a className="link" href={`#${team.id}/connections/${site.id}`}>Source setup <ArrowRight/></a>
          <a className="link" href={`#${team.id}/search/${site.id}`}>Search Console <ArrowRight/></a>
          <a className="link" href={`#${team.id}/indexing/${site.id}`}>Index history <ArrowRight/></a>
          <a className="link" href={`#${team.id}/review/${site.id}/fixes`}>Review fixes <ArrowRight/></a>
        </div>}
      </section>
      {site.archived ? <p className="hint">Archived website. Only previous reports are available.</p> :
        !owner ? <p className="hint">Only an owner can authorize a paid report.</p> :
          entry ? <a className="link" href={`#${team.id}/seo/${site.id}`}>Back to latest &amp; new reports <ArrowRight/></a> :
            <details className="card padded" open={!chosen} key={`${site.id}-${chosen?.id}-${team.seoSetup?.maxCostUsd}`}>
              <summary><Plus size={17}/> New SEO report</summary>
              <ReportForm team={team} site={site} saved={result => { setReceipt(result); refresh() }}/>
            </details>}
      {receipt && <p role="status">SEO report #{receipt.id} saved. Opening saved reports is free.</p>}
      {chosen && <SavedSeo key={chosen.id} team={team} site={site} entry={chosen}
        hints={owner && receipt?.id === chosen.id ? receipt.hints : undefined}/>}
    </>}
  </div>
}
