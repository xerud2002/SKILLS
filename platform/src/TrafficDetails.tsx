import { useState } from 'react'
import { stringify } from 'csv-stringify/browser/esm/sync'
import { ArrowDownRight, ArrowUpRight, X } from 'lucide-react'
import { offsetDay } from './contracts.ts'
import type { Evidence, EvidenceItem, Site } from './contracts.ts'
import { aiLabels, isRate, metricLabels } from './traffic.ts'
import type { Dates, Metric, Metrics, TrafficReport, TrafficRow, TrafficWindow } from './traffic.ts'
import { base, dateLabel, DownloadFile, Loading, Message, Paged, useRemote } from './ui.tsx'

const calendar = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })
const dayLabel = (date: string) => calendar.format(new Date(date))
export const rangeLabel = ({ start, end }: Dates) => `${dayLabel(start)} to ${dayLabel(end)}`
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 3 })
const format = (value: number) => value && Math.abs(value) < .001 ? value.toExponential(2) : number.format(value)
const reading = (key: Metric, value?: number) =>
  value === undefined ? 'Unknown' : isRate(key) ? `${format(100 * value)}%` : format(value)
const metricKeys = (values: Metrics) => Object.keys(values) as Metric[]
type Windows = Pick<TrafficReport, 'current' | 'prior'>

function Change({ metric, now, before }: { metric: Metric; now: number; before: number }) {
  const change = (now - before) * (isRate(metric) ? 100 : 1)
  if (!change) return <small>No change</small>
  return <span className={`delta ${change > 0 ? 'up' : 'down'}`}>
    {change > 0 ? <ArrowUpRight size={15}/> : <ArrowDownRight size={15}/>}
    {change > 0 && '+'}{format(change)}{isRate(metric) && ' pp'}
  </span>
}

export function Indicators({ current, prior }: Windows) {
  const measured = new Set([...metricKeys(current.metrics), ...metricKeys(prior?.metrics ?? {})])
  if (measured.has('keyEvents')) {
    measured.add('clickEvents')
    measured.add('sessionKeyEventRate')
  }
  if (measured.has('clicks') && measured.has('impressions')) measured.add('ctr')
  if (measured.has('convertedSessions')) measured.add('convertedRate')
  const partial = current.incomplete || prior?.incomplete
  return <>
    <dl className="indicators">
      {[...measured].map(key => {
        const now = current.metrics[key], before = prior?.metrics[key]
        return <div key={key} className="card">
          <dt>{metricLabels[key]}</dt><dd>{reading(key, now)}</dd>
          {prior && <dd className="actions">
            <small>Previous: {reading(key, before)}</small>
            {!partial && now !== undefined && before !== undefined && <Change metric={key} now={now} before={before}/>}
          </dd>}
        </div>
      })}
    </dl>
    <p className="muted">Unknown means not reported or no valid denominator. {prior && (partial ?
      'Partial coverage: changes withheld.' : 'Changes are absolute. Rate changes use percentage points (pp).')}</p>
  </>
}

function daily(window: TrafficWindow) {
  const rows = new Map(window.rows.filter(row => row.kind === 'day').map(row => [row.label, row.metrics]))
  const days = []
  for (let date = window.start; date <= window.end; date = offsetDay(date, 1)) {
    days.push({ date, metrics: rows.get(date) })
  }
  return days
}

