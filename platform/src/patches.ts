import { parse } from 'parse5'
import type { DefaultTreeAdapterTypes } from 'parse5'
import { canRepairNoindex, hasNoindex, singleText, sizedImage, viewportFlags } from './contracts.ts'
import type { Audit, PageObservation } from './contracts.ts'
import { escapeHtml } from './guidance.ts'

type Element = DefaultTreeAdapterTypes.Element
const fileLimit = 512 * 1024
const manifests = ['package.json', 'composer.json']
const locks = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'composer.lock']
const ignored = new Set(['node_modules', 'vendor', 'coverage', 'dist', 'build', 'target', 'out', 'cache', 'storage', 'uploads',
  'private', 'secrets', 'credentials', 'backups', 'logs', 'config'])
const sourceExtension = /\.(?:html?|jsx?|tsx?|vue|astro|svelte|php|twig)$/i
const literal = /\.html?$/i

function safePath(path: string) {
  return path.length <= 240 && path.split('/').every(p =>
    /^[a-z0-9_+-][a-z0-9_+.-]*$/i.test(p) && !p.endsWith('.') && !ignored.has(p.toLowerCase()) &&
    !/^(?:con|prn|aux|nul|com\d|lpt\d|wp-config|credentials|secrets?|env)(?:\.|$)/i.test(p))
}

export async function readSource(file: File) {
  if (file.size > fileLimit) throw new Error('Choose a UTF-8 source file no larger than 512 KiB.')
  const bytes = await file.arrayBuffer()
  const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  if (source.includes('\0')) throw new Error('Binary files cannot be reviewed.')
  return source
}

function projectSignals(name: string, text: string) {
  let manifest: unknown
  try { manifest = JSON.parse(text.replace(/^\uFEFF/, '')) }
  catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    throw new Error(`Invalid JSON in ${name}. Select a valid project manifest or individual source files.`)
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error(`Invalid ${name}.`)
  const deps = new Set<string>()
  const tasks = new Set<string>()
  for (const [key, values] of Object.entries(manifest)) {
    if (!values || typeof values !== 'object' || Array.isArray(values)) continue
    if (['dependencies', 'devDependencies', 'require', 'require-dev'].includes(key)) {
      for (const dep of Object.keys(values)) deps.add(dep)
    }
    if (key === 'scripts') {
      for (const task of ['test', 'build', 'lint', 'check', 'typecheck', 'test:e2e']) {
        if (Object.hasOwn(values, task)) tasks.add(`${name}: ${task}`)
      }
    }
  }
  const stack = ['next', 'nuxt', 'react', 'vue', '@sveltejs/kit', 'astro', 'vite', 'express', 'laravel/framework',
    'symfony/framework-bundle', 'wordpress/wordpress'].filter(key => deps.has(key))
  return { stack, tasks: [...tasks] }
}

export async function sourceProject(files: File[], signal?: AbortSignal) {
  if (!files.length || files.length > 10_000) throw new Error('Choose a sanitized folder or file selection with 1 to 10,000 entries.')
  const sources = new Map<string, File>()
  const signals: string[] = [], tasks: string[] = []
  for (const file of files) {
    const path = file.webkitRelativePath ? file.webkitRelativePath.split('/').slice(1).join('/') : file.name
    if (!safePath(path)) continue
    if (locks.includes(path)) signals.push(path)
    if (manifests.includes(path)) {
      const text = await readSource(file)
      signal?.throwIfAborted()
      const result = projectSignals(path, text)
      signals.push(path, ...result.stack)
      tasks.push(...result.tasks)
    } else if (sourceExtension.test(path) && file.size <= fileLimit && !/\.min\./i.test(path)) {
      if (sources.has(path)) throw new Error('Duplicate relative path. Select a single project folder.')
      sources.set(path, file)
    }
  }
  if (!sources.size || sources.size > 2_000) throw new Error('Select 1 to 2,000 supported source files without dependencies or build output.')
  return { sources, signals, tasks }
}

