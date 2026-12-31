import { useState } from 'react'
import { ArrowRight, BookOpen, ChevronRight, Code2, Phone, ShoppingBag } from 'lucide-react'
import type { Audit, PageObservation } from './contracts.ts'
import { funnel, headDraft } from './guidance.ts'
import { journeySignals } from './insights.ts'
import { DownloadFile, Paged, shortUrl } from './ui.tsx'

const goals = [
  {
    id: 'leads', title: 'Leads & bookings', label: 'Contact signals', icon: Phone,
    metric: 'Choose one route: a quote request, booking or phone call. Count a form start or call tap, then a confirmed request, booking or connected call. A tap alone is not a lead.',
    entry: 'Test a specific action label near the relevant service, with an honest explanation of what happens next.',
    finish: 'Check the form, booking handoff or call path on mobile. Test removing one unnecessary field or clarifying the next step.',
    guardrail: 'Watch invalid enquiries, missed calls and cancellations. Confirm delivery in an approved test environment.',
  },
  {
    id: 'sales', title: 'Online sales', label: 'Product markup', icon: ShoppingBag,
    metric: 'Start with sessions viewing an available product. Count sessions starting checkout, then sessions with a confirmed order. Exclude test orders and deduplicate retries.',
    entry: 'Test showing the verified total cost, availability and delivery terms next to the purchase action.',
    finish: 'Review checkout validation, payment error recovery and the order confirmation with the store owner. Test one friction point using test orders only.',
    guardrail: 'Monitor payment errors, duplicate orders, refunds and margin. Do not infer revenue from markup or clicks.',
  },
  {
    id: 'readership', title: 'Readership', label: 'Article markup', icon: BookOpen,
    metric: 'Start with eligible landing sessions. Count sessions opening the article, then sessions reaching a defined related resource. Do not treat these as unique readers.',
    entry: 'Compare the landing-page promise with the article heading. Test a clearer link that describes the question answered.',
    finish: 'Test one relevant contextual link after the answer rather than a generic carousel. Verify the destination is current and usable.',
    guardrail: 'Check reading completion, navigation errors and accessibility. A reader may leave satisfied after one page.',
  },
] as const
export type Goal = typeof goals[number]['id']
type Signals = ReturnType<typeof journeySignals>
type SelectPage = (url: string) => void

export function GoalChoices({ signals, select, active }: { signals: Signals; select: (goal: Goal) => void; active?: Goal }) {
  return <div className="goal-choices">
    {goals.map(({ id, title, label, icon: Icon }) => <button key={id} type="button" aria-pressed={active && id === active}
      onClick={() => select(id)}>
      <Icon size={20}/><span><strong>{title}</strong>{label}: {signals.checked.length ?
        `${signals[id].length}/${signals.checked.length} pages` : 'Unavailable'}</span><ChevronRight size={16}/>
    </button>)}
  </div>
}

const percent = (n: number | null) => n === null ? 'Unknown' : `${+n.toFixed(2)}%`

function FunnelTool({ goal }: { goal: typeof goals[number] }) {
  const [eligible, setEligible] = useState('')
  const [started, setStarted] = useState('')
  const [completed, setCompleted] = useState('')
  const result = eligible && started && completed ? funnel(eligible, started, completed) : null
  return <section className="card padded">
    <h2>Where do visitors stop?</h2>
    <p>{goal.metric}</p>
    <p className="muted">Use authorized aggregate session counts from one period and audience. Each stage must be a subset of the last.
      These numbers stay in this view and reset when you leave it or switch goals.</p>
    <div className="funnel-fields">
      {([['Eligible sessions', eligible, setEligible], ['Sessions started', started, setStarted],
        ['Sessions completed', completed, setCompleted]] as const).map(([label, value, set]) =>
        <label className="field" key={label}>{label}<input inputMode="numeric" autoComplete="off" value={value}
          placeholder="Count" maxLength={16} onChange={e => set(e.target.value)}/></label>)}
    </div>
    <div role="status">
      {!result ? <p className="hint">Enter counts to calculate start, completion and overall rates. A missing denominator is not a 0% rate.</p> :
        result.error ? <p className="alert">{result.error}</p> : result.overall !== undefined && <>
          <dl className="funnel-results">
            <div><dt>Started / eligible</dt><dd>{percent(result.entry)}</dd></div>
            <div><dt>Completed / started</dt><dd>{percent(result.completion)}</dd></div>
            <div><dt>Completed / eligible</dt><dd>{percent(result.overall)}</dd></div>
          </dl>
          <p>{result.beforeStart} did not start. {result.afterStart} started without completing.</p>
          <p className="hint">{result.overall === null ? 'No eligible sessions. Check the audience and collection period.' :
            result.beforeStart === result.afterStart ? 'Equal drop counts. Check event coverage before prioritizing either stage.' :
            `Larger drop by session count: ${result.beforeStart > result.afterStart ? 'before the start' : 'after the start'}. Check tracking before testing a change. This does not identify a cause.`}</p>
        </>}
    </div>
  </section>
}

