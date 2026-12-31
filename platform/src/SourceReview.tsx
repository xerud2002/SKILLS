import { useEffect, useRef, useState } from 'react'
import { ArrowRight, FileCode2 } from 'lucide-react'
import { canRepairNoindex, exampleUrl, isExample } from './contracts.ts'
import type { Audit, Finding, PageObservation } from './contracts.ts'
import { patchFields, proposePatch, readSource, routeCandidates, sourceProject, templateHints } from './patches.ts'
import { aboutSource } from './sampleSource.ts'
import { DownloadFile, errorMessage, Message } from './ui.tsx'

type Project = Awaited<ReturnType<typeof sourceProject>>
type Target = { audit: Audit; page: PageObservation; finding: Finding; track: (code: string) => void }
type Draft = ReturnType<typeof proposePatch>

const scope = 'Only this HTML copy was tested. No files, live pages or tracked tasks changed.'
const limits = 'Titles are compared with the saved sample only. Image text counts include hidden images and check for the alt attribute, not its meaning or accessibility. Robots counts cover generic meta exclusions only, not HTTP headers or Google status.'

function checkReport(audit: Audit, finding: Finding, { check }: Draft) {
  return [
    'Sitefold | Offline repair check', `${isExample(audit.url) ? 'Synthetic example' : 'Source audit'}: ${audit.captured}`,
    `${check.target.label}: ${check.target.before} before, ${check.target.after} after.`, check.result, scope, '',
    'Counts in the original file and proposed copy:',
    ...check.rows.map(row => `${row.label}: ${row.before} -> ${row.after}`), '', limits,
    `Next: ${finding.verify}`, 'Test on a clean staging copy. If anything breaks, check and apply the rollback patch there.',
  ].join('\n')
}

function CheckSummary({ draft }: { draft: Draft }) {
  const { target, rows, result } = draft.check
  return <div className="repair-check">
    <div role="status">
      <h3>{result}</h3>
      <p>{target.label}: <b>{target.before} before, {target.after} after.</b> {scope}</p>
    </div>
    <div className="split">
      <div className="hint"><strong>Before</strong><p>{draft.before || 'Missing or empty'}</p></div>
      <div className="hint"><strong>After</strong><p>{draft.after}</p></div>
    </div>
    <details>
      <summary>Compare all {rows.length} checks</summary>
      <p>Each number counts matches in this file or, for repeated titles, other pages in the sample. Keep deliberate exclusions.</p>
      <table className="comparison-table" aria-label="Offline repair checks">
        <thead><tr><th scope="col">Check</th><th scope="col">Before</th><th scope="col">After</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.code}>
          <th scope="row">{row.label}</th><td>{row.before}</td><td>{row === target ? <strong>{row.after}</strong> : row.after}</td>
        </tr>)}</tbody>
      </table>
      <p>{limits}</p>
      <p>HTML reparse passed: the new value was found and the order of non-metadata elements stayed the same.
        This is not a full audit or a test of the running website.</p>
    </details>
  </div>
}

