import { load } from 'cheerio'
import type { CheerioAPI } from 'cheerio'
import { HtmlValidate } from 'html-validate'
import { hasNoindex, shareFields, simpleNoindex, singleText, sizedImage, viewportFlags } from './contracts.ts'
import type { Finding, PageObservation } from './contracts.ts'
import type { ResponseData } from './transport.ts'
import { messageOf } from './errors.ts'

const accessible = new HtmlValidate({ rules: {
  'wcag/h37': 'error', 'wcag/h30': 'error', 'input-missing-label': 'error',
  'hidden-focusable': 'error', 'empty-heading': 'error', 'text-content': 'error',
} })
const accessActions = new Map([
  ['wcag/h37', ['Image missing alternative text', 'Describe the image purpose. Use alt="" only for decorative images.']],
  ['wcag/h30', ['Link has no accessible text', 'Give the link descriptive text that explains its destination.']],
  ['input-missing-label', ['Form field missing a label', 'Connect a visible label to the field using for and id.']],
  ['hidden-focusable', ['Hidden element accepts focus', 'Make keyboard focus and accessibility tree visibility consistent.']],
  ['empty-heading', ['Empty heading', 'Add meaningful heading text or remove the empty element.']],
  ['text-content', ['Element lacks required text', 'Add descriptive text or an accessible name to the affected element.']],
])

export function add(page: PageObservation, category: Finding['category'], severity: Finding['severity'],
  code: string, title: string, evidence: string, fix: string, verify: string) {
  page.findings.push({ category, severity, code, title, evidence, fix, verify })
}

export function reference(value: string | undefined, base: string) {
  if (!value?.trim() || /[\x00-\x1f\\]/.test(value)) return null
  const url = URL.parse(value, base)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.href.includes('?') || url.href.length > 2048) return null
  url.hash = ''
  return url
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const requiredText = new Map([
  ['Article', 'headline'], ['NewsArticle', 'headline'], ['BlogPosting', 'headline'],
  ['Product', 'name'], ['Organization', 'name'], ['LocalBusiness', 'name'], ['WebSite', 'name'],
])

function inspectSchema(blocks: string[], page: PageObservation) {
  const issues = new Set<string>()
  const types = new Set<string>()
  let unsupported = 0
  let products = 0, withOffers = 0
  function node(value: unknown, inherited: unknown, prefix: string) {
    if (!isObject(value)) {
      issues.add(`${prefix}: expected an object`)
      return
    }
    const context = value['@context'] ?? inherited
    if (!/^https?:\/\/schema\.org\/?$/.test(typeof context === 'string' ? context : '')) {
      issues.add(`${prefix}: missing or unsupported schema.org context`)
    }
    const raw = value['@type']
    const list = Array.isArray(raw) ? raw : [raw]
    if (!list.length || list.some(t => typeof t !== 'string' || !/^[A-Za-z][\w-]{0,63}$/.test(t))) {
      issues.add(`${prefix}: missing or unsupported @type`)
      return
    }
    if (list.includes('Product')) {
      products++
      const offers = Array.isArray(value.offers) ? value.offers : [value.offers]
      if (offers.some(offer => isObject(offer) && Object.keys(offer).length > 0)) withOffers++
    }
    for (const type of list) {
      types.add(type)
      const field = requiredText.get(type)
      if (field) {
        const text = value[field]
        if (typeof text !== 'string' || !text.trim()) issues.add(`${prefix}: ${type} needs ${field} in this profile`)
      } else if (type === 'BreadcrumbList') {
        const entries = value.itemListElement
        if (!Array.isArray(entries) || entries.length < 2 || entries.some((item, i) =>
          !isObject(item) || item.position !== i + 1 || !item.name)) {
          issues.add(`${prefix}: check breadcrumb names and consecutive positions`)
        }
      } else unsupported++
    }
  }
  blocks.forEach((text, i) => {
    const prefix = `Block ${i + 1}`
    let root: unknown
    try {
      root = JSON.parse(text)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      issues.add(`${prefix}: invalid JSON`)
      return
    }
    const items = Array.isArray(root) ? root : [root]
    if (!items.length) issues.add(`${prefix}: empty array`)
    for (const item of items) {
      if (isObject(item) && '@graph' in item) {
        const graph = item['@graph']
        if (!Array.isArray(graph) || !graph.length) issues.add(`${prefix}: expected a non-empty @graph array`)
        else for (const entry of graph) node(entry, item['@context'], prefix)
      } else node(item, undefined, prefix)
    }
  })
  if (issues.size) add(page, 'Structured data', 'Medium', 'json-ld', 'Check JSON-LD markup',
    [...issues].slice(0, 4).join('; '), 'Repair syntax and check the indicated properties against visible page content.',
    'Rerun the source check and verify the applicable type in a schema validator.')
  if (unsupported) add(page, 'Structured data', 'Review', 'schema-profile', 'Schema type needs manual review',
    `${unsupported} type declarations outside the local property profiles.`,
    'Review the applicable schema.org properties. Only syntax, context and type were checked.',
    'Validate the declared types and compare the data with the page.')
  const article = ['Article', 'NewsArticle', 'BlogPosting'].some(type => types.has(type))
  return { schemas: [...types].slice(0, 32), products, withOffers, article }
}

