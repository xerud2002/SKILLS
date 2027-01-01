import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { CalendarClock } from 'lucide-react'
import type { DailySource, DailyStatus, Site, Workspace } from './contracts.ts'
import { base, dateLabel, errorMessage, Message, post, useRemote } from './ui.tsx'

const sources = {
  search: ['Google Search Console', 'Clicuri, afișări și pagini care au pierdut trafic. Opțional, verifică indexarea.'],
  ga4: ['Google Analytics 4', 'Vizite, evenimente cheie și surse, inclusiv Yahoo și asistenți AI când apar în GA4.'],
  bing: ['Bing Webmaster Tools', 'Clicuri și afișări în Bing pentru originea site-ului.'],
  pageSpeed: ['PageSpeed Insights', 'Google va încărca pagina de start și resursele ei pentru o simulare mobilă.'],
  crux: ['Chrome UX Report', 'Google primește adresa de start pentru date reale despre viteza pe telefon, dacă există.'],
  firestore: ['Cloud Firestore', 'Două rapoarte agregate pregătite în baza conectată. Citirile pot avea costuri.'],
  realtime: ['Realtime Database', 'Două rapoarte agregate pregătite în baza conectată. Citirile pot avea costuri.'],
} satisfies Record<DailySource, [string, string]>