export function GrowthLab({ audit, active, select, inspect }: {
  audit: Audit; active: Goal; select: (goal: Goal) => void; inspect: SelectPage
}) {
  const signals = journeySignals(audit)
  const goal = goals.find(g => g.id === active)!
  const matched = signals[active]
  return <div className="stack">
    <section className="card padded">
      <h2>Choose a customer journey</h2>
      <p>Review the goals that apply to this website. Source signals do not measure conversions.</p>
      <GoalChoices signals={signals} select={select} active={active}/>
      {!signals.checked.length ? <p>No journey observations in this report. A new HTML audit is needed.</p> : <>
        <h3>{goal.label} in {signals.checked.length} checked HTML pages</h3>
        {active === 'leads' ? <p>Pages with phone links: {signals.callPages}. With email links: {signals.mailPages}. With a potential contact form: {signals.formPages}.
          These can overlap. A form may be a newsletter, and a booking widget may require JavaScript.</p> :
          active === 'sales' ? <p>Product declarations: {signals.products}. {signals.products ? `With a non-empty offers object: ${signals.withOffers}.` :
            'No offer coverage to assess.'} Verify displayed price, stock and the checkout separately.</p> :
            <p>{signals.readership.length ? `Article pages linking to another eligible internal page: ${signals.onward}/${signals.readership.length}.` :
              'No article elements or supported article declarations observed.'} A navigation link does not establish editorial relevance.</p>}
        {matched.length ? <div className="actions">{matched.slice(0, 5).map(page =>
          <button className="link path-link" key={page.url} onClick={() => inspect(page.url)}>{new URL(page.url).pathname} <ArrowRight/></button>)}
          {matched.length > 5 && <small>Showing 5 of {matched.length}. See Page tools for all pages.</small>}</div> :
          <p className="hint">No matching source signals. Confirm the journey exists and inspect the rendered page before recommending an addition.</p>}
      </>}
    </section>
    <FunnelTool key={active} goal={goal}/>
    <section className="card padded">
      <h2>Experiment brief &middot; {goal.title}</h2>
      <p className="muted">Hypotheses for review, not measured causes. Change one thing at a time.</p>
      <div className="split">
        <div><h3>Before the start</h3><p>{goal.entry}</p></div>
        <div><h3>After the start</h3><p>{goal.finish}</p></div>
      </div>
      <p><b>Guardrails:</b> {goal.guardrail}</p>
      <p><b>Decision:</b> Growth and engineering should agree on event definitions, consent, a minimum worthwhile change and a review window first.
        Compare against an unchanged control. Keep the original if evidence is inconclusive; revert on a guardrail regression.</p>
    </section>
  </div>
}

function MetadataEditor({ page }: { page: PageObservation }) {
  const html = page.html!
  const [title, setTitle] = useState(html.title)
  const [description, setDescription] = useState(html.description)
  const [share, setShare] = useState(false)
  const [url, setUrl] = useState('')
  const [image, setImage] = useState('')
  const [article, setArticle] = useState(false)
  const draft = headDraft(title, description, share ? { type: article ? 'article' : 'website', url, image } : undefined)
  return <section className="card padded">
    <h2>Search &amp; sharing preview</h2>
    <p>Start with the source excerpts. Review for accuracy and uniqueness. Drafts are not saved or applied, and no previews load external resources.</p>
    <div className="split">
      <div className="form">
        <label className="field">Page title<input value={title} maxLength={240} autoComplete="off" onChange={e => setTitle(e.target.value)}/>
          <small>{title.trim().length} characters</small></label>
        {html.h1[0] && <button className="link" onClick={() => setTitle(html.h1[0]!)}>Use first heading as a starting point</button>}
        <label className="field">Meta description<textarea value={description} rows={4} maxLength={500} autoComplete="off"
          onChange={e => setDescription(e.target.value)}/><small>{description.trim().length} characters</small></label>
        <label className="check"><input type="checkbox" checked={share} onChange={e => setShare(e.target.checked)}/>Include Open Graph tags</label>
        {share && <>
          <label className="field">Approved public page URL<input value={url} maxLength={2048} autoComplete="off"
            placeholder="https://example.test/page" onChange={e => setUrl(e.target.value)}/></label>
          <label className="field">Licensed image URL<input value={image} maxLength={2048} autoComplete="off"
            placeholder="https://example.test/image.jpg" onChange={e => setImage(e.target.value)}/></label>
          <label className="check"><input type="checkbox" checked={article} onChange={e => setArticle(e.target.checked)}/>Use article rather than website type</label>
        </>}
      </div>
      <div className="preview-pane">
        <div className="snippet-preview">
          <small>{shortUrl(page.url)}</small>
          <strong>{title.trim() || 'Missing title'}</strong>
          <p>{description.trim() || 'Missing description'}</p>
        </div>
        <p className="muted">Illustration only. Search engines can rewrite titles and snippets. Replace existing tags rather than appending duplicates.</p>
        {draft.code ? <>
          <pre className="code-preview"><code>{draft.code}</code></pre>
          <DownloadFile text={draft.code} name="metadata-draft.txt">Download HTML draft</DownloadFile>
        </> : <p role="status" className="hint">{draft.error}</p>}
      </div>
    </div>
  </section>
}

