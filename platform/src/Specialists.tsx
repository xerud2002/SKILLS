import { useMemo, useState } from 'react'
import { ArrowRight, FileSearch, Gauge, MonitorSmartphone, Sparkles } from 'lucide-react'
import type { Audit, CitationResult, Layout, Run, SearchResult, Workspace } from './contracts.ts'
import { VitalsSummary } from './Report.tsx'
import { bottlenecks, citationChecks, editorialPlan, landingAdvice, searchOpportunities, topicSeeds } from './strategy.ts'
import { dateLabel, DownloadFile, Message, Paged, shortUrl, usePeer, useSiteEvidence } from './ui.tsx'

type Props = { audit: Audit; team: Workspace; run: Run; inspect: (url: string) => void }

export function SearchOpportunities({ data }: { data: SearchResult }) {
  if (!data.segments || !data.by || !data.dimensions) {
    return <p>Segment evidence unavailable in this saved comparison. Reimport the comparable windows to inspect matched keys.</p>
  }
  const rows = searchOpportunities(data)
  const grain = data.by === 'key' ? data.dimensions.join(' + ') : data.by
  return <>
    <h3>Search opportunity review</h3>
    <p>{data.dates.prior.join(' to ')} vs. {data.dates.current.join(' to ')} (PT). Grouping: {grain}.
      {' '}Reviewing {data.segments.length} of {data.segment_count} segments returned by the comparison.</p>
    {(data.quality.current.at_row_limit || data.quality.prior.at_row_limit) && <p className="hint">Row limit reached. Verify extraction coverage first.</p>}
    {rows.length ? <Paged rows={rows}>{row => <div className="reading-note" key={`${row.prior}:${row.current}`}>
      <strong>Record {row.prior} before / {row.current} now &middot; {row.overlap} overlap</strong>
      <p>Matched changes: {row.clicks} clicks, {row.impressions} impressions, CTR {row.ctr_pp === null ? 'unknown' : `${row.ctr_pp} pp`}. {row.next}</p>
    </div>}</Paged> : <p>No comparable click or CTR decline in these segments. Check omitted rows and sample coverage.</p>}
    <p className="muted">Use the original files to identify records. A grouped pointer is the first row in that group.
      Only shared full keys contribute here. No raw search terms or causal claims.
      {data.by !== 'query' && ' Group a joint export by query to investigate specific keyword opportunities.'}</p>
  </>
}

function Topics({ team, run, audit, inspect }: Props) {
  const { picker, peer, available } = usePeer(team, audit)
  const search = useSiteEvidence(team, run.siteId, 'search')
  const [topics, setTopics] = useState(() => topicSeeds(audit).join('\n'))
  const result = useMemo(() => editorialPlan(audit, topics, peer), [audit, topics, peer])
  return <>
    <section className="card padded">
      <div className="section-head"><h2>Keyword and content plan</h2>
        {result.brief && <DownloadFile name="editorial-review.txt" text={result.brief}>Download editorial plan</DownloadFile>}
      </div>
      <p>Start with up to five sampled headings or enter your own public topic labels. No personal information or raw search queries.
        Changes stay in this view until you leave.</p>
      <div className="split">
        <label className="field">Target topics (one per line)<textarea value={topics} rows={5} maxLength={1640}
          placeholder="One customer need per line" onChange={e => setTopics(e.target.value)}/></label>
        <div>
          {available ? picker : <p>Audit another authorized host to compare coverage.</p>}
          {peer && <>
            <p>Compare with {shortUrl(peer.url)} / {dateLabel(peer.captured)} / {peer.pages.length} URL records. Samples may differ.</p>
            <button className="link" onClick={() => setTopics(topicSeeds(peer).join('\n'))}>Use other site's headings <ArrowRight/></button>
          </>}
        </div>
      </div>
      <p className="muted">All topic words must appear in one title or H1, ignoring case and accents. Candidates exclude pages with
        noindex or another canonical. A gap in this sample is not proof of missing content. Overlap is not proof of cannibalization.</p>
      {result.error && <p role="status" className="hint">{result.error}</p>}
      {result.rows?.map((row, index) => <div className="reading-note" key={index}>
        <div className="section-head"><strong>{row.topic}</strong><span className="status-tag">{row.decision}</span></div>
        <p>Candidate pages: {row.matches}. Excluded or alternate: {row.excluded}.
          {peer && ` Other site: ${row.other ?? 'unknown'}.`} {row.next}</p>
        {row.link && <p><b>Link review:</b> {new URL(row.link.from).pathname} mentions this in its description.
          Check for a useful contextual link to {new URL(row.link.to).pathname}.</p>}
        {row.examples.length > 0 && <div className="actions"><small>Check matches and context:</small>
          {row.examples.map(url => <button className="link path-link" key={url} onClick={() => inspect(url)}>{new URL(url).pathname} <ArrowRight/></button>)}
        </div>}
      </div>)}
    </section>
    <section className="card padded">
      <h2>Search Console</h2>
      <Message text={search.error}/>
      {search.data?.kind === 'search' ? <SearchOpportunities data={search.data.result}/> : !search.error &&
        <p>{search.path ? 'Reading the most recent saved comparison.' : 'Add two comparable windows for evidence of actual search changes.'}</p>}
      <a className="link" href={`#${team.id}/search/${run.siteId}`}>Open Search Console <ArrowRight/></a>
    </section>
  </>
}

