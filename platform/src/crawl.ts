import type { CrawlCounts, PageObservation } from './contracts.ts'

export class CrawlInterrupted extends Error {}

export type Seed = { captured: string; sitemap: string; locations: string[]; complete: boolean }
export type Step = {
  page: PageObservation; added: string[]; links: number[]; limited: boolean; notes: string[]; stop: string | null
}
export type Journal = {
  seed: Seed | null; steps: Iterable<Step>; elapsedMs: number
  check: () => void
  begin: (seed: Seed, counts: CrawlCounts) => void
  append: (record: number, data: string, counts: CrawlCounts) => void
  finish: () => void
}

export const initialCounts = (): CrawlCounts => ({
  discovered: 1, queued: 1, checked: 0, skipped: 0, blocked: 0, failed: 0, elapsedMs: 0,
})

// Each journal entry contains new addresses once and integer references for repeated links.
// Replaying committed entries restores the same redirect, link and sitemap order without HTTP.
export class Frontier {
  private urls: string[] = []
  private ids = new Map<string, number>()
  private pending: Set<string>
  private remaining: Set<string>
  private seen = new Set<string>()
  private priority: string | null = null
  private edges = 0
  private bytes = 0
  private decoded = 0
  inlinks = new Map<string, number[]>()
  counts = initialCounts()
  limited = false
  stop: string | null = null

  constructor(root: string, locations: string[]) {
    this.pending = new Set([root])
    this.remaining = new Set(locations)
    this.admit(root)
    for (const url of locations) this.admit(url)
    this.counts.discovered = this.counts.queued = this.urls.length
  }

  private admit(url: string) {
    const id = this.ids.get(url)
    if (id !== undefined) return id
    if (this.urls.length >= 10_000) return null
    this.ids.set(url, this.urls.length)
    return this.urls.push(url) - 1
  }

  next() {
    return this.priority ?? this.pending.values().next().value ?? this.remaining.values().next().value
  }

  entry(page: PageObservation, links: Set<string>, notes: string[], stop: string | null): Step {
    const first = this.urls.length
    const ids: number[] = []
    let limited = false
    for (const link of links) {
      const id = this.admit(link)
      if (id === null || this.edges + ids.length >= 200_000) limited = true
      else ids.push(id)
    }
    return { page, added: this.urls.slice(first), links: ids, limited, notes, stop }
  }

  apply(step: Step, size: number) {
    const { page } = step
    if (page.url !== this.next()) throw new Error('Inconsistent crawl checkpoint')
    this.pending.delete(page.url)
    this.remaining.delete(page.url)
    this.seen.add(page.url)
    this.priority = null
    this.limited ||= step.limited
    for (const link of step.added) this.admit(link)
    for (const id of step.links) {
      const link = this.urls[id]
      if (!link) throw new Error('Invalid crawl link reference')
      if (!this.seen.has(link)) this.pending.add(link)
      const sources = this.inlinks.get(link) ?? []
      sources.push(this.seen.size)
      this.inlinks.set(link, sources)
    }
    // Keep discovering pages even when the graph's edge budget is exhausted.
    for (const link of step.added) this.pending.add(link)
    this.edges += step.links.length
    if (page.redirect && !this.seen.has(page.redirect) && new URL(page.redirect).origin === new URL(page.url).origin) {
      if (this.admit(page.redirect) === null) this.limited = true
      else this.priority = page.redirect
    }
    const counts = this.counts
    counts.discovered = this.urls.length
    counts.queued = this.urls.length - this.seen.size
    if (page.robots === 'block') counts.blocked++
    else if (!page.status || page.status >= 400 || page.findings.some(f => f.code === 'incomplete')) counts.failed++
    else if (!page.html && !page.redirect) counts.skipped++
    else counts.checked++
    this.bytes += size
    this.decoded += page.bytes ?? 0
    this.stop = step.stop
    if (!this.stop && (this.bytes >= 32 * 1024 * 1024 || this.decoded >= 512 * 1024 * 1024)) {
      this.stop = 'Collection stopped at the local evidence or decoded HTML size limit.'
    }
  }
}
