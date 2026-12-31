import { useState } from 'react'
import { ArrowRight, Send, Sparkles } from 'lucide-react'
import type { AssistantFocus, Audit, Run, Suggestion, Workspace } from './contracts.ts'
import { answerQuestion } from './conversation.ts'
import type { Reply } from './conversation.ts'
import type { Action } from './insights.ts'
import { base, dateLabel, errorMessage, Message, post, shortUrl, usePeer, useRemote, useSiteEvidence } from './ui.tsx'

const prompts = [
  'What is wrong with my website?', 'What should I fix first?', 'How can I get more quotation requests?',
  'Generate the code for this fix', 'Compare with a competitor', 'What changed?',
]
const resources = { growth: 'Growth lab', experts: 'Specialists', source: 'Source review' }
type Turn = { question: string; reply: Reply; id: number }

function ModelDraft({ path, focus }: { path: string; focus: AssistantFocus }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<Suggestion>()
  async function generate() {
    setBusy(true)
    setError('')
    try {
      const [idea] = await post<Suggestion[]>(`${path}/suggestions`, { focus })
      if (!idea || idea.code !== focus.code) throw new Error('No matching local draft. Review the original evidence.')
      setDraft(idea)
    } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <div className="hint">
    <Message text={error}/>
    {draft ? <><b>Local AI draft / {draft.code}</b><p>{draft.action}</p><p>Retest: {draft.verify}</p>
      <small>Check this suggestion against the evidence before use.</small></> : <>
      <p>Optional: send only this rule ID, priority and count with a fixed {focus.mode} instruction to your configured local model.</p>
      <button className="link" disabled={busy} onClick={generate}><Sparkles/>{busy ? 'Drafting...' : 'Add local AI perspective'}</button>
    </>}
  </div>
}

export function AskSitefold({ audit, team, run, previous, items, localAI, initial, inspect, open, visit, source }: {
  audit: Audit; team: Workspace; run: Run; previous: Run | undefined; items: Action[]; localAI: boolean; initial: string
  inspect: (url: string) => void; open: (code: string) => void; visit: (name: string) => void; source: (code: string) => void
}) {
  const [question, setQuestion] = useState('')
  const [selected, setSelected] = useState(initial)
  const [turns, setTurns] = useState<Turn[]>([])
  const { picker, peer, loading: loadingPeer } = usePeer(team, audit)
  const earlier = useRemote<Audit>(previous ? `${base(team.id)}/audits/${previous.id}` : null)
  const traffic = useSiteEvidence(team, run.siteId, 'search')
  const ledger = useSiteEvidence(team, run.siteId, 'citations')
  const reading = loadingPeer || (!!previous && earlier.refreshing) || (!!traffic.path && traffic.refreshing) ||
    (!!ledger.path && ledger.refreshing)
  function ask(text: string) {
    const reply = answerQuestion(text, {
      audit, selected, peer, previous: earlier.data,
      search: traffic.data?.kind === 'search' ? traffic.data.result : undefined,
      citations: ledger.data?.kind === 'citations' ? ledger.data.result : undefined,
    })
    if (reply.focus) setSelected(reply.focus.code)
    setTurns(current => [{ question: text.trim(), reply, id: (current[0]?.id ?? 0) + 1 }, ...current.slice(0, 11)])
    setQuestion('')
  }
  return <div className="stack conversation">
    <section className="card padded">
      <div className="section-head"><h2>Ask Sitefold</h2>
        {turns.length > 0 && <button className="link" onClick={() => { setTurns([]); setSelected(''); setQuestion('') }}>Clear conversation</button>}
      </div>
      <p>Audit #{run.id} / {shortUrl(audit.url)} / {dateLabel(audit.captured)}. Answers use local rules and saved evidence.
        Questions stay in this view, not in prompts or reports. Keep sensitive data out.</p>
      <div className="form-grid">
        <label className="field">Follow-up finding<select value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">First priority</option>
          {items.map(item => <option key={item.code} value={item.code}>{item.title} [{item.code}]</option>)}
        </select></label>
        {team.id > 0 ? picker : <div className="hint">Comparison: synthetic Harbor example{picker}</div>}
      </div>
      <Message text={earlier.error || traffic.error || ledger.error}/>
      {reading && <p role="status">Reading saved evidence before answering...</p>}
      <form className="member-form" onSubmit={e => { e.preventDefault(); ask(question) }}>
        <label className="field">Question<input value={question} onChange={e => setQuestion(e.target.value)} required
          maxLength={350} autoComplete="off" placeholder="Ask about a finding, traffic, leads, speed or citations"/></label>
        <button className="button primary" disabled={reading || !question.trim()}><Send/>Ask</button>
      </form>
      <div className="actions prompts">{prompts.map(text =>
        <button className="link" key={text} disabled={reading} onClick={() => ask(text)}>{text}</button>)}</div>
      <small>Latest 12 turns, newest first. Follow-ups use the selected finding. {localAI ? 'AI drafts are optional per finding.' :
        'Local AI drafts require an owner and an offline model. The evidence guide works without either.'}</small>
    </section>
    <div className="stack" aria-live="polite" aria-relevant="additions">
      {turns.map(({ id, question: text, reply }) => <article className="card padded" key={id}>
        <p className="question">{text}</p>
        <h3>{reply.title}</h3>
        {reply.lines.map((line, i) => <p key={i}>{line}</p>)}
        {reply.pattern && <pre className="code-preview"><code>{reply.pattern}</code></pre>}
        <div className="actions">
          {reply.pages?.map(url => <button key={url} className="link path-link" onClick={() => inspect(url)}>
            #{audit.pages.findIndex(p => p.url === url) + 1} {new URL(url).pathname} <ArrowRight/></button>)}
          {reply.focus && <button className="link" onClick={() => open(reply.focus!.code)}>Review finding <ArrowRight/></button>}
          {reply.section && <button className="link" onClick={() => reply.section === 'source' ? source(reply.focus!.code) : visit(reply.section!)}>
            {resources[reply.section]} <ArrowRight/></button>}
        </div>
        {reply.focus && localAI && <ModelDraft path={`${base(team.id)}/audits/${run.id}`} focus={reply.focus}/>}
      </article>)}
    </div>
  </div>
}
