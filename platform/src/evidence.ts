import { stringify } from 'csv-stringify/sync'
import { z } from 'zod'
import type { Evidence } from './contracts.ts'
import { UserError } from './errors.ts'
import { importVitals } from './performance.ts'
import { compare, reconcile, summarize } from './skills.ts'

const file = z.string().min(1).max(4 * 1024 * 1024)
const cohort = z.string().regex(/^[A-Za-z0-9._-]{1,64}:[A-Z]{2}:\d{4}-\d\d-\d\d$/)
const cohorts = z.tuple([cohort, cohort]).optional()
const label = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/)
const inputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('inventory'), inventory: file }),
  z.object({ kind: z.literal('citations'), ledger: file, cohorts }),
  z.object({ kind: z.literal('answers'), cohorts, entries: z.array(z.object({
    run: label, engine: label, market: z.string().regex(/^[A-Z]{2}$/), date: z.iso.date(), prompt: label,
    status: z.enum(['complete', 'partial', 'failed']), mention: z.enum(['yes', 'no', 'unknown']),
    sources: z.string().max(8192), evidence: z.union([label, z.literal('')]),
  })).min(1).max(100) }),
  z.object({ kind: z.literal('search'), prior: file, current: file, receipts: z.string().min(1).max(32768),
    by: z.enum(['key', 'page', 'query', 'country', 'device']).default('key') }),
  z.object({ kind: z.literal('vitals'), report: file }),
])

function json(text: string): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch (error) {
    if (error instanceof SyntaxError) throw new UserError('Invalid JSON file. Check the document format.')
    throw error
  }
}

export function checkProperty(site: URL, property: string) {
  const domain = property.startsWith('sc-domain:') ? property.slice(10) : ''
  const prefix = URL.parse(property)
  const matches = domain
    ? domain.includes('.') && (site.hostname === domain || site.hostname.endsWith(`.${domain}`))
    : prefix && prefix.origin === site.origin && site.href.startsWith(prefix.href)
  if (!matches) throw new UserError('The Search Console property must cover the selected project URL.')
}

export async function analyzeEvidence(body: unknown, site: URL): Promise<Evidence> {
  const input = inputSchema.safeParse(body)
  if (!input.success) throw new UserError('Check the evidence files and fields. Use short IDs, valid dates and two-letter markets.')
  const data = input.data
  switch (data.kind) {
    case 'inventory':
      return { kind: data.kind, result: await reconcile(data.inventory) }
    case 'vitals':
      return { kind: data.kind, result: importVitals(json(data.report), site.href) }
    case 'search': {
      const receipts = z.object({ prior: z.object({ property: z.string() }) }).safeParse(json(data.receipts))
      if (!receipts.success) throw new UserError('Supply the prior and current window receipts.')
      checkProperty(site, receipts.data.prior.property)
      return { kind: data.kind, result: await compare(data.prior, data.current, data.receipts, data.by) }
    }
    case 'answers':
    case 'citations': {
      const ledger = data.kind === 'citations' ? data.ledger : stringify(data.entries.flatMap(entry =>
        entry.sources.trim().split(/\r?\n/).map(source => ({
          run_id: entry.run, engine: entry.engine, market: entry.market, date: entry.date, prompt_id: entry.prompt,
          status: entry.status, mention: entry.mention, linked_url: source.trim(), evidence: entry.evidence,
        }))), { header: true })
      return { kind: 'citations', result: await summarize(ledger, site.hostname, data.cohorts) }
    }
  }
}