async function inspectAccessibility(body: string, page: PageObservation) {
  const report = await accessible.validateString(body)
  const lines = new Map<string, number[]>()
  for (const result of report.results) {
    for (const message of result.messages) {
      const group = lines.get(message.ruleId) ?? []
      group.push(message.line)
      lines.set(message.ruleId, group)
    }
  }
  let checked = true
  for (const [rule, rows] of lines) {
    const action = accessActions.get(rule)
    if (!action) checked = false
    add(page, 'Accessibility', action ? 'Medium' : 'Review', `html-${rule}`,
      action?.[0] ?? 'Source check incomplete',
      `html-validate: ${rule}, ${rows.length} occurrence(s), source lines ${rows.slice(0, 4).join(', ')}.`,
      action?.[1] ?? 'Check the source markup around these lines and correct parsing errors.',
      'Rerun the source audit, then verify the accessible name and focus order in a browser.')
  }
  return checked
}

const clean = (text: string) => text.replace(/\s+/g, ' ').trim()
const has = (value: string | undefined, token: string) => value?.toLowerCase().split(/[\s,]+/).includes(token)

function generalRobotsHeader(header: string) {
  let applies = true
  return header.split(',').filter(part => {
    const name = /^\s*([\w-]+)\s*:/.exec(part)?.[1]?.toLowerCase()
    if (name && !['max-snippet', 'max-image-preview', 'max-video-preview', 'unavailable_after'].includes(name)) {
      applies = false
    }
    return applies
  }).join(',')
}

function inspectExperience($: CheerioAPI, page: PageObservation) {
  const viewport = $('head meta[name="viewport" i]').toArray().map(el => $(el).attr('content') ?? '').join(',')
  const { deviceWidth, restrictsZoom } = viewportFlags(viewport)
  if (!deviceWidth) add(page, 'Experience', 'Medium', 'viewport', 'Review the mobile viewport',
    'No width=device-width declaration found in the head.',
    'Check responsive styles and use a single device-width viewport if appropriate.',
    'Test at 320 and 390 CSS pixels. Check reading order, text size and horizontal scrolling.')
  if (restrictsZoom) add(page, 'Accessibility', 'Medium', 'zoom', 'Allow visitors to zoom',
    'The viewport specifies user-scalable=no or 0, or maximum-scale below 2.',
    'Remove zoom limits and keep the layout usable when enlarged.',
    'Check pinch zoom on a phone and reflow at 200% in a browser.')
  const unsizedImages = $('img').toArray().filter(el => !sizedImage($(el).attr('width'), $(el).attr('height'))).length
  const blockingScripts = $('head script[src]:not([defer],[async],[nomodule])').toArray().filter(el => {
    const type = $(el).attr('type')?.trim().toLowerCase()
    return !!$(el).attr('src')?.trim() && (!type || /^(text|application)\/(java|ecma)script$/.test(type))
  }).length
  if (unsizedImages) add(page, 'Performance', 'Review', 'image-size', 'Check space reserved for images',
    `Images without a positive width and height pair: ${unsizedImages}. CSS may already reserve space.`,
    'Use intrinsic image dimensions or a matching CSS aspect ratio. Keep images responsive.',
    'Inspect layout during image loading on different widths. This source check does not measure CLS.')
  if (blockingScripts) add(page, 'Performance', 'Review', 'sync-script', 'Review synchronous head scripts',
    `${blockingScripts} external classic head scripts without async or defer.`,
    'Trace dependencies first. Defer only non-critical scripts that can run after parsing, in dependency order.',
    'Compare a matched trace and check first render, navigation, consent and form behavior.')
  const sharing = shareFields.filter(key => $(`head meta[property="og:${key}" i]`).toArray()
    .some(el => $(el).attr('content')?.trim()))
  if (sharing.length && sharing.length < shareFields.length) add(page, 'Experience', 'Review', 'share-tags',
    'Complete the social sharing preview', `Missing non-empty Open Graph fields: ${shareFields.filter(k => !sharing.includes(k)).join(', ')}.`,
    'If this is a public shareable page, set an accurate title, type, preferred URL and licensed image.',
    'Review the head for one consistent set of tags and verify that the chosen image is public.')
  const forms = $('form')
  const contactForms = forms.has('input[type="email" i]:not([disabled]), input[type="tel" i]:not([disabled]), textarea:not([disabled])').length
  return { deviceWidth, restrictsZoom, unsizedImages, blockingScripts, sharing, forms: forms.length, contactForms }
}

