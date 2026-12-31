import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { atlasUrl, exampleUrl, peerUrl } from './contracts.ts'
import type { Evidence } from './contracts.ts'
import { analyzeEvidence } from './evidence.ts'
import { aboutSource } from './sampleSource.ts'
import type { Transport } from './transport.ts'
import { UserError } from './errors.ts'

const pages = new Map([
  ['/', `<!doctype html><html lang="en"><head><title>Northwind | City guides</title>
    <link rel="canonical" href="/">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta property="og:title" content="Northwind | City guides"><meta property="og:type" content="website">
    <meta property="og:url" content="https://example.test/"><meta property="og:image" content="https://example.test/coast.jpg">
    <meta name="description" content="Short guides and trail maps for your next weekend.">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"Northwind","url":"https://example.test/"}</script>
    <script src="/guide.js" defer></script>
    </head><body><h1>Discover a new city</h1><img width="80" height="45" src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='80' height='45'/%3E">
    <nav><a href="/guides">Guides</a><a href="/about">About</a><a href="/old-map">Maps</a></nav>
    <a href="/private">Staff</a></body></html>`],
  ['/guides', `<!doctype html><html lang="en"><head><title>City guides</title>
    <link rel="canonical" href="/guides">
    <meta property="og:title" content="City guides">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Article"}</script>
    </head><body><h1>Guides</h1><h3>Coastal walks</h3><a href="/">Home</a>
    <a href="/map">Explore the map</a></body></html>`],
  ['/about', aboutSource],
  ['/map', `<!doctype html><html lang="en"><head><title>Walking maps</title>
    <meta name="robots" content="noindex"><link rel="canonical" href="/map">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Walking map","offers":{"@type":"Offer"}}</script>
    <meta name="description" content="Print one of our city maps for your walk.">
    </head><body><h1>Trail maps</h1><a href="/">Home</a></body></html>`],
])

const peer = new Map([
  ['/', `<!doctype html><html lang="en"><head><title>Harbor | Trail notes</title>
    <link rel="canonical" href="/"><meta name="description" content="Plan a walk by the harbor.">
    </head><body><h1>Explore the harbor</h1><a href="/walks">Walks</a></body></html>`],
  ['/walks', `<!doctype html><html lang="en"><head><title>Harbor walks</title>
    <link rel="canonical" href="/walks"></head>
    <body><h1>Harbor walks</h1><a href="/">Home</a></body></html>`],
])

function atlas(url: URL) {
  const headers = { 'content-type': 'text/plain' }
  const ttfbMs = null
  if (url.pathname === '/robots.txt') return { status: 200, headers, ttfbMs, body: 'User-agent: *\nAllow: /' }
  if (url.pathname === '/sitemap.xml') return { status: 404, headers, ttfbMs, body: '' }
  const category = /^\/region-(\d+)$/.exec(url.pathname)
  const links = url.pathname === '/' ? Array.from({ length: 12 }, (_, i) => `/region-${i + 1}`) :
    category ? Array.from({ length: 99 }, (_, i) => `${url.pathname}/trail-${i + 1}`) : ['/']
  const title = url.pathname === '/' ? 'Atlas' : url.pathname.slice(1).replaceAll(/[-/]/g, ' ')
  return { status: 200, headers: { 'content-type': 'text/html' }, ttfbMs,
    body: `<!doctype html><html lang="en"><head><title>${title}</title><link rel="canonical" href="${url.pathname}">
      <meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="Explore ${title}.">
      </head><body><h1>${title}</h1>${links.map(link => `<a href="${link}">${link}</a>`).join('')}</body></html>` }
}

export const exampleGet: Transport = async url => {
  if (url.origin + '/' === atlasUrl) return atlas(url)
  const site = url.origin === new URL(peerUrl).origin ? peer : url.origin === new URL(exampleUrl).origin ? pages : null
  if (!site) throw new UserError('Outside the example site.')
  const path = url.pathname
  const ttfbMs = null
  if (path === '/robots.txt') return {
    status: 200, headers: { 'content-type': 'text/plain' }, ttfbMs,
    body: `User-agent: *\nDisallow: /private\nSitemap: ${url.origin}/sitemap.xml`,
  }
  if (site === pages && path === '/guide.js') return {
    status: 200, headers: { 'content-type': 'text/javascript' }, ttfbMs,
    body: `document.querySelector('h1').textContent = 'Discover a coastal city'
      document.querySelector('img').alt = ''`,
  }
  if (path === '/sitemap.xml') return {
    status: 200, headers: { 'content-type': 'application/xml' }, ttfbMs,
    body: `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${
      [...site.keys()].map(route => `<url><loc>${url.origin + route}</loc></url>`).join('')
    }</urlset>`,
  }
  if (path === '/old-map') return { status: 301, headers: { location: '/map' }, body: '', ttfbMs }
  const body = site.get(path)
  return { status: body ? 200 : 404, headers: { 'content-type': 'text/html' }, body: body ?? '', ttfbMs }
}

export async function exampleEvidence(kind: string): Promise<Evidence> {
  const fixture = (folder: string, name: string) => readFile(resolve(import.meta.dirname, '..', '..', 'tests', 'fixtures', folder, name), 'utf8')
  const target = new URL(exampleUrl)
  if (kind === 'inventory') return analyzeEvidence({ kind, inventory: await fixture('index', 'mapping.csv') }, target)
  if (kind === 'search') {
    const [prior, current, receipts] = await Promise.all(['prior.csv', 'current.csv', 'windows.json'].map(name => fixture('gsc', name)))
    return analyzeEvidence({ kind, prior, current, receipts, by: 'country' }, target)
  }
  if (kind === 'citations') return analyzeEvidence({
    kind, ledger: await fixture('citations', 'repeats.csv'),
    cohorts: ['ExampleAI:GB:2026-12-01', 'ExampleAI:IE:2026-12-01'],
  }, target)
  throw new UserError('No offline sample for this evidence type.', 404)
}