function Proposal({ audit, page, finding, path, source, track }: Target & { path: string; source: string }) {
  const { code } = finding
  const [value, setValue] = useState(code === 'title' ? page.html?.h1[0] ?? '' : '')
  const [image, setImage] = useState('1')
  const [draft, setDraft] = useState<Draft>()
  const [error, setError] = useState('')
  const [approved, setApproved] = useState(false)
  const label = patchFields.get(code)
  const automated = label && /\.html?$/i.test(path) && (code !== 'noindex' || canRepairNoindex(page))
  const hints = templateHints(source)
  return <section className="card padded">
    <div className="section-head"><h2>{path}</h2><span className="demo-tag">Read only</span></div>
    <p>{hints.length ? hints.join(' / ') : 'No recognized template markers.'} Line hints are text matches, not proof of a route or runtime behavior.</p>
    <p><b>Observed:</b> {finding.evidence}</p><p><b>Next:</b> {finding.fix}</p>
    {automated ? <>
      <form className="form" onChange={() => { setDraft(undefined); setApproved(false); setError('') }} onSubmit={event => {
        event.preventDefault()
        setApproved(false)
        setError('')
        try { setDraft(proposePatch(audit, page, path, source, code, value, Number(image))) }
        catch (error) { setError(errorMessage(error)); setDraft(undefined) }
      }}>
        {(code === 'image-size' || code === 'html-wcag/h37') && <label className="field">Image number in source
          <input type="number" min={1} max={page.html?.images} value={image} required onChange={e => setImage(e.target.value)}/></label>}
        {code === 'noindex' ? <label className="check"><input type="checkbox" required checked={value === 'public'}
          onChange={e => setValue(e.target.checked ? 'public' : '')}/>
          I confirm this is the public, preferred page and its noindex is accidental. I checked access, headers and the rendered page.</label> :
          code === 'zoom' || code === 'viewport' ? <p className="hint">{label}. Check the shared layout before applying.</p> :
          <label className="field">{label}<input required value={value} maxLength={500} autoComplete="off" onChange={e => setValue(e.target.value)}/></label>}
        <div><button className="button primary"><FileCode2/>Build and test patch</button></div>
      </form>
      <Message text={error}/>
      {draft && <>
        <CheckSummary draft={draft}/>
        <h3>Proposed change</h3>
        <p>Lines starting with a minus are removed. Lines starting with a plus are added.</p>
        <pre className="code-preview"><code>{draft.patch}</code></pre>
        <p>The HTML download contains the entire file, including any scripts. Inspect it as text, not as a browser preview.</p>
        <label className="check"><input type="checkbox" checked={approved} onChange={e => setApproved(e.target.checked)}/>
          I checked the route, revision, context and proposed change. I approve this copy. No sensitive data is in the file or diff.</label>
        {approved && <div className="actions report-actions">
          <DownloadFile name={`sitefold-corrected-${path.split('/').at(-1)}`} text={draft.next}>Download corrected HTML</DownloadFile>
          <DownloadFile name="sitefold.patch" text={draft.patch}>Download patch</DownloadFile>
          <DownloadFile name="sitefold-rollback.patch" text={draft.rollback}>Rollback patch</DownloadFile>
          <DownloadFile name="sitefold-check.txt" text={checkReport(audit, finding, draft)}>Download check report</DownloadFile>
        </div>}
        <details className="reading-note">
          <summary>Test on a copy and undo the change</summary>
          <p>On a clean staging copy, replace
            the matching file with the corrected copy or use the patch, not both. From the matching project root,
            check <code>git -c core.autocrlf=false apply --check sitefold.patch</code> before using the patch.
            After approval, apply only the reviewed change and run the project's own build and tests.
            Check the edited page and an unchanged page. To undo, check the rollback patch the same way before applying it.</p>
        </details>
      </>}
    </> : <p className="hint">Manual review required. Only supported findings in literal HTML get automatic proposals.
      {code === 'noindex' && ' Verify a single robots meta noindex, self-canonical and no competing directives in a fresh audit. HTML cannot change X-Robots-Tag.'}
      For dynamic pages, trace the route to its metadata provider, shared layout or CMS field. Review the generated HTML separately.</p>}
    <p><b>Verify:</b> {finding.verify} Track the finding before making changes, then mark it ready for retest and run an authorized audit with equivalent coverage.</p>
    <button className="link" onClick={() => track(code)}>Review in fix queue <ArrowRight/></button>
  </section>
}