function DailyTrend({ current, prior }: Windows) {
  const [index, setIndex] = useState(0)
  const now = daily(current), before = prior ? daily(prior) : []
  const both = [...now, ...before]
  const keys = [...new Set(both.flatMap(day => metricKeys(day.metrics ?? {})))]
  const metric = keys[index]
  if (!metric) return null
  const peak = Math.max(...both.map(day => day.metrics?.[metric] ?? 0))
  const step = 600 / now.length
  const width = step * (prior ? .34 : .64)
  return <section className="card padded">
    <div className="section-head">
      <h2>Daily trend</h2>
      <label className="field">Daily metric<select value={index} onChange={e => setIndex(Number(e.target.value))}>
        {keys.map((key, i) => <option value={i} key={key}>{metricLabels[key]}</option>)}</select></label>
    </div>
    <div className="actions chart-key">
      <span>Current</span>{prior && <span className="previous">Previous</span>}
      <small>Peak: {reading(metric, peak)}. A tick is zero; a gap is unknown.</small>
    </div>
    <svg className="daily-chart" viewBox="0 0 600 102" preserveAspectRatio="none" aria-hidden="true">
      {[before, now].map((days, series) => days.map(({ date, metrics }, i) => {
        const value = metrics?.[metric]
        if (value === undefined) return null
        const height = value ? Math.max(2, value / peak * 100) : 1
        return <rect key={date} className={series ? 'current' : 'previous'} rx="1"
          x={step * (i + (prior ? series ? .52 : .14 : .18))} y={101 - height} width={width} height={height}>
          <title>{dayLabel(date)}: {reading(metric, value)}</title>
        </rect>
      }))}
    </svg>
    <div className="section-head"><small>{dayLabel(current.start)}</small><small>{dayLabel(current.end)}</small></div>
    <details className="reading-note">
      <summary>Daily values / {metricLabels[metric]}</summary>
      <div className="table-wrap" tabIndex={0} role="region" aria-label="Daily traffic values">
        <table><thead><tr><th>Current day</th><th>{metricLabels[metric]}</th>
          {prior && <><th>Previous day</th><th>{metricLabels[metric]}</th></>}</tr></thead>
          <tbody>{now.map((day, i) => <tr key={day.date}>
            <th scope="row">{dayLabel(day.date)}</th><td>{reading(metric, day.metrics?.[metric])}</td>
            {prior && <><td>{dayLabel(before[i]!.date)}</td><td>{reading(metric, before[i]!.metrics?.[metric])}</td></>}
          </tr>)}</tbody>
        </table>
      </div>
    </details>
  </section>
}

const dimensions = { source: 'Session sources', event: 'Events', device: 'Devices' }
type Dimension = keyof typeof dimensions
type Group = { label: string; channel?: string; current?: Metrics; prior?: Metrics }
const isAI = (label: string) => aiLabels.some(name => name === label)
const groupId = (row: Group) => `${row.label}:${row.channel ?? ''}`

function breakdown({ current, prior }: Windows, kind: Dimension) {
  const groups = new Map<string, Group>()
  for (const [key, window] of [['current', current], ['prior', prior]] as const) {
    for (const row of window?.rows ?? []) {
      if (row.kind !== kind) continue
      const id = groupId(row)
      const group = groups.get(id) ?? { label: row.label, ...(row.channel && { channel: row.channel }) }
      group[key] = row.metrics
      groups.set(id, group)
    }
  }
  const volume = kind === 'event' ? 'eventCount' : 'sessions'
  return [...groups.values()].sort((a, b) => (b.current?.[volume] ?? -1) - (a.current?.[volume] ?? -1))
}

function inspectGroup(kind: Dimension, group: Group, comparing: boolean) {
  if (comparing && (!group.current || !group.prior)) return 'Only one period has this row. Check tagging, dates and reporting thresholds before inferring a change.'
  if (kind === 'device') return 'Test the main form and checkout on this device class. Compare the same key event after a reviewed change.'
  if (kind === 'event') return group.label === 'click' ?
    'Check outbound link tracking. Add separate, consented button events for internal actions and verify each fires once.' :
    'Test one successful action and one failed action. Count only the intended success, and check for duplicate tags.'
  if (isAI(group.label)) return 'Verify the referring label in GA4. Inspect separately captured answers before making any claim about citations.'
  return 'Review campaign tagging and landing-page intent for this channel. Recheck sessions and key events with unchanged attribution settings.'
}