function inspectContent($: CheerioAPI) {
  const paragraphs = $('body p').filter((_, el) => !$(el).closest('nav,header,footer,form,[hidden],[aria-hidden="true"]').length)
  let words = 0, actions = 0, genericLinks = 0
  paragraphs.each((_, el) => {
    words += $(el).text().match(/[\p{L}\p{N}]+/gu)?.length ?? 0
  })
  $('a[href],button,input[type="submit" i]').each((_, el) => {
    const item = $(el)
    if (item.is('[disabled]') || item.closest('[hidden],[aria-hidden="true"]').length) return
    const label = clean(item.attr('aria-label') || item.text() || item.attr('value') || '')
      .toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    if (el.name === 'a' && /^(click here|more|read more|learn more|details|aici|detalii|mai mult|citeste mai mult)$/.test(label)) genericLinks++
    if (/^(tel|mailto):/i.test(item.attr('href') ?? '') ||
        /\b(quote|book|contact|call|request|buy|order|checkout|subscribe|oferta|contacteaza|rezerva|suna|comanda|cumpara|solicita)\b/.test(label)) actions++
  })
  let fields = 0, required = 0, largestForm = 0, formsWithoutSubmit = 0
  $('form').each((_, el) => {
    const form = $(el)
    const inputs = form.find('input,textarea,select').not('[disabled],[hidden],[type="hidden" i],[type="submit" i],[type="reset" i],[type="button" i],[type="image" i]')
    fields += inputs.length
    required += inputs.filter('[required]').length
    largestForm = Math.max(largestForm, inputs.length)
    if (inputs.length && !form.find('button:not([type]),button[type="submit" i],input[type="submit" i],input[type="image" i]').not('[disabled]').length) {
      formsWithoutSubmit++
    }
  })
  return { paragraphs: paragraphs.length, words, actions, genericLinks, fields, required, largestForm, formsWithoutSubmit }
}

