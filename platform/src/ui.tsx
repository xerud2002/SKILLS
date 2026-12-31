import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Accessibility, Braces, CircleAlert, Download, FileText, Gauge, LoaderCircle, Route, Smartphone, X } from 'lucide-react'
import { hasExampleEvidence } from './contracts.ts'
import type { Audit, Evidence, EvidenceKind, PageTraffic, Run, Workspace } from './contracts.ts'

export const categoryIcons = {
  'Technical SEO': Route, 'On-page SEO': FileText, Accessibility, 'Structured data': Braces, Performance: Gauge, Experience: Smartphone,
}
export const base = (teamId: number) => `/api/workspaces/${teamId}`
export const go = (teamId: number, screen: string) => { location.hash = `${teamId}/${screen}` }
export const shortUrl = (text: string) => {
  const url = new URL(text)
  return url.host + (url.pathname === '/' ? '' : url.pathname)
}
export const dateLabel = (date: string) => new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
}).format(new Date(date))
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'The operation failed.'

async function checked(input: string, options?: RequestInit) {
  const response = await fetch(input, options)
  if (!response.ok) {
    if (response.headers.get('Content-Type')?.includes('application/json')) {
      const data = await response.json()
      throw new Error(data.error || `Request failed (${response.status}).`)
    }
    throw new Error(`Local server returned HTTP ${response.status}.`)
  }
  return response
}

export async function post<T = unknown>(path: string, data: unknown = {}): Promise<T> {
  const response = await checked(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
  return response.json()
}

export function useRemote<T>(url: string | null, revision = 0) {
  const [result, setResult] = useState<{ url: string; revision: number; data: T | null; error: string }>()
  useEffect(() => {
    if (!url) return
    const signal = new AbortController()
    checked(url, { signal: signal.signal }).then(res => res.json()).then(data => {
      if (!signal.signal.aborted) setResult({ url, revision, data, error: '' })
    }).catch(error => {
      if (!signal.signal.aborted) setResult({ url, revision, data: null, error: errorMessage(error) })
    })
    return () => signal.abort()
  }, [url, revision])
  return result?.url === url ? { ...result, refreshing: result.revision !== revision } : { data: null, error: '', refreshing: true }
}

export function useSiteEvidence(team: Workspace, siteId: number, kind: EvidenceKind, source?: string) {
  const saved = team.evidence.find(item => item.siteId === siteId && item.kind === kind && (!source || item.source === source))
  const example = !team.id && !source && hasExampleEvidence(kind)
  const path = saved ? `${base(team.id)}/evidence/${saved.id}` : example ? `/api/example/evidence/${kind}` : null
  return { ...useRemote<Evidence>(path), saved, path }
}

export function usePeer(team: Workspace, audit: Audit) {
  const [id, setId] = useState(team.id ? '' : 'demo')
  const host = new URL(audit.url).hostname
  const sites = new Map(team.sites.filter(site => new URL(site.url).hostname !== host).map(site => [site.id, site]))
  const choices = team.runs.filter(run => sites.has(run.siteId) && run.findings !== null)
  const path = !id ? null : id === 'demo' ? '/api/example/peer' : `${base(team.id)}/audits/${id}`
  const { data: peer, error, refreshing } = useRemote<Audit>(path)
  const picker = <>
    {team.id > 0 && choices.length > 0 && <label className="field narrow">Other website and audit
      <select value={id} onChange={e => setId(e.target.value)}><option value="">Choose a saved audit</option>
        {choices.map(r => <option key={r.id} value={r.id}>{shortUrl(sites.get(r.siteId)!.url)} / {dateLabel(r.created)} / #{r.id}</option>)}
      </select></label>}
    <Message text={error}/>
    {id && !peer && !error && <Loading text="Loading comparison"/>}
  </>
  return { id, peer, picker, available: choices.length > 0 || !team.id, loading: !!path && refreshing }
}

export function Message({ text }: { text: string }) {
  if (!text) return null
  return <div role="alert" className="alert"><CircleAlert size={17}/>{text}</div>
}

export function Loading({ text = 'Loading workspace' }: { text?: string }) {
  return <div className="loading" role="status"><LoaderCircle className="spin" size={20}/>{text}</div>
}

export function Status({ run }: { run: Run }) {
  return <span className={`status ${run.state}`}><i/>{run.state === 'complete' ? 'Completed' : run.state}</span>
}

export function Paged<T>({ rows, children, columns }: {
  rows: T[]; children: (item: T, index: number) => ReactNode; columns?: number
}) {
  const [offset, setOffset] = useState(0)
  const size = 40
  const start = offset >= rows.length ? 0 : offset
  const pager = <div className="pager actions">
    <button type="button" className="link" disabled={!start} onClick={() => setOffset(start - size)}>Previous</button>
    <span role="status">{start + 1} to {Math.min(start + size, rows.length)} of {rows.length}</span>
    <button type="button" className="link" disabled={start + size >= rows.length} onClick={() => setOffset(start + size)}>Next</button>
  </div>
  return <>
    {rows.slice(start, start + size).map((item, index) => children(item, start + index))}
    {rows.length > size && (columns ? <tr><td colSpan={columns}>{pager}</td></tr> : pager)}
  </>
}

export function TrafficRows({ audit, rows, inspect }: {
  audit: Audit; rows: PageTraffic[]; inspect?: (url: string) => void
}) {
  return <div className="table-wrap" tabIndex={0} role="region" aria-label="Matched audit pages">
    <table><thead><tr><th>Audit record / path</th><th>Clicks</th><th>Impressions</th></tr></thead>
      <tbody><Paged rows={rows} columns={3}>{row => {
        const url = audit.pages[row.record - 1]?.url
        return <tr key={row.record}>
          <td>#{row.record} {url && (inspect ?
            <button className="link" onClick={() => inspect(url)}>{new URL(url).pathname}</button> : new URL(url).pathname)}</td>
          <td>{row.prior.clicks} to {row.current.clicks}</td>
          <td>{row.prior.impressions} to {row.current.impressions}</td>
        </tr>
      }}</Paged></tbody>
    </table>
  </div>
}

export function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])
  return <dialog ref={ref} aria-labelledby="dialog-title" onCancel={close}>
    <div className="dialog-top"><h2 id="dialog-title">{title}</h2>
      <button className="icon" type="button" onClick={close} aria-label="Close"><X size={20}/></button>
    </div>{children}
  </dialog>
}

export function DownloadFile({ name, children, ...source }: { name: string; children: ReactNode } & ({ src: string } | { text: string })) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function download() {
    setBusy(true)
    setError('')
    try {
      const blob = 'src' in source ? await (await checked(source.src)).blob() : new Blob([source.text], { type: 'text/plain;charset=utf-8' })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = name
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
    } catch (error) { setError(errorMessage(error)) }
    finally { setBusy(false) }
  }
  return <><button type="button" className="button" disabled={busy} onClick={download}>
    {busy ? <LoaderCircle className="spin"/> : <Download/>}{busy ? 'Preparing…' : children}
  </button>{error && <Dialog title="Download failed" close={() => setError('')}><Message text={error}/></Dialog>}</>
}
