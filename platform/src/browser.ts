import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { load } from 'cheerio'
import type { HTTPRequest, Page } from 'puppeteer-core'
import { z } from 'zod'
import { assetLimit } from './contracts.ts'
import type { BrowserCheck, Layout, PageObservation } from './contracts.ts'
import { messageOf, UserError } from './errors.ts'
import { inspectHtml, reference } from './page.ts'
import { readLab } from './performance.ts'
import type { ResponseData, Transport } from './transport.ts'

const assetTypes = {
  script: { selector: 'script[src]', path: /\.[cm]?js$/i, mime: /^(text|application)\/(javascript|ecmascript|x-javascript)$/ },
  stylesheet: { selector: 'link[rel~="stylesheet"][href]', path: /\.css$/i, mime: /^text\/css$/ },
  image: { selector: 'img[src]', path: /\.(avif|gif|jpe?g|png|webp)$/i, mime: /^image\/(avif|gif|jpeg|png|webp)$/ },
}
type Asset = { type: string; contentType: string; body: Buffer }

async function captureAssets(url: URL, body: string, read: Transport, allowed: (url: string) => boolean) {
  const $ = load(body)
  const href = $('base[href]').first().attr('href')
  const base = href ? reference(href, url.href) : url
  const assets = new Map<string, Asset>()
  const requested = new Set<string>()
  const declared = new Set<string>()
  let bytes = 0
  for (const [type, rule] of Object.entries(assetTypes)) {
    for (const element of $(rule.selector).toArray()) {
      const src = $(element).attr(type === 'stylesheet' ? 'href' : 'src')
      if (!src || (type === 'image' && /^data:/i.test(src))) continue
      const asset = base && reference(src, base.href)
      declared.add(asset?.href ?? src)
      if (!asset || asset.origin !== url.origin || asset.href === url.href || !rule.path.test(asset.pathname) ||
          requested.has(asset.href) || !allowed(asset.href) || requested.size >= assetLimit || bytes >= 8 * 1024 * 1024) continue
      requested.add(asset.href)
      const response = await read(asset)
      if (response.status === 429 || response.status >= 500) {
        throw new UserError(`Asset returned HTTP ${response.status}. Browser collection stopped.`)
      }
      const data = response.bytes ?? Buffer.from(response.body)
      bytes += data.length
      const contentType = response.headers['content-type']?.split(';')[0]?.trim().toLowerCase()
      if (bytes > 8 * 1024 * 1024 || response.status !== 200 || !contentType || !rule.mime.test(contentType)) continue
      assets.set(asset.href, { type, contentType, body: data })
    }
  }
  return { assets, omitted: declared.size - assets.size }
}

function chromeOptions() {
  if (process.env.SITEFOLD_BROWSER !== 'msedge') return { channel: 'chrome' as const }
  const executablePath = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .flatMap(dir => dir ? [join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe')] : []).find(path => existsSync(path))
  if (!executablePath) throw new UserError('Edge not found. Install Edge or choose Chrome for the browser check.')
  return { executablePath }
}

const policy = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; font-src data:; base-uri 'self'; form-action 'none'; worker-src 'none'; sandbox allow-same-origin allow-scripts"

const pixels = z.int().nonnegative().max(100_000_000)
const geometry = z.strictObject({
  layoutWidth: pixels, overflow: pixels, targets: pixels, smallTargets: pixels, textBlocks: pixels, smallText: pixels,
  truncated: z.boolean(), regions: z.array(z.strictObject({
    kind: z.enum(['heading', 'action', 'image', 'text']), x: pixels, y: pixels, width: pixels, height: pixels,
  })).max(80),
})

async function measureLayouts(page: Page) {
  const client = await page.createCDPSession()
  const layouts: Layout[] = []
  for (const [width, height] of [[320, 720], [390, 844], [1280, 800]] as const) {
    await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 })
    const data = await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const root = document.documentElement
      const targetsSelector = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])'
      const nodes = document.querySelectorAll(`${targetsSelector},img,h1,h2,h3,p`)
      let targets = 0, smallTargets = 0, smallText = 0, textBlocks = 0
      const regions = []
      for (let i = 0; i < Math.min(2500, nodes.length); i++) {
        const node = nodes[i]!
        const rect = node.getBoundingClientRect()
        if (!rect.width || !rect.height || !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) continue
        const kind = node.matches(targetsSelector) ? 'action' : node.matches('img') ? 'image' : node.matches('p') ? 'text' : 'heading'
        if (kind === 'action') {
          targets++
          if (rect.width < 24 || rect.height < 24) smallTargets++
        } else if (kind === 'text') {
          textBlocks++
          if (parseFloat(getComputedStyle(node).fontSize) < 14) smallText++
        }
        if (regions.length < 80 && rect.bottom > 0 && rect.right > 0 && rect.left < innerWidth && rect.top < innerHeight) {
          const x = Math.max(0, Math.round(rect.left)), y = Math.max(0, Math.round(rect.top))
          regions.push({ kind, x, y, width: Math.max(0, Math.round(rect.right) - x), height: Math.max(0, Math.round(rect.bottom) - y) })
        }
      }
      return { layoutWidth: root.clientWidth, overflow: Math.max(0, root.scrollWidth - root.clientWidth),
        targets, smallTargets, smallText, textBlocks, regions, truncated: nodes.length > 2500 }
    })
    layouts.push({ width, height, ...geometry.parse(data) })
  }
  return layouts
}