function Wireframe({ result }: { result: Layout }) {
  const { width, height, regions, layoutWidth, overflow, smallTargets, targets, smallText, textBlocks } = result
  return <div>
    <h3>{width} &times; {height}</h3>
    <svg className="wireframe" role="img" aria-label={`First view at ${width} CSS pixels, ${regions.length} sampled rectangles`}
      viewBox={`0 0 ${width} ${height}`}>
      <rect width={width} height={height} fill="#f1f3fa"/>
      {regions.map((r, i) => <rect key={i} x={r.x} y={r.y} width={r.width} height={r.height}
        rx="2" className={r.kind}/>)}
    </svg>
    <p><b>{layoutWidth}px layout</b> / {overflow}px overflow</p>
    <p>Small controls: {smallTargets}/{targets}<br/>Small paragraphs: {smallText}/{textBlocks}</p>
    {(overflow > 0 || layoutWidth > width) && <p className="hint">Check fixed widths and viewport scaling at this size.</p>}
    {result.truncated && <small>First 2,500 candidate elements only.</small>}
  </div>
}

function Experience({ audit, inspect, team, run }: Props) {
  const layouts = audit.browser?.layouts
  const pages = audit.pages.filter(p => p.html?.content)
  const [url, setUrl] = useState(pages[0]?.url)
  const page = pages.find(p => p.url === url)
  const content = page?.html?.content
  const advice = page ? landingAdvice(page) : []
  return <>
    <section className="card padded">
      <h2>Responsive layout review</h2>
      {!layouts?.length ? <p>Not measured. For a trusted page, the local owner can enable offline Lighthouse and JavaScript on a new audit.
        Existing source checks do not measure rendered layout.</p> : <>
        <p>Offline starting page after scripts. The diagram shows up to 80 first-view boxes, not a screenshot.
          Omitted assets, fonts, interactions or late changes may affect the result.</p>
        <div className="actions layout-key">{['heading', 'action', 'image', 'text'].map(label =>
          <span key={label}><i className={label}/>{label === 'action' ? 'Links & controls' : label}</span>)}</div>
        <div className="layout-grid">{layouts.map(item => <Wireframe key={item.width} result={item}/>)}</div>
        <p className="muted">Triage only: visible link or control boxes under 24 CSS px in either dimension, paragraph text under 14 CSS px.
          Confirm spacing, inline exceptions, reflow, focus and zoom on real devices. Not a conformance test.</p>
      </>}
    </section>
    <section className="card padded">
      <h2>Landing page and call to action</h2>
      {page && content ? <>
        <p>{pages.filter(p => p.html?.content?.actions).length} of {pages.length} measured HTML pages show a contact link or matching English/Romanian action label.</p>
        <label className="field narrow">Landing page<select value={url} onChange={e => setUrl(e.target.value)}>
          {pages.map(p => <option key={p.url} value={p.url}>{new URL(p.url).pathname}</option>)}
        </select></label>
        <dl className="review-metrics">
          <div><dt>Action signals</dt><dd>{content.actions}</dd></div>
          <div><dt>Generic links</dt><dd>{content.genericLinks}</dd></div>
          <div><dt>Required / fields</dt><dd>{content.required}/{content.fields}</dd></div>
          <div><dt>Paragraph words</dt><dd>{content.words}</dd></div>
        </dl>
        <p>{content.paragraphs} sampled paragraphs. Largest form: {content.largestForm} controls. Source clues only.
          Counts are not quality, readability or conversion scores.</p>
        {advice.length ? advice.map(text => <p className="reading-note" key={text}>{text}</p>) :
          <p>Check whether the visitor promise and action match, then test the handoff on staging.</p>}
        <div className="actions">
          <button className="link" onClick={() => inspect(page.url)}>Inspect page <ArrowRight/></button>
          <a className="link" href={`#${team.id}/review/${run.siteId}/growth`}>Measure funnel drop-off <ArrowRight/></a>
        </div>
      </> : <p>This report has no landing-page observations. Use a new authorized source audit.</p>}
    </section>
  </>
}