function FileSelection({ project, ...target }: Target & { project: Project }) {
  const paths = [...project.sources.keys()].sort()
  const candidates = routeCandidates(target.page.url, paths)
  const [path, setPath] = useState(candidates.length === 1 ? candidates[0]! : '')
  const [source, setSource] = useState<string>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function read() {
    setSource(undefined)
    const file = project.sources.get(path)
    if (!file) { setError('Choose a source file from this selection.'); return }
    setBusy(true)
    setError('')
    try { setSource(await readSource(file)) }
    catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <>
    <section className="card padded">
      <h2>Map this URL to source</h2>
      <p>{candidates.length} path matches among {paths.length} selected source files. Confirm the mapping; naming conventions are not route evidence.</p>
      <div className="member-form">
        <label className="field">Source file<select disabled={busy} value={path} onChange={e => {
          setSource(undefined); setError(''); setPath(e.target.value)
        }}>
          <option value="">Select an authorized file</option>
          {paths.map(file => <option key={file} value={file}>{file}{candidates.includes(file) ? ' (path match)' : ''}</option>)}
        </select></label>
        <button className="button" disabled={!path || busy} onClick={read}>Inspect source</button>
      </div>
      <Message text={error}/>
    </section>
    {source !== undefined && <Proposal {...target} key={path} path={path} source={source}/>}
  </>
}

function ProjectPicker({ select }: { select: (project: Project) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  async function choose(input: HTMLInputElement) {
    const list = Array.from(input.files ?? [])
    input.value = ''
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      const project = await sourceProject(list, controller.signal)
      if (!controller.signal.aborted) select(project)
    } catch (error) {
      if (!controller.signal.aborted) setError(errorMessage(error))
    } finally { setBusy(false) }
  }
  return <>
    <div className="form-grid">
      <label className="field">Project folder<input type="file" webkitdirectory="" multiple disabled={busy} onChange={e => choose(e.target)}/></label>
      <label className="field">Or select files<input type="file" multiple disabled={busy} onChange={e => choose(e.target)}
        accept=".html,.htm,.json,.js,.ts,.jsx,.tsx,.php,.vue,.astro,.svelte,.twig"/></label>
    </div>
    {busy && <p role="status">Reading project signals...</p>}
    <Message text={error}/>
  </>
}

export default function SourceReview({ audit, owner, initial, initialUrl, track }: {
  audit: Audit; owner: boolean; initial: string; initialUrl?: string | undefined; track: (code: string) => void
}) {
  const pages = audit.pages.filter(page => page.findings.length)
  const first = pages.find(page => page.findings.some(f => f.code === initial)) ??
    pages.find(page => page.findings.some(f => f.code === 'title')) ?? pages.find(page => page.findings.some(f => patchFields.has(f.code))) ?? pages[0]
  const [url, setUrl] = useState(initialUrl ?? first?.url)
  const [code, setCode] = useState(initial)
  const [consent, setConsent] = useState(false)
  const [project, setProject] = useState<Project>()
  const page = pages.find(p => p.url === url)
  const finding = page?.findings.find(f => f.code === code) ?? page?.findings.find(f => patchFields.has(f.code)) ?? page?.findings[0]
  if (!page || !finding) return <p className="hint">No listed source finding to map in this audit.</p>
  const sample = audit.url === exampleUrl && page.url === exampleUrl + 'about'
  const target = { audit, page, finding, track }
  return <div className="stack">
    <section className="card padded">
      <h2>Source review</h2>
      <p>Choose a problem, try a fix on a copy and compare the results. Your files stay in this browser.
        Nothing is uploaded, run or published. Leaving this tab clears the preview.</p>
      <div className="form-grid">
        <label className="field">Audited URL<select value={url} onChange={e => { setUrl(e.target.value); setCode('') }}>
          {pages.map(p => <option key={p.url} value={p.url}>{new URL(p.url).pathname}</option>)}
        </select></label>
        <label className="field">Finding to investigate<select value={finding.code} onChange={e => setCode(e.target.value)}>
          {page.findings.map(f => <option key={f.code} value={f.code}>{f.title}</option>)}
        </select></label>
      </div>
      {owner ? <div className="reading-note">
        <p>Use the project root for correct relative patch paths. Individual files use their basenames.
          Only root package and Composer manifests are read automatically. Review one source at a time, up to 512 KiB each.</p>
        <label className="check"><input type="checkbox" checked={consent} onChange={e => { setConsent(e.target.checked); setProject(undefined) }}/>
          I am authorized to review these files in this browser. They contain no secrets or personal data.</label>
        {consent && !project && <ProjectPicker select={setProject}/>}
        {consent && project && <>
          <p><b>Manifest and lock signals:</b> {project.signals.join(', ') || 'None detected'}</p>
          <p><b>Declared checks:</b> {project.tasks.join(', ') || 'No recognized task names'}. Inspect each command before running it on staging.</p>
          <button className="link" onClick={() => { setConsent(false); setProject(undefined) }}>Disconnect source</button>
        </>}
      </div> : <p className="hint">Local file selection is limited to signed-in owners on loopback. Demo mode provides synthetic source for /about.</p>}
    </section>
    {owner && consent && project ? <FileSelection key={`${page.url}-${finding.code}`} project={project} {...target}/> :
      sample ? <><p className="hint">Synthetic source for the example audit. Only use these patches with the matching fixture.</p>
        <Proposal key={finding.code} {...target} path="about/index.html" source={aboutSource}/></> :
        <p className="hint">No source selected for this page. A public URL alone does not identify its implementation.</p>}
  </div>
}