function Acquisition({ current, prior }: Windows) {
  const [kind, setKind] = useState<Dimension>('source')
  const [channel, setChannel] = useState('')
  const [onlyAI, setOnlyAI] = useState(false)
  const [id, setId] = useState('')
  const all = breakdown({ current, prior }, kind)
  const channels = new Set(all.flatMap(row => row.channel ? [row.channel] : []))
  const rows = kind === 'source' ? all.filter(row => (!channel || row.channel === channel) && (!onlyAI || isAI(row.label))) : all
  const selected = rows.find(row => groupId(row) === id)
  const keys: Metric[] = kind === 'event' ? ['eventCount', 'keyEvents'] : ['sessions', 'engagedSessions', 'keyEvents']
  return <section className="card padded">
    <h2>Acquisition &amp; actions</h2>
    <div className="actions report-actions">
      {(Object.keys(dimensions) as Dimension[]).map(key => <button key={key} className="button" aria-pressed={kind === key}
        onClick={() => { setKind(key); setId('') }}>{dimensions[key]}</button>)}
    </div>
    {kind === 'source' ? <>
      <p>Yahoo, Bing and AI labels reflect GA4 session attribution. They do not establish a citation or identify a person.
        Other sources combine unrecognized labels. Filters affect this table only.</p>
      <div className="actions">
        <label className="field">Channel<select value={channel} onChange={e => { setId(''); setChannel(e.target.value) }}>
          <option value="">All channels</option>{[...channels].sort().map(name => <option key={name}>{name}</option>)}
        </select></label>
        <label className="check"><input type="checkbox" checked={onlyAI} onChange={e => { setOnlyAI(e.target.checked); setId('') }}/>
          Known AI sources only</label>
      </div>
    </> : <p>{kind === 'event' ? 'Selected event names only. A form submission, click or purchase event is not an independently confirmed sale.' :
      'Device categories are reported by GA4, not measured viewport widths.'}</p>}
    {!rows.length ? <p role="status">No matching observations. This is not evidence of zero traffic.</p> :
      <div className={selected ? 'detail-split' : undefined}>
        <div className="table-wrap" tabIndex={0} role="region" aria-label={dimensions[kind]}>
          <table>
            <thead><tr><th>{dimensions[kind]}</th>{kind === 'source' && <th>Channel</th>}
              {keys.map(key => <th key={key}>{metricLabels[key]}</th>)}</tr></thead>
            <tbody><Paged key={`${kind}-${channel}-${onlyAI}`} rows={rows} columns={keys.length + (kind === 'source' ? 2 : 1)}>
              {row => <tr key={groupId(row)} className={selected === row ? 'selected' : ''}>
                <th scope="row"><button className="link" aria-expanded={selected === row}
                  onClick={() => setId(selected === row ? '' : groupId(row))}>{row.label}</button></th>
                {kind === 'source' && <td>{row.channel}</td>}
                {keys.map(key => <td key={key}>{reading(key, row.current?.[key])}
                  {prior && <small>Prev: {reading(key, row.prior?.[key])}</small>}</td>)}
              </tr>}
            </Paged></tbody>
          </table>
        </div>
        {selected && <aside className="hint" aria-label="Selected group">
          <div className="section-head"><b>{selected.label}{selected.channel && ` / ${selected.channel}`}</b>
            <button className="icon" aria-label="Close group" onClick={() => setId('')}><X size={16}/></button></div>
          <p>{inspectGroup(kind, selected, !!prior)}</p>
        </aside>}
      </div>}
  </section>
}

function nextCheck({ current, prior, provider }: TrafficReport) {
  if (current.incomplete || prior?.incomplete) return 'Check missing dates or truncated data with the provider first. Repeat the same dates before changing the website.'
  const now = current.metrics, before = prior?.metrics
  if (now.sessionKeyEventRate !== undefined && before?.sessionKeyEventRate !== undefined &&
      now.sessionKeyEventRate < before.sessionKeyEventRate) {
    return 'The share of sessions with a key event fell. Check consent and tag changes, then compare channels and test the primary action on mobile. Recheck with the same event definitions.'
  }
  if (now.ctr !== undefined && before?.ctr !== undefined && now.ctr < before.ctr) {
    return 'Click-through rate fell. Check placement and audience mix first. Compare titles or ad copy on the same placements before testing one revision.'
  }
  if (now.convertedRate !== undefined && before?.convertedRate !== undefined && now.convertedRate < before.convertedRate) {
    return 'Fewer sessions converted as a percentage. Verify the qualifying session rule and the final confirmation step. Test one form change and measure again.'
  }
  if (provider === 'ga4') return now.keyEvents === 0 && now.sessions ?
    'Sessions were recorded but no key events were reported. Verify the intended key event and its success trigger before assuming leads stopped.' :
    'Check which events represent business outcomes. Verify a successful form or checkout triggers once, then compare the same host and key-event definition.'
  if (provider === 'bing') return 'Review the pages that Bing lists for this origin. A site-level click change alone does not identify the page or prove an indexing problem.'
  return 'Confirm attribution windows and deduplication rules with the source owner. Verify one success path and compare another equal period after a single reviewed change.'
}

