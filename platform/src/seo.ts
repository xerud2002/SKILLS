export const seoNames = {
  visibility: 'Google visibility',
  keywords: 'Ranked keywords & pages',
  competitors: 'Organic competitors',
  backlinks: 'Backlinks & referring domains',
  serp: 'Live search position',
  ai: 'AI mentions',
}
export type SeoKind = keyof typeof seoNames
export const isSeoKind = (value: string): value is SeoKind => Object.hasOwn(seoNames, value)
export const engines = { google: 'Google', bing: 'Bing', yahoo: 'Yahoo' }
export const aiPlatforms = { google: 'Google AI Overviews', chat_gpt: 'ChatGPT' }
export const labsLimits = { visibility: 1, keywords: 50, competitors: 20 }

// Reviewed country/language pairs. The picker never fetches an account or a market list.
export const markets = {
  RO: { label: 'Romania / Romanian', location: 2642, language: 'ro' },
  IE: { label: 'Ireland / English', location: 2372, language: 'en' },
  GB: { label: 'United Kingdom / English', location: 2826, language: 'en' },
  US: { label: 'United States / English', location: 2840, language: 'en' },
  ES_US: { label: 'United States / Spanish', location: 2840, language: 'es' },
  AU: { label: 'Australia / English', location: 2036, language: 'en' },
  CA: { label: 'Canada / English', location: 2124, language: 'en' },
  FR_CA: { label: 'Canada / French', location: 2124, language: 'fr' },
  FR: { label: 'France / French', location: 2250, language: 'fr' },
  DE: { label: 'Germany / German', location: 2276, language: 'de' },
  IT: { label: 'Italy / Italian', location: 2380, language: 'it' },
  MD: { label: 'Moldova / Romanian', location: 2498, language: 'ro' },
  NL: { label: 'Netherlands / Dutch', location: 2528, language: 'nl' },
  PL: { label: 'Poland / Polish', location: 2616, language: 'pl' },
  ES: { label: 'Spain / Spanish', location: 2724, language: 'es' },
}
export type Market = keyof typeof markets
export const isMarket = (value: unknown): value is Market => typeof value === 'string' && Object.hasOwn(markets, value)
export const supportsYahoo = (market: Market) => ['US', 'ES_US', 'AU', 'CA', 'FR_CA', 'FR', 'DE', 'NL', 'PL'].includes(market)
export const supportsChatGPT = (market: Market) => !['RO', 'IE', 'MD'].includes(market)
export const seoTarget = (url: string, kind: SeoKind) => {
  const host = new URL(url).hostname
  return kind === 'serp' ? host : host.replace(/^www\./, '')
}

export type SeoQuote = {
  target: string; estimateUsd: number; maxCostUsd: number | null; state: string | null
}
export type KeywordHint = { label: string | null; page: string | null }
export type SeoReceipt = { id: number; hints?: KeywordHint[] }
export type KeywordRank = {
  rank: number; page: string | null; volume: number | null; difficulty: number | null; updated: string | null
}
type Competitor = { domain: string; shared: number; average: number | null; etv: number | null }
export type SeoReport = { target: string; estimateUsd: number; costUsd: number } & (
  | { kind: 'visibility'; market: Market; top3: number | null; top10: number | null; top100: number | null; etv: number | null }
  | { kind: 'keywords'; market: Market; total: number; rows: KeywordRank[] }
  | { kind: 'competitors'; market: Market; total: number; rows: Competitor[] }
  | { kind: 'backlinks'; links: number | null; domains: number | null; roots: number | null; broken: number | null }
  | { kind: 'serp'; market: Market; engine: keyof typeof engines; device: 'desktop' | 'mobile'; depth: number
      observed: string; organic: number; corrected: boolean; rank: number | null; page: string | null }
  | { kind: 'ai'; market: Market; platform: keyof typeof aiPlatforms; mentions: number | null; volume: number | null }
)

export function seoLabel(report: SeoReport) {
  const name = report.kind === 'serp' ? `${engines[report.engine]} / ${report.device}` :
    report.kind === 'ai' ? aiPlatforms[report.platform] : seoNames[report.kind]
  return report.kind === 'backlinks' ? name : `${name} / ${markets[report.market].label}`
}

export function seoReading(report: SeoReport) {
  switch (report.kind) {
    case 'visibility': return report.top10 === null ? 'Top 10 coverage unknown' : `${report.top10} rankings in the organic top 10`
    case 'keywords': return report.rows.length ? `${report.rows.length} of ${report.total} keyword rows sampled` : 'No keyword rows returned. Coverage unknown.'
    case 'competitors': return report.rows.length ? `${report.rows.length} of ${report.total} overlapping domains sampled` : 'No overlapping domains returned. Coverage unknown.'
    case 'backlinks': return report.domains === null ? 'Referring domains unknown' : `${report.domains} referring domains in the link index`
    case 'ai': return report.mentions === null ? 'AI coverage unknown' : `${report.mentions} mentions in the selected AI source index`
    case 'serp':
      if (report.corrected) return 'Search correction reported. Position withheld.'
      if (!report.organic) return 'No organic results to assess. Position unknown.'
      return report.rank ? `Organic position ${report.rank} for this hostname` : `No hostname match in ${report.organic} organic results`
  }
}