function LinkMap({ audit, record, inspect }: { audit: Audit; record: number; inspect: SelectPage }) {
  const page = audit.pages[record - 1]!
  if (!page.inlinkRecords) return <p className="hint">This audit predates the sampled link map. The referring pages are unknown.</p>
  const sources = new Set(page.inlinkRecords)
  const inbound = audit.pages.filter((_, i) => sources.has(i + 1))
  const outbound = audit.pages.filter(p => p.inlinkRecords?.includes(record))
  return <section className="card padded">
    <h2>Sampled link map</h2>
    <p>Distinct sources and destinations among these records only. Redirect hops are not links. No recorded links does not prove isolation.</p>
    <div className="split">
      {([['Links from', inbound], ['Links to', outbound]] as const).map(([label, pages]) =>
        <div key={label}><h3>{label} ({pages.length})</h3>
          {!pages.length && <p className="muted">{label === 'Links to' && !page.html ? 'No HTML inspected.' : 'None recorded in this sample.'}</p>}
          <Paged rows={pages} key={record}>{p => <button className="map-link" key={p.url} onClick={() => inspect(p.url)}>
            <span>{new URL(p.url).pathname}</span>
            <span className={`badge ${p.status && p.status >= 400 ? 'High' : 'Review'}`}>{p.status ? `HTTP ${p.status}` : 'Not read'}</span>
            <ChevronRight size={15}/></button>}</Paged>
        </div>)}
    </div>
  </section>
}

export function PageTools({ audit, url, inspect }: { audit: Audit; url: string; inspect: SelectPage }) {
  const index = audit.pages.findIndex(p => p.url === url)
  const page = audit.pages[index]
  if (!page) return <p role="alert">This page is not in the current sample.</p>
  const signals = page.html?.signals
  return <div className="stack">
    <section className="card padded">
      <div className="section-head"><h2>Inspect a page</h2><span className="counter">{page.status ? `HTTP ${page.status}` : 'Not read'}</span></div>
      <p className="muted">Switching pages or leaving this view discards unsaved drafts.</p>
      <label className="field">Page in this audit<select value={url} onChange={e => inspect(e.target.value)}>
        {audit.pages.map((p, i) => <option key={p.url} value={p.url}>{i + 1}. {new URL(p.url).pathname} ({p.findings.length} findings)</option>)}
      </select></label>
      {page.redirect && <p><b>Redirect:</b> {page.redirect}</p>}
      {page.html && <p><b>Canonical:</b> {page.canonical ?? 'Not observed'} &middot; <b>Noindex:</b> {page.noindex}</p>}
      {signals && <p><b>Source:</b> Phone links: {signals.callLinks}. Email links: {signals.mailLinks}. Potential contact forms: {signals.contactForms}/{signals.forms}.
        {' '}Product declarations: {signals.products}. Article markup: {signals.article ? 'yes' : 'not found'}. Open Graph: {signals.sharing.join(', ') || 'none of the four checked'}.</p>}
      {page.findings.map(f => <details key={f.code} className="replay-finding"><summary>{f.title}</summary>
        <p>{f.evidence}</p><p><b>Change:</b> {f.fix}</p><p><b>Verify:</b> {f.verify}</p></details>)}
    </section>
    <LinkMap audit={audit} record={index + 1} inspect={inspect}/>
    {page.html ? <MetadataEditor key={url} page={page}/> : <p className="hint"><Code2 size={15}/> No source HTML for a metadata preview on this record.</p>}
  </div>
}