function trafficCsv(entry: EvidenceItem, report: TrafficReport) {
  const records: (string | number)[][] = [
    ['site_id', 'hostname', 'report_id', 'saved_utc', 'source', 'timezone', 'window', 'start', 'end', 'partial',
      'group', 'label', 'channel', 'metric', 'value', 'unit', 'warnings'],
  ]
  for (const [key, window] of [['current', report.current], ['previous', report.prior]] as const) {
    if (!window) continue
    const scope = [entry.siteId, report.host, entry.id, entry.created, entry.source, report.timeZone, key, window.start, window.end,
      window.incomplete ? 'yes' : 'not flagged']
    const append = (metrics: Metrics, row?: TrafficRow) => {
      for (const metric of metricKeys(metrics)) records.push([...scope, row?.kind ?? 'total', row?.label ?? '', row?.channel ?? '',
        metric, metrics[metric]!, isRate(metric) ? 'fraction' : 'count', report.warnings.join(' ')])
    }
    append(window.metrics)
    for (const row of window.rows) append(row.metrics, row)
  }
  return stringify(records, { escape_formulas: true, record_delimiter: 'windows' })
}

export function SavedTraffic({ teamId, site, entry }: { teamId: number; site: Site; entry: EvidenceItem }) {
  const { data, error } = useRemote<Evidence>(`${base(teamId)}/evidence/${entry.id}`)
  if (error) return <Message text={error}/>
  if (!data) return <Loading text="Reading traffic report"/>
  const target = new URL(site.url)
  if (data.kind !== 'traffic' || data.result.host !== target.hostname || site.id !== entry.siteId) {
    return <Message text="The saved report does not match this website."/>
  }
  const { current, prior, timeZone, warnings, provider } = data.result
  return <>
    <section className="card padded">
      <div className="section-head">
        <div><h2>#{entry.id} / {entry.source}</h2>
          <p>{site.url} &middot; Saved {dateLabel(entry.created)}</p></div>
        <div className="actions">
          <DownloadFile name={`traffic-${entry.id}.csv`} text={trafficCsv(entry, data.result)}>Traffic CSV</DownloadFile>
          <DownloadFile name={`traffic-${entry.id}.json`} text={JSON.stringify({ ...entry, result: data.result }, null, 2)}>Report JSON</DownloadFile>
        </div>
      </div>
      <p><b>{rangeLabel(current)}</b>{prior && <> vs. {rangeLabel(prior)}</>} &middot; {timeZone}</p>
      {provider === 'ga4' && <p>All paths on {target.hostname}. GA4 reports the share of sessions with a key event separately from key event counts.
        The standard click event normally measures outbound links, not every click.</p>}
      {provider === 'bing' && <p>Bing can include Web, Chat, News, Images, Videos and Knowledge Panel.
        {current.rows.length > 0 && ` Root site: ${target.origin}/`} This is not a Yahoo or AI breakdown.</p>}
      {!!warnings.length && <ul className="hint">{warnings.map(text => <li key={text}>{text}</li>)}</ul>}
      <Indicators current={current} prior={prior}/>
      <h3>What to check next</h3>
      <p>{nextCheck(data.result)}</p>
    </section>
    {provider === 'ga4' && <Acquisition current={current} prior={prior}/>}
    <DailyTrend current={current} prior={prior}/>
  </>
}
