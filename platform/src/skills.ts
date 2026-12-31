import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { stringify } from 'csv-stringify/sync'
import { z } from 'zod'
import type { CitationResult, IndexResult, PageObservation, SearchResult } from './contracts.ts'
import { UserError } from './errors.ts'

const root = resolve(import.meta.dirname, '..', '..')
const venv = join(root, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin', 'python' + (process.platform === 'win32' ? '.exe' : ''))
const python = process.env.SITEFOLD_PYTHON || (existsSync(venv) ? venv : process.platform === 'win32' ? 'python' : 'python3')
const run = promisify(execFile)
const scripts = {
  'seo-index-intent': 'reconcile.py',
  'gsc-export-comparison': 'compare.py',
  'ai-citation-evidence': 'summarize.py',
}

async function invoke(name: keyof typeof scripts, files: Record<string, string>, args: string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'sitefold-'))
  try {
    for (const [file, contents] of Object.entries(files)) {
      if (Buffer.byteLength(contents) > 4 * 1024 * 1024) throw new UserError('Use files up to 4 MiB each.')
      await writeFile(join(dir, file), contents, { flag: 'wx', mode: 0o600 })
    }
    const script = join(root, '.github', 'skills', name, 'scripts', scripts[name])
    const { stdout } = await run(python, ['-I', '-B', script, ...args], {
      cwd: dir, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024, timeout: 30_000,
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
    })
    return JSON.parse(stdout) as unknown
  } catch (error) {
    if (error instanceof UserError) throw error
    if (error instanceof Error && 'stderr' in error && typeof error.stderr === 'string') {
      const reason = /: error: ([A-Za-z0-9 _;,.()/<=-]{1,180})\s*$/.exec(error.stderr)?.[1]
      if (reason) throw new UserError(reason)
      if ('code' in error && error.code === 2 && error.stderr.includes(': error:')) {
        throw new UserError('The analysis helper rejected the file. Check its encoding, dates and column formats.')
      }
    }
    throw new UserError(`Could not run ${name}. Check Python 3.11+, the local helper and input sizes.`, 503)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export function inventoryCsv(pages: PageObservation[]) {
  return stringify(pages.map(p => ({
    url: p.url, template: 'sample', intent: 'unknown', status: p.status ?? 'unknown',
    robots: p.robots, noindex: p.noindex, canonical: p.canonical ?? '', redirect: p.redirect ?? '',
    sitemap: p.sitemap, inlinks: p.inlinks, inspection: 'unknown',
  })), { header: true })
}

const count = z.int().nonnegative()
const indexOutput = z.looseObject({
  records: count, inspection_known: count,
  coverage: z.looseObject({
    intent: z.record(z.string(), count),
    expected_target: z.object({ matched: count, mismatched: count, unobserved: count }),
  }),
  target_blockers: z.looseObject({ distinct_targets: count }),
  findings: z.array(z.looseObject({
    template: z.string(), code: z.string(), level: z.string(), count,
    examples: z.array(z.looseObject({ record: count, target_record: count.nullable() })),
  })),
})

export async function reconcile(inventory: string): Promise<IndexResult> {
  return indexOutput.parse(await invoke('seo-index-intent', { 'inventory.csv': inventory }, ['inventory.csv']))
}

const totals = z.object({ clicks: count, impressions: count, ctr_pct: z.number().nullable() })
const delta = z.looseObject({ clicks: z.int(), impressions: z.int(), ctr_pp: z.number().nullable() })
const difference = z.object({ prior: totals, current: totals, delta })
const quality = z.looseObject({ at_row_limit: z.boolean().nullable() })
const searchOutput = z.looseObject({
  dates: z.object({ prior: z.array(z.string()), current: z.array(z.string()) }),
  totals: difference, by: z.string(), dimensions: z.array(z.string()), segment_count: count,
  segments: z.array(z.looseObject({
    prior_record: count.nullable(), current_record: count.nullable(),
    prior: totals.nullable(), current: totals.nullable(), delta: delta.nullable(),
    bridge: z.looseObject({ overlap: z.string(), matched_totals: difference.nullable() }).optional(),
  })),
  quality: z.object({ prior: quality, current: quality }),
  bridge: z.looseObject({
    overlap: z.string(), matched_keys: count, matched_gains: count, matched_losses: z.int(),
    prior_only_clicks: count, current_only_clicks: count,
  }),
})

export async function compare(prior: string, current: string, receipts: string, by = 'key'): Promise<SearchResult> {
  return searchOutput.parse(await invoke('gsc-export-comparison', {
    'prior.csv': prior, 'current.csv': current, 'windows.json': receipts,
  }, ['prior.csv', 'current.csv', '--metadata', 'windows.json', '--by', by]))
}

const group = z.looseObject({
  engine: z.string(), market: z.string(), date: z.string(), assessed: count, cited: count, mention_only: count,
  excluded: count, citation_pct: z.number().nullable(),
  prompts: z.looseObject({ equal_weight_citation_pct: z.number().nullable() }),
})
const citationOutput = z.looseObject({
  runs: count, groups: z.array(group),
  comparison: z.looseObject({ shared_prompts: count, delta_pp: z.number().nullable() }).optional(),
})

export async function summarize(ledger: string, hostname: string, cohorts?: [string, string]): Promise<CitationResult> {
  const args = ['answers.csv', '--host', hostname]
  if (cohorts) args.push('--compare', ...cohorts)
  return citationOutput.parse(await invoke('ai-citation-evidence', { 'answers.csv': ledger }, args))
}