export async function checkBrowser(source: PageObservation, response: ResponseData, read: Transport,
  allowed: (url: string) => boolean, notes: string[]): Promise<BrowserCheck> {
  const { assets, omitted } = await captureAssets(new URL(source.url), response.body, read, allowed)
  const [{ default: puppeteer }, { default: lighthouse }] = await Promise.all([import('puppeteer-core'), import('lighthouse')])
  const browser = await puppeteer.launch({
    ...chromeOptions(), headless: true, pipe: true, downloadBehavior: { policy: 'deny' },
    timeout: 15_000, protocolTimeout: 20_000, signal: AbortSignal.timeout(45_000),
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP,
      TMP: process.env.TMP, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE },
    args: ['--host-resolver-rules=MAP * ~NOTFOUND', '--proxy-server=http://no-egress.invalid:9',
      '--proxy-bypass-list=<-loopback>', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
  })
  try {
    const page = await browser.newPage()
    await page.setBypassServiceWorker(true)
    await page.setOfflineMode(true)
    await page.setRequestInterception(true)
    let documentServed = false
    let blocked = 0
    let scriptErrors = 0
    let interceptionFailed = false
    page.on('pageerror', () => { scriptErrors++ })
    // Only embedded data may resolve in Chromium. Never continue a network request.
    async function respond(request: HTTPRequest) {
      const type = request.resourceType()
      if ((type === 'image' || type === 'font') && request.url().startsWith('data:')) return request.continue()
      const asset = assets.get(request.url())
      if (!documentServed && request.method() === 'GET' && type === 'document' &&
          request.frame() === page.mainFrame() && request.url() === source.url) {
        documentServed = true
        const original = response.headers['content-security-policy']
        return request.respond({
          contentType: 'text/html; charset=utf-8', body: response.body,
          headers: { 'content-security-policy': original ? `${policy}, ${original}` : policy },
        })
      }
      if (asset && request.method() === 'GET' && asset.type === type) {
        return request.respond({ contentType: asset.contentType, body: asset.body })
      }
      if (type !== 'other') blocked++
      return request.abort('blockedbyclient')
    }
    page.on('request', request => respond(request).catch(() => { interceptionFailed = true }))
    const result = await lighthouse(source.url, {
      onlyCategories: ['performance', 'accessibility'], logLevel: 'silent',
      disableStorageReset: true, maxWaitForLoad: 15_000,
    }, undefined, page)
    const body = await page.content()
    if (!documentServed || interceptionFailed || page.url() !== source.url || Buffer.byteLength(body) > 2 * 1024 * 1024) {
      throw new UserError('Incomplete browser replay: navigation changed, resource failure or DOM over 2 MiB.')
    }
    const rendered: PageObservation = { ...source, html: null, canonical: null, findings: [] }
    await inspectHtml(rendered, { ...response, body }, notes)
    if (!rendered.html) throw new UserError('Rendered HTML was unavailable.')
    let layouts: Layout[] = []
    try {
      layouts = await measureLayouts(page)
    } catch (error) {
      notes.push(messageOf(error, 'Responsive layout measurement was unavailable in this replay.'))
    }
    if (interceptionFailed || page.url() !== source.url) throw new UserError('The replay changed during layout measurement.')
    if (omitted || blocked || scriptErrors) {
      notes.push(`Partial browser replay: ${omitted} declared assets omitted, ${blocked} requests blocked and ${scriptErrors} script errors.`)
    }
    let lab = null
    try {
      lab = readLab(result?.lhr, source.url)
    } catch (error) {
      notes.push(messageOf(error, 'Lighthouse did not complete on the captured page.'))
    }
    return {
      html: rendered.html, canonical: rendered.canonical, noindex: rendered.noindex,
      findings: rendered.findings, lab, assets: assets.size, omitted, blocked, scriptErrors, layouts,
    }
  } finally {
    await browser.close()
  }
}