export function routeCandidates(url: string, paths: string[]) {
  const route = new URL(url).pathname.replace(/^\/|\/$/g, '').replace(/\.html?$/i, '')
  const match = route || 'index'
  return paths.filter(path => {
    const stem = path.replace(sourceExtension, '').replace(/\.blade$/, '')
      .replace(/^(?:src\/)?(?:pages|app|routes|public|resources\/views)\//, '')
      .replace(/(?:^|\/)(?:\+?page|index|home)$/, '') || 'index'
    return stem === match
  })
}

export function templateHints(source: string) {
  const checks = [
    ['Head and metadata', /<title\b|<head\b|generateMetadata|export const metadata|useSeoMeta|useHead\(|@section\(['"]title/i],
    ['Robots and canonicals', /\b(?:robots|canonical|noindex)\b/i],
    ['Images', /<(?:img|image|picture)\b/i],
    ['Forms and labels', /<(?:form|input|label|textarea|select)\b/i],
    ['Routing', /Route::|(?:app|router)\.(?:get|use)\(|redirect\(|<Route\b/],
    ['Structured data', /application\/ld\+json|schema\.org/i],
  ] as const
  const lines = source.split('\n')
  return checks.flatMap(([label, pattern]) => {
    const hits = lines.flatMap((line, i) => pattern.test(line) ? [i + 1] : [])
    return hits.length ? [`${label}: lines ${hits.slice(0, 6).join(', ')}${hits.length > 6 ? ` (${hits.length} lines total)` : ''}`] : []
  })
}

const fields = [
  ['title', 'Proposed title', 'Missing or empty page title'],
  ['duplicate-title', 'Proposed title', 'Other sampled pages with this title'],
  ['description', 'Proposed description', 'Missing or empty page description'],
  ['language', 'Document language (for example ro-RO)', 'Missing page language'],
  ['viewport', 'Device-width viewport', 'Missing mobile width setting'],
  ['zoom', 'Remove zoom restrictions', 'Restricted zoom'],
  ['html-wcag/h37', 'Image alternative text', 'Images without an alt attribute'],
  ['image-size', 'Intrinsic width x height', 'Images missing a valid width or height'],
  ['noindex', 'Allow indexing in the robots meta tag', 'Generic robots meta exclusions'],
] as const
type PatchCode = typeof fields[number][0]
export const patchFields = new Map<string, string>(fields.map(([code, label]) => [code, label]))

function elements(source: string) {
  let invalid = false
  const document = parse(source, { sourceCodeLocationInfo: true, onParseError: error => {
    if (error.code !== 'missing-doctype') invalid = true
  } })
  if (invalid) throw new Error('Resolve HTML parse errors before generating a patch.')
  const nodes: Element[] = []
  const pending = document.childNodes.slice().reverse()
  while (pending.length) {
    const node = pending.pop()!
    if (!('tagName' in node) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue
    nodes.push(node)
    for (let i = node.childNodes.length - 1; i >= 0; i--) pending.push(node.childNodes[i]!)
  }
  return nodes
}

const attr = (node: Element, name: string) => node.attrs.find(a => a.name === name)?.value
const normalize = (value: string) => value.replace(/\s+/g, ' ').trim()
const titleText = (node: Element) => normalize(node.childNodes.map(n => 'value' in n ? n.value : '').join(''))
const hasSize = (node: Element) => sizedImage(attr(node, 'width'), attr(node, 'height'))

function inspectCopy(nodes: Element[], audit: Audit, page: PageObservation) {
  const head = nodes.find(n => n.tagName === 'head')
  const root = nodes.find(n => n.tagName === 'html')
  const titles = nodes.filter(n => n.tagName === 'title')
  const meta = (name: string) => nodes.filter(n => n.tagName === 'meta' && attr(n, 'name')?.toLowerCase() === name)
  const descriptions = meta('description')
  const viewports = meta('viewport')
  const robots = meta('robots')
  const images = nodes.filter(n => n.tagName === 'img')
  const title = titles[0] ? titleText(titles[0]).slice(0, 240) : ''
  const description = descriptions[0] ? normalize(attr(descriptions[0], 'content') ?? '').slice(0, 500) : ''
  const viewport = viewports.filter(n => n.parentNode === head).map(n => attr(n, 'content') ?? '').join(',')
  const flags = viewportFlags(viewport)
  const counts = {
    title: Number(!singleText(titles.length, title) || titles[0]?.parentNode !== head),
    'duplicate-title': title ? audit.pages.filter(p => p !== page && p.html?.title === title).length : 0,
    description: Number(!singleText(descriptions.length, description)),
    language: Number(!root || !attr(root, 'lang')?.trim()),
    viewport: Number(!flags.deviceWidth),
    zoom: Number(flags.restrictsZoom),
    'html-wcag/h37': images.filter(n => attr(n, 'alt') === undefined).length,
    'image-size': images.filter(n => !hasSize(n)).length,
    noindex: robots.filter(n => hasNoindex(attr(n, 'content') ?? '')).length,
  } satisfies Record<PatchCode, number>
  return { head, root, titles, descriptions, viewports, images, robots, title, description, counts }
}

function needsManualAltReview(image: Element) {
  if (/^(none|presentation)$/i.test(attr(image, 'role')?.trim() ?? '')) return true
  for (let node: DefaultTreeAdapterTypes.ParentNode | null = image; node && 'tagName' in node; node = node.parentNode) {
    if (attr(node, 'hidden') !== undefined || attr(node, 'inert') !== undefined ||
        attr(node, 'aria-hidden')?.trim().toLowerCase() === 'true' ||
        /(?:^|;)\s*(display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(attr(node, 'style') ?? '')) return true
  }
  return false
}

function compareCopies(original: Record<PatchCode, number>, draft: Record<PatchCode, number>, code: string) {
  const rows = fields.map(([key, , label]) => ({
    code: key, label, before: original[key], after: draft[key],
  }))
  const target = rows.find(row => row.code === code)
  if (!target || !target.before) throw new Error('This issue was not found in the selected file. Check the file and revision.')
  if (target.after >= target.before || rows.some(row => row.after > row.before)) {
    throw new Error('The draft did not reduce the selected issue without introducing another. No patch produced.')
  }
  const result = code === 'noindex' ? 'Meta exclusion removed from the copy. Google indexing is not verified.' :
    code === 'html-wcag/h37' ? 'Image text added. Recheck accessibility separately.' :
    target.after ? 'One image updated. Other images still need dimensions.' : 'This issue no longer appears in the draft.'
  return { rows, target, result }
}

function attribute(source: string, node: Element, key: string, value: string) {
  const tag = node.sourceCodeLocation?.startTag
  if (!tag) throw new Error('An explicit start tag is required.')
  const existing = node.sourceCodeLocation?.attrs?.[key]
  const pair = `${key}="${escapeHtml(value)}"`
  if (existing) return source.slice(0, existing.startOffset) + pair + source.slice(existing.endOffset)
  const offset = tag.startOffset + node.tagName.length + 1
  return `${source.slice(0, offset)} ${pair}${source.slice(offset)}`
}

function diff(path: string, before: string, after: string) {
  const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? []
  const a = lines(before), b = lines(after)
  let first = 0
  while (first < a.length && a[first] === b[first]) first++
  let tail = 0
  while (first + tail < Math.min(a.length, b.length) && a[a.length - tail - 1] === b[b.length - tail - 1]) tail++
  const start = Math.max(0, first - 3), end = Math.max(0, tail - 3)
  const range = (rows: string[]) => `${start + 1},${rows.length - end - start}`
  const block = (prefix: string, rows: string[]) => rows.map(line =>
    prefix + line + (line.endsWith('\n') ? '' : '\n\\ No newline at end of file\n')).join('')
  const hunk = block(' ', a.slice(start, first)) + block('-', a.slice(first, a.length - tail)) +
    block('+', b.slice(first, b.length - tail)) + block(' ', b.slice(b.length - tail, b.length - end))
  if (hunk.length > 16_384) throw new Error('The patch context is too large. Review the original template manually.')
  return `--- a/${path}\n+++ b/${path}\n@@ -${range(a)} +${range(b)} @@\n${hunk}`
}

export function proposePatch(audit: Audit, page: PageObservation, path: string, original: string, code: string, input: string, image = 1) {
  if (!safePath(path) || !literal.test(path)) throw new Error('Patches require a safe project-relative static HTML path.')
  if (!page.html || !audit.pages.includes(page) || !page.findings.some(f => f.code === code) || !patchFields.has(code)) {
    throw new Error('Choose a supported finding on a sampled HTML page.')
  }
  const source = original.replace(/^\uFEFF/, '')
  if (source.length > fileLimit || /<\?|<%|\{\{|\{%|\$\{|<!--#|\x00|\r(?!\n)/.test(source)) {
    throw new Error('Use a small literal HTML document without dynamic template syntax.')
  }
  const value = input.trim()
  if (/[\x00-\x1f]/.test(input) || value.length > 500) throw new Error('Use one line of at most 500 characters.')
  const nodes = elements(source)
  const current = inspectCopy(nodes, audit, page)
  const { head, root, titles, descriptions, viewports, images } = current
  const end = head?.sourceCodeLocation?.endTag
  if (!head?.sourceCodeLocation?.startTag || !end) throw new Error('Use one explicit, closed document head.')
  if (titles.length > 1 || descriptions.length > 1) throw new Error('Resolve ambiguous duplicate tags in the original template first.')
  if (current.title !== page.html.title || current.description !== page.html.description) {
    throw new Error('Source metadata does not match the audited page. Verify the file and revision.')
  }
  const insert = (tag: string) => `${source.slice(0, end.startOffset)}${tag}${source.includes('\r\n') ? '\r\n' : '\n'}${source.slice(end.startOffset)}`
  let next: string, before: string, after: string
  let verify: (parsed: Element[]) => boolean
  if (code === 'title' || code === 'duplicate-title') {
    if (!value || value.length > 240 || audit.pages.some(p => p !== page && p.html?.title === normalize(value))) {
      throw new Error('Enter a unique, non-empty title up to 240 characters.')
    }
    const tag = titles[0]?.sourceCodeLocation
    if (titles[0] && (!tag?.startTag || !tag.endTag || titles[0].parentNode !== head)) throw new Error('A single closed head title is required.')
    before = page.html.title
    after = normalize(value)
    next = tag?.startTag && tag.endTag ? source.slice(0, tag.startTag.endOffset) + escapeHtml(after) + source.slice(tag.endTag.startOffset) :
      insert(`<title>${escapeHtml(after)}</title>`)
    verify = parsed => parsed.filter(n => n.tagName === 'title').length === 1 && parsed.some(n => n.tagName === 'title' && titleText(n) === after)
  } else if (code === 'description' || code === 'viewport' || code === 'zoom') {
    const key = code === 'description' ? 'description' : 'viewport'
    const matches = (node: Element) => node.tagName === 'meta' && attr(node, 'name')?.toLowerCase() === key
    const tags = key === 'description' ? descriptions : viewports
    if (tags.length > 1 || (tags[0] && tags[0].parentNode !== head)) throw new Error('Check duplicate or misplaced metadata manually.')
    before = tags[0] ? attr(tags[0], 'content') ?? '' : ''
    if (key === 'description') {
      if (!value) throw new Error('Enter a non-empty description.')
      after = normalize(value)
    } else {
      const flags = viewportFlags(before)
      if (code === 'viewport' ? flags.deviceWidth : !flags.restrictsZoom) throw new Error('The viewport finding was not reproduced in this file.')
      const parts = before.split(/[,;]/).map(s => s.trim()).filter(Boolean)
      if (parts.some(s => s.indexOf('=') !== s.lastIndexOf('='))) throw new Error('Review ambiguous viewport options manually.')
      after = code === 'zoom' ? parts.filter(s => !viewportFlags(s).restrictsZoom).join(', ') || 'width=device-width' :
        ['width=device-width', ...parts.filter(s => !/^width\s*=/i.test(s))].join(', ')
    }
    next = tags[0] ? attribute(source, tags[0], 'content', after) : insert(`<meta name="${key}" content="${escapeHtml(after)}">`)
    verify = parsed => parsed.filter(matches).length === 1 && parsed.some(n => matches(n) && attr(n, 'content') === after) &&
      (key === 'description' || (code === 'zoom' ? !viewportFlags(after).restrictsZoom : viewportFlags(after).deviceWidth))
  } else if (code === 'noindex') {
    if (value !== 'public') throw new Error('Confirm this public page should be indexed and the exclusion is accidental.')
    if (!canRepairNoindex(page)) throw new Error('Check the header, canonical and robots directives in a fresh audit. No safe meta-only repair.')
    const tag = current.robots[0]
    const content = tag?.sourceCodeLocation?.attrs?.content
    const directives = nodes.filter(n => n.tagName === 'meta' && /^(robots$|googlebot)/i.test(attr(n, 'name')?.trim() ?? ''))
    const canonicals = nodes.filter(n => n.tagName === 'link' && attr(n, 'rel')?.toLowerCase().split(/\s+/).includes('canonical'))
    const canonical = canonicals[0]
    const href = canonical && attr(canonical, 'href')?.trim()
    if (!tag || !content || tag.parentNode !== head || directives.length !== 1 || attr(tag, 'content') !== page.html.noindexMeta ||
        canonicals.length !== 1 || canonical?.parentNode !== head || !href || URL.parse(href, page.url)?.href !== page.url ||
        nodes.some(n => n.tagName === 'base')) {
      throw new Error('Match the exact audited robots tag and a single self-canonical. Review conflicting or ambiguous declarations manually.')
    }
    before = attr(tag, 'content')!
    after = before.replace(/noindex/i, 'index')
    const rawContent = source.slice(content.startOffset, content.endOffset)
    if (!/noindex/i.test(rawContent)) throw new Error('Review encoded robots directives manually. No literal noindex token found.')
    next = source.slice(0, content.startOffset) + rawContent.replace(/noindex/i, 'index') + source.slice(content.endOffset)
    verify = parsed => parsed.some(n => n.tagName === 'meta' && attr(n, 'name')?.toLowerCase() === 'robots' && attr(n, 'content') === after)
  } else if (code === 'language') {
    if (!root || attr(root, 'lang')?.trim() || !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(value)) {
      throw new Error('Confirm a missing language and enter a simple language tag such as ro-RO.')
    }
    before = ''
    after = value
    next = attribute(source, root, 'lang', value)
    verify = parsed => parsed.some(n => n.tagName === 'html' && attr(n, 'lang') === value)
  } else {
    const target = images[image - 1]
    if (images.length !== page.html.images || !target) throw new Error('Review the image order and count against the source.')
    if (code === 'html-wcag/h37') {
      if (!page.html.accessibilityChecked || current.counts[code] !== page.html.missingAlt) {
        throw new Error('Image evidence is incomplete or differs from this file. Verify the image order and revision.')
      }
      if (needsManualAltReview(target)) throw new Error('Review hidden or decorative images manually. Choose a visible image that conveys information.')
      if (attr(target, 'alt') !== undefined || !value) throw new Error('Choose an image missing alt and describe its purpose. Review decorative images manually.')
      before = ''
      after = value
      next = attribute(source, target, 'alt', value)
      verify = parsed => parsed.filter(n => n.tagName === 'img').some((n, i) => i === image - 1 && attr(n, 'alt') === value)
    } else {
      const size = /^([1-9]\d{0,4})\s*x\s*([1-9]\d{0,4})$/i.exec(value)
      if (current.counts['image-size'] !== page.html.signals?.unsizedImages) {
        throw new Error('The number of images missing dimensions differs from the audit. Check the file and revision.')
      }
      if (!size || hasSize(target)) {
        throw new Error('Choose an unsized image and enter its actual dimensions, for example 800 x 450.')
      }
      before = `${attr(target, 'width') ?? '?'} x ${attr(target, 'height') ?? '?'}`
      after = `${size[1]} x ${size[2]}`
      const width = attribute(source, target, 'width', size[1]!)
      next = attribute(width, elements(width).filter(n => n.tagName === 'img')[image - 1]!, 'height', size[2]!)
      verify = parsed => parsed.filter(n => n.tagName === 'img').some((n, i) => i === image - 1 &&
        attr(n, 'width') === size[1] && attr(n, 'height') === size[2])
    }
  }
  if (next === source || before === after) throw new Error('The draft does not change this value.')
  const parsed = elements(next)
  if (!verify(parsed) || nodes.filter(n => n.tagName !== 'title' && n.tagName !== 'meta').map(n => n.tagName).join() !==
      parsed.filter(n => n.tagName !== 'title' && n.tagName !== 'meta').map(n => n.tagName).join()) {
    throw new Error('The proposed HTML did not pass the isolated change check. No patch produced.')
  }
  const check = compareCopies(current.counts, inspectCopy(parsed, audit, page).counts, code)
  if (original !== source) next = '\uFEFF' + next
  return { before, after, next, check, patch: diff(path, original, next), rollback: diff(path, next, original) }
}