export async function inspectHtml(page: PageObservation, response: ResponseData, notes: string[]) {
  const { body, headers } = response
  const $ = load(body)
  const here = new URL(page.url)
  const baseHref = $('base[href]').first().attr('href')
  const base = baseHref ? reference(baseHref, page.url)?.href : page.url
  if (!base) notes.push(`A base URL was outside the supported format on ${here.pathname}. Links were not followed.`)
  const rels = $('head link[rel]').toArray().filter(el => has($(el).attr('rel'), 'canonical')).map(el => $(el).attr('href'))
  for (const m of String(headers.link ?? '').matchAll(/<([^>]+)>\s*;[^<,]*?\brel\s*=\s*"?canonical\b/gi)) rels.push(m[1])
  if (rels.length === 1 && base) page.canonical = reference(rels[0], base)?.href ?? null
  if (!page.canonical) add(page, 'Technical SEO', 'Review', 'canonical-missing', 'Check the canonical URL',
    `${rels.length} declarations, no single usable destination. Query URLs are omitted.`,
    'Confirm the preferred page before declaring one unambiguous canonical URL.',
    'Check the HTTP Link header and the document head on the next run.')
  else if (page.canonical !== page.url) add(page, 'Technical SEO', 'Review', 'canonical-other', 'Canonical points elsewhere',
    page.canonical, 'Verify the target is the intended equivalent page. Check it against the owner map.',
    'Confirm the target returns usable content and agrees with the approved destination.')

  const header = generalRobotsHeader(String(headers['x-robots-tag'] ?? ''))
  const meta: string[] = []
  const descriptions: string[] = []
  $('meta[name]').each((_, el) => {
    const name = $(el).attr('name')?.toLowerCase()
    const content = $(el).attr('content') ?? ''
    if (name === 'robots') meta.push(content)
    if (name === 'description') descriptions.push(clean(content))
  })
  const headerBlock = hasNoindex(header), metaBlock = meta.some(hasNoindex)
  page.noindex = headerBlock || metaBlock ? 'yes' : 'no'
  if (page.noindex === 'yes') {
    page.noindexSource = headerBlock ? metaBlock ? 'both' : 'header' : 'meta'
    const location = headerBlock ? metaBlock ? 'generic robots meta and X-Robots-Tag' : 'X-Robots-Tag' : 'generic robots meta'
    add(page, 'Technical SEO', 'Review', 'noindex', 'Noindex directive detected',
      `Found noindex or none in ${location}.`,
      'Confirm the intended state. Preserve deliberate exclusions and align the sitemap.',
      'Recheck source, response headers and rendered directives. Use dated inspection evidence for indexing status.')
  } else delete page.noindexSource
  const noindexMeta = meta.length === 1 && simpleNoindex(meta[0]!) && headers['x-robots-tag'] === undefined &&
    !headers.link && !$('base[href],meta[name^="googlebot" i]').length && $('head > meta[name="robots" i]').length === 1
    ? meta[0] : undefined

  const titles = $('head title')
  const title = clean(titles.first().text())
  const description = descriptions[0] ?? ''
  const h1 = $('h1').toArray().map(el => clean($(el).text()).slice(0, 180))
  const headings = $('h1,h2,h3,h4,h5,h6').toArray().map(el => Number(el.name[1]))
  if (!singleText(titles.length, title)) add(page, 'On-page SEO', 'High', 'title', 'Provide one descriptive page title',
    `${titles.length} title elements; first title ${title ? 'present' : 'empty or missing'}.`,
    'Write one unique, descriptive title in the document head.', 'Check the next source response contains one non-empty title.')
  if (!singleText(descriptions.length, description)) add(page, 'On-page SEO', 'Medium', 'description', 'Review the meta description',
    `${descriptions.length} description tags; first description ${description ? 'present' : 'empty or missing'}.`,
    'Summarize this page accurately in one description tag.', 'Recheck the source head for one useful description.')
  if (h1.length !== 1 || !h1[0]) add(page, 'On-page SEO', 'Review', 'h1', 'Review the main heading',
    `${h1.length} H1 elements; ${h1.filter(Boolean).length} with text.`,
    'Make the page topic clear using a descriptive main heading.', 'Read the heading outline in document order.')
  if (headings.some((level, i) => level > (headings[i - 1] ?? 0) + 1)) add(page, 'On-page SEO', 'Medium',
    'heading-skip', 'Heading levels skip a step', headings.slice(0, 12).map(n => `H${n}`).join(' > '),
    'Nest headings by section depth, not by visual size.', 'Check the heading outline for skipped levels.')
  if (!$('html').attr('lang')?.trim()) add(page, 'Accessibility', 'Medium', 'language', 'Document language is missing',
    'No language on the HTML element.', 'Specify the actual page language in the lang attribute.',
    'Verify language and pronunciation in a screen reader.')

  let internal = 0, external = 0, callLinks = 0, mailLinks = 0
  const links = new Set<string>()
  const follow = ![header, ...meta].some(d => has(d, 'nofollow') || has(d, 'none'))
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href')?.trim() ?? ''
    if (/^tel:[^?#]*\d/i.test(href)) callLinks++
    if (/^mailto:[^?#\s]+@[^?#\s]+/i.test(href)) mailLinks++
    const url = base && reference(href, base)
    if (!url) return
    if (url.origin !== here.origin) { external++; return }
    internal++
    if (follow && url.href !== page.url && !has($(el).attr('rel'), 'nofollow') &&
        !$(el).is('[download]') && !/\.(?:zip|pdf|jpe?g|gif|svg|png|webp|mp[34])$/i.test(url.pathname)) links.add(url.href)
  })
  const blocks = $('script').toArray().filter(el => $(el).attr('type')?.toLowerCase() === 'application/ld+json')
    .map(el => $(el).text())
  const { schemas, products, withOffers, article: declaredArticle } = inspectSchema(blocks, page)
  const article = declaredArticle || $('article').length > 0
  if (article && base && follow && !links.size) add(page, 'Experience', 'Review', 'article-links',
    'Check the next step for readers', 'Article markup but no eligible onward link to another page on this origin.',
    'If there is a relevant next resource, link it in context using descriptive text. Do not add unrelated links.',
    'Follow the link with the keyboard and confirm the intended destination, not just a link count.')
  const signals = { ...inspectExperience($, page), callLinks, mailLinks, products, withOffers, article, onwardLinks: links.size }
  let accessibilityChecked = false
  try {
    accessibilityChecked = await inspectAccessibility(body, page)
  } catch (error) {
    notes.push(messageOf(error, `Accessibility checks could not run on ${here.pathname}.`))
  }
  page.html = {
    title: title.slice(0, 240), description: description.slice(0, 500), h1: h1.slice(0, 8), headings: headings.slice(0, 64),
    ...(noindexMeta && { noindexMeta }),
    images: $('img').length, missingAlt: $('img:not([alt])').length, internal, external,
    schemas, blocks: blocks.length, accessibilityChecked, signals, content: inspectContent($),
  }
  return links
}