export function DailyReports({ team, site, refresh }: { team: Workspace; site: Site; refresh: () => void }) {
  const path = `${base(team.id)}/sites/${site.id}/daily`
  const [revision, update] = useState(0)
  const { data, error } = useRemote<DailyStatus[]>(path, revision)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState('')
  const target = new URL(site.url)
  const domain = 'sc-domain:' + target.hostname.replace(/^www\./, '')
  const [selected, select] = useState<DailySource>('search')
  const [approved, approve] = useState(false)
  const current = data?.find(d => d.source === selected)
  const enabled = data?.filter(d => d.nextRun) ?? []
  const running = enabled.some(d => d.running || !d.lastRun)
  useEffect(() => {
    const timer = setInterval(() => update(n => n + 1), running ? 3000 : 30_000)
    return () => clearInterval(timer)
  }, [running])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setFailure('')
    try {
      if (current?.nextRun) {
        await post(`${path}/stop`, { source: selected })
      } else {
        const result = await post<{ url: string | null }>(path, {
          source: selected, authorized: form.has('authorized'), target: form.get('target') ?? undefined,
          inspections: Number(form.get('inspections') ?? 0),
          ...(form.has('acceptReadCosts') && { acceptReadCosts: true }),
        })
        if (result.url) return location.assign(result.url)
      }
      approve(false)
      update(n => n + 1)
      refresh()
    } catch (error) {
      setFailure(errorMessage(error))
      update(n => n + 1)
    }
    finally { setBusy(false) }
  }

  return <section className="reading-note" lang="ro">
    <h2><CalendarClock/>Rapoarte zilnice</h2>
    <p>Sitefold verifică sursele alese acum și apoi la fiecare 24 de ore, chiar dacă închizi browserul.
      Pentru trafic compară două perioade de 7 zile, până acum 3 zile. Nu modifică site-ul.</p>
    <Message text={error || failure}/>
    {data && !enabled.length && <p><b>Nicio sursă activă.</b> Începe cu Google Search Console.</p>}
    {enabled.length > 0 && <div className="feed-grid" aria-live="polite">
      {enabled.map(d => <div className="feed" key={d.source}>
        <h3>{sources[d.source][0]}</h3>
        <small>{d.running ? 'Colectare în curs…' : d.lastRun ? `Ultima încercare: ${dateLabel(d.lastRun)}` : 'În așteptare'}</small>
        {d.target && <small>{d.target}{d.inspections > 0 && ` · până la ${d.inspections} URL-uri/zi`}</small>}
        {d.summary && <p>{d.summary}</p>}
        <Message text={d.error ?? ''}/>
        {!d.available && <p>Configurarea lipsește. Oprește sursa sau verifică setările serverului.</p>}
        <small>Următoarea verificare: {dateLabel(d.nextRun!)}</small>
        <div className="actions">
          {d.evidenceId && <a className="link" onClick={refresh} href={`#${team.id}/evidence/${d.evidenceId}`}>Vezi raportul</a>}
          {d.indexId && <a className="link" href={`#${team.id}/indexing/${site.id}/${d.indexId}`}>Vezi indexarea</a>}
          <button type="button" className="link" disabled={busy} onClick={() => { approve(false); select(d.source) }}>Gestionează</button>
        </div>
      </div>)}
    </div>}
    {data && <label className="field narrow">Sursa de date
      <select disabled={busy} value={selected} onChange={e => {
        const next = data.find(d => d.source === e.target.value)
        if (next) select(next.source)
        approve(false)
        setFailure('')
      }}>
        {data.map(d => <option key={d.source} value={d.source}>{sources[d.source][0]} · {d.nextRun ? 'programat' :
          d.available ? 'disponibil pentru autorizare' : 'neconfigurat'}</option>)}
      </select></label>}
    {current && <form key={`${selected}-${!!current.nextRun}`} onSubmit={submit} className="form">
      <p>{sources[selected][1]}</p>
      {current.nextRun ? <>
        <small>Oprirea anulează citirile viitoare, nu șterge rapoartele. Poți revoca accesul și în contul furnizorului.</small>
        <div><button className="button" disabled={busy}>Oprește colectarea zilnică</button></div>
      </> : !current.available ? <p className="hint">
        {selected === 'ga4' || selected === 'search'
          ? <>Este necesară o singură configurare Google pe server. <a className="link" href="https://console.cloud.google.com/projectcreate"
            target="_blank" rel="noreferrer">Creează proiectul Google</a>, apoi urmează pașii din Google setup de mai jos.
            Administratorul configurează accesul zilnic securizat. Nu trimite parole sau chei în chat.</>
          : 'Configurarea pe server lipsește. Vezi instrucțiunile de conectare mai jos.'}
      </p> : <>
        {selected === 'search' && <>
          <label className="field narrow">Proprietatea verificată în Google
            <select name="target" onChange={() => approve(false)}><option value={domain}>{domain}</option><option>{target.origin}/</option></select></label>
          <label className="field narrow">Verificări de indexare pe zi
            <select name="inspections" onChange={() => approve(false)}><option value="0">Fără verificări de indexare</option>
              {[10, 100, 500, 1500].map(n => <option value={n} key={n}>Până la {n} URL-uri</option>)}</select></label>
          <small>Dacă alegi indexarea, Google primește pe rând adresa de start și URL-uri publice din cel mai recent audit,
            inclusiv paginile descoperite în viitor. Fără audit verificăm doar adresa de start. Fiecare URL consumă din cota Google.</small>
        </>}
        {selected === 'ga4' && <>
          <label className="field narrow">ID numeric GA4 (opțional)
            <input name="target" autoComplete="off" inputMode="numeric" pattern="[1-9][0-9]{0,19}" onChange={() => approve(false)} placeholder="Detectare automată"/></label>
          <small>Dacă lași liber, Sitefold va consulta lista conturilor și fluxurilor prin Google Analytics Admin și va selecta doar o potrivire unică pentru {target.hostname}.</small>
        </>}
        {(selected === 'firestore' || selected === 'realtime') && <label className="check">
          <input name="acceptReadCosts" type="checkbox" required/>
          Accept eventualele costuri Firebase pentru citirea a două rapoarte pe zi, până la oprire.</label>}
        <label className="check"><input name="authorized" type="checkbox" required checked={approved} onChange={e => approve(e.target.checked)}/>
          Autorizez citirea zilnică pentru {site.url}, folosirea cotelor și salvarea rezultatelor pentru echipă pe durata păstrării bazei de date.
          Accesul OAuth zilnic se păstrează criptat pe server până la oprire. Deconectarea din cont nu oprește programarea.</label>
        <div><button className="button primary" disabled={busy}>{busy ? 'Se conectează…' :
          selected === 'search' || selected === 'ga4' ? 'Autorizează cu Google' : selected === 'bing' ? 'Autorizează cu Bing' : 'Activează colectarea zilnică'}</button></div>
      </>}
    </form>}
    <p className="muted">DataForSEO și Google Business Profile necesită acord separat la fiecare solicitare.</p>
  </section>
}