function Performance({ audit, team, run, inspect }: Props) {
  const rows = bottlenecks(audit)
  const vitals = useSiteEvidence(team, run.siteId, 'vitals')
  return <>
    <section className="card padded">
      <h2>Loading bottlenecks</h2>
      <p>{rows.length} pages with slow response samples, synchronous head scripts or missing image dimensions.
        Ranked by signal count, then response time. Missing measurements are not passes.</p>
      <Paged rows={rows}>{({ page, tests }) => <div key={page.url} className="reading-note">
        <button className="link path-link" onClick={() => inspect(page.url)}>{new URL(page.url).pathname} <ArrowRight/></button>
        <p>{page.ttfbMs === null ? 'No response timing' : `${page.ttfbMs} ms to headers`} / {page.bytes ?? 'unknown'} decoded HTML bytes</p>
        {tests.map(test => <p key={test}>{test}</p>)}
      </div>}</Paged>
      <p>Test one change against an unchanged route with identical network and cache settings. Restore the previous asset or configuration on regression.</p>
    </section>
    <VitalsSummary data={audit.vitals} replay={audit.browser?.lab}/>
    <Message text={vitals.error}/>
    {vitals.data?.kind === 'vitals' && <><h2>Separate performance import</h2><VitalsSummary data={vitals.data.result}/></>}
    <a className="link" href={`#${team.id}/vitals/${run.siteId}`}>Open Web Vitals <ArrowRight/></a>
  </>
}

export function CitationReview({ data }: { data: CitationResult }) {
  const comparison = data.comparison
  return <>
    <p>Supplied labels only. {data.runs} logged answers. Check each cohort independently, not as a ranking.</p>
    <Paged rows={citationChecks(data)}>{(row, i) => <div key={i} className="reading-note">
      <strong>{row.engine} / {row.market} / {row.date}</strong>
      <p>{row.assessed ? `${row.cited} cited of ${row.assessed} assessed` : 'No assessed answers'}, {row.mention_only} mention only, {row.excluded} excluded.
        {' '}Equal prompt weight minus run-weighted rate: {row.weighting === null ? 'unknown' : `${row.weighting} pp`}.</p>
      <p>{row.next}</p>
      {!!row.weighting && <p>Uneven repeat counts change the rate. Inspect prompt mix before recommending edits.</p>}
    </div>}</Paged>
    {comparison && <p className="hint">{comparison.shared_prompts} shared prompts. Matched difference: {comparison.delta_pp === null ?
      'unknown' : `${comparison.delta_pp} pp`}. Keep unmatched prompts separate.</p>}
  </>
}

function Visibility({ audit, team, run, inspect }: Props) {
  const answers = useSiteEvidence(team, run.siteId, 'citations')
  const candidates = audit.pages.filter(p => p.html && p.noindex === 'no' && p.canonical === p.url)
  return <>
    <section className="card padded">
      <h2>AI citation review</h2>
      <Message text={answers.error}/>
      {answers.data?.kind === 'citations' ? <CitationReview data={answers.data.result}/> : !answers.error &&
        <p>{answers.path ? 'Reading saved answer evidence.' : 'No ledger attached. Citation coverage is unknown, not zero.'}</p>}
      <a className="link" href={`#${team.id}/citations/${run.siteId}`}>Open AI citations <ArrowRight/></a>
    </section>
    <section className="card padded">
      <h2>Source discoverability</h2>
      <p>{candidates.length} self-canonical HTML pages without an observed generic noindex, out of {audit.pages.filter(p => p.html).length} HTML records.
        This is not proof of indexing, AI access or a citation. Never relax intentional restrictions.</p>
      <p>Pick a relevant passage. Check the answer against a dated source, attribute specific claims and link supporting evidence in context.
        Recheck the same prompts and market using approved captures.</p>
      <div className="actions">{candidates.slice(0, 6).map(p => <button className="link path-link" key={p.url}
        onClick={() => inspect(p.url)}>{new URL(p.url).pathname} <ArrowRight/></button>)}</div>
    </section>
  </>
}

const tools = [
  ['Search & content', FileSearch, Topics], ['UX & marketing', MonitorSmartphone, Experience],
  ['Performance', Gauge, Performance], ['AI visibility', Sparkles, Visibility],
] as const

export function Specialists(props: Props) {
  const [active, setActive] = useState(0)
  const Tool = tools[active]![2]
  return <div className="stack">
    <div className="actions tool-switch">{tools.map(([title, Icon], i) => <button key={title} className="button"
      aria-pressed={i === active} onClick={() => setActive(i)}><Icon/>{title}</button>)}</div>
    <Tool {...props}/>
  </div>
}
