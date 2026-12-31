import { SaxesParser } from 'saxes'
import { sitemapLimit } from './contracts.ts'
import { CrawlInterrupted } from './crawl.ts'
import { messageOf, UserError } from './errors.ts'
import { reference } from './page.ts'
import type { Transport } from './transport.ts'

const maxLocations = 5_000

function parseMap(xml: string, origin: string) {
  const urls = new Set<string>()
  const parser = new SaxesParser({ xmlns: true })
  const path: string[] = []
  let index = false
  let truncated = false
  let skipped = false
  let value = ''
  parser.on('doctype', () => { throw new UserError('Sitemap DTDs are not supported.') })
  parser.on('opentag', tag => {
    path.push(tag.local)
    if (path.length === 1) {
      index = tag.local === 'sitemapindex'
      if (!index && tag.local !== 'urlset') throw new UserError('Expected a sitemap URL set or index.')
    }
    if (path.length > 32) throw new UserError('Sitemap nesting limit reached.')
    value = ''
  })
  parser.on('text', text => { value += text })
  parser.on('cdata', text => { value += text })
  parser.on('closetag', () => {
    if (path.length === 3 && path[1] === (index ? 'sitemap' : 'url') && path[2] === 'loc') {
      const absolute = URL.parse(value.trim())
      const url = absolute && reference(absolute.href, origin)
      if (url?.origin === origin) {
        if (urls.size < maxLocations) urls.add(url.href)
        else truncated = true
      } else if (index) skipped = true
    }
    path.pop()
  })
  parser.write(xml).close()
  if (!urls.size) throw new UserError('Sitemap had no eligible same-origin URLs.')
  return { index, urls, truncated, skipped }
}

export async function readSitemaps(root: URL, declared: string[], allowed: (url: string) => boolean,
  read: Transport, expand: boolean) {
  const budget = expand ? sitemapLimit : 1
  const files = new Map<string, boolean>()
  const locations = new Set<string>()
  const gaps = new Set<string>()
  function queue(url: URL, child: boolean) {
    if (url.origin !== root.origin || files.has(url.href)) return
    if (!allowed(url.href)) gaps.add('robots restriction')
    else if (files.size >= budget) gaps.add('file limit')
    else files.set(url.href, child)
  }
  for (const address of declared.length ? declared : ['/sitemap.xml']) {
    const map = reference(address, root.href)
    if (map?.origin === root.origin) queue(map, false)
    else gaps.add('unsupported sitemap address')
  }
  if (!files.size) gaps.add('no permitted same-origin sitemap')
  let loaded = 0
  // Map iteration includes newly queued direct children but never grandchildren.
  for (const [href, child] of files) {
    const url = new URL(href)
    let response
    try {
      response = await read(url)
    } catch (error) {
      if (error instanceof CrawlInterrupted) throw error
      gaps.add(messageOf(error, 'Sitemap could not be read.'))
      break
    }
    if (response.status === 429 || response.status >= 500) {
      throw new UserError(`Sitemap returned HTTP ${response.status}. Collection stopped before requesting any pages.`)
    }
    if (response.status !== 200) {
      gaps.add(`HTTP ${response.status}`)
      continue
    }
    try {
      const map = parseMap(response.body, root.origin)
      loaded++
      if (map.truncated) gaps.add('location limit')
      if (map.skipped) gaps.add('unsupported child address')
      if (map.index) {
        if (!expand || child) gaps.add('unexpanded index')
        else for (const item of map.urls) queue(new URL(item), true)
      } else {
        for (const item of map.urls) {
          if (locations.size >= maxLocations) { gaps.add('location limit'); break }
          locations.add(item)
        }
      }
    } catch (error) {
      gaps.add(messageOf(error, 'Sitemap XML could not be parsed.'))
    }
  }
  const summary = `${locations.size} eligible URLs from ${loaded} sitemap file(s)`
  return {
    locations, complete: !gaps.size,
    summary: gaps.size ? `${summary}; other membership unknown (${[...gaps].join(', ')})` : summary,
  }
}
