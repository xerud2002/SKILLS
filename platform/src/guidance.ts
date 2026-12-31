import type { Audit, Finding } from './contracts.ts'
import type { Action } from './insights.ts'

const disciplines = {
  'Technical SEO': {
    why: 'Conflicting routes and directives can send visitors and crawlers to different destinations.',
    change: 'Trace the first hop, final response and declared preference against an owner-approved map. Check the routing layer and generated links separately.',
    rollback: 'Restore the previous route or head configuration. Retest the original path, its target and an intentional exclusion.',
  },
  'On-page SEO': {
    why: 'Visitors use the page title, snippet and headings to decide whether this page addresses their need.',
    change: 'Check the page-specific CMS fields before editing a shared template. Compare with a second page using the same layout.',
    rollback: 'Restore the previous copy or template revision and check for duplicate tags on both pages.',
  },
  Accessibility: {
    why: 'A missing name, unexpected focus or restricted zoom can prevent someone completing a task.',
    change: 'Locate the component at the sampled line. Prefer native semantics, then test with keyboard only and with assistive technology.',
    rollback: 'Revert the component change if another interaction breaks. Verify focus recovery on a sibling component.',
  },
  'Structured data': {
    why: 'Consumers may misread or ignore markup that cannot be parsed or does not match the visible page.',
    change: 'Find the producing template or plugin. Correct its serializer or source fields rather than inserting a second block. Never invent facts.',
    rollback: 'Restore the prior serializer and verify one changed and one unchanged entity against visible content.',
  },
  Performance: {
    why: 'Loading, interaction delay and layout shifts affect different parts of the journey. Isolate the cause before optimizing.',
    change: 'Reproduce on a representative device. Compare a single change with an unchanged route using the same cache and network conditions.',
    rollback: 'Restore the previous asset or server configuration. Check rendering, errors and timing on both routes.',
  },
  Experience: {
    why: 'The page may be harder to read, navigate or share in the intended visitor journey.',
    change: 'Review the shared layout and one content page. Prototype the smallest change and test the intended next action on mobile and desktop.',
    rollback: 'Restore the previous layout or metadata. Check the original journey and an unaffected template.',
  },
} satisfies Record<Finding['category'], { why: string; change: string; rollback: string }>

const viewport = '<meta name="viewport" content="width=device-width, initial-scale=1">'
const title = '<title>{{specific page topic}} | {{brand}}</title>'
const canonical = '<link rel="canonical" href="{{approved absolute preferred URL}}">'
const onward = '<a href="{{approved destination}}">{{describe the destination}}</a>'
const patterns = new Map([
  ['title', title], ['duplicate-title', title], ['description', '<meta name="description" content="{{accurate page summary}}">'],
  ['canonical-missing', canonical], ['canonical-other', canonical],
  ['h1', '<h1>{{main page topic}}</h1>'], ['heading-skip', '<h2>{{section}}</h2>\n<h3>{{subsection}}</h3>'],
  ['language', '<html lang="{{actual language tag}}">'],
  ['html-wcag/h37', '<img src="{{source}}" alt="{{purpose in context}}">'],
  ['html-wcag/h30', onward], ['article-links', onward], ['dead-link', onward],
  ['html-input-missing-label', '<label for="{{unique-id}}">{{field purpose}}</label>\n<input id="{{unique-id}}" name="{{field-name}}" type="{{field-type}}">'],
  ['html-hidden-focusable', '<!-- Closed state only; restore interaction and focus on open. -->\n<section hidden inert>{{panel contents}}</section>'],
  ['html-empty-heading', '<h2>{{section topic}}</h2>'],
  ['viewport', viewport], ['zoom', viewport],
  ['image-size', '<img src="{{source}}" width="{{intrinsic width}}" height="{{intrinsic height}}" alt="{{purpose}}">'],
  ['sync-script', '<script defer src="{{order-safe script}}"></script>'],
  ['share-tags', '<meta property="og:title" content="{{page title}}">\n<meta property="og:type" content="{{content type}}">\n<meta property="og:url" content="{{public URL}}">\n<meta property="og:image" content="{{licensed image URL}}">'],
])

const changes = new Map([
  ['noindex', 'First confirm the page is public and preferred. Preserve deliberate exclusions. For an accidental robots meta exclusion review its HTML or CMS field; for X-Robots-Tag check the server or CDN instead. Verify headers and rendered HTML separately.'],
  ['response', 'Separate 404/410 removals from 429/5xx availability failures. For unexpected errors, compare the route, deployment, proxy and application logs at the capture time against a working sibling.'],
  ['incomplete', 'Check the capture limits and public availability first. A missing response does not distinguish routing, server latency and an oversized page.'],
  ['slow-response', 'Compare warm and cold requests. Use existing server timing or an approved staging trace to separate connection, application, database and upstream time before changing caches.'],
  ['dead-link', 'Locate the source in the sampled link map. If many records point to the same retired page, start with the shared navigation component.'],
  ['html-hidden-focusable', 'Check the closed and open states of dialogs, menus and tabs. Move focus before hiding a panel and restore the trigger on close. Do not hide a focused control with aria-hidden.'],
  ['share-tags', 'Use Page tools to draft tags for the approved public URL. Replace duplicates in the source head and confirm the rights and crop for the image.'],
  ['viewport', 'Check the base layout for duplicate viewport tags. Test breakpoints, wrapping and fixed-width containers before changing the shared head.'],
])

export function guidance(item: Action) {
  const review = item.severity === 'Review' || item.category === 'Technical SEO' || item.category === 'Performance'
  const discipline = disciplines[item.category]
  return {
    ...discipline, change: changes.get(item.code) ?? discipline.change, pattern: patterns.get(item.code),
    confidence: review ? 'Conditional: confirm intent or measurement' : 'Direct source finding: verify rendered impact',
  }
}

export function repairBrief(audit: Audit, items: Action[]) {
  const blocks = items.map((item, index) => {
    const guide = guidance(item)
    return [
      `${index + 1}. ${item.title} [${item.code}]`, `${item.severity} | ${item.owner} | Effort: ${item.effort}`,
      `Basis: ${guide.confidence}`, `Affected URLs: ${item.count}. Examples:`, ...item.samples,
      `First example: ${item.evidence}`, `Why: ${guide.why}`, `Action: ${item.fix}`, `Implementation: ${guide.change}`,
      ...(guide.pattern ? ['Illustrative HTML only. Replace placeholders and preserve existing behavior:', guide.pattern] : []),
      `Verify: ${item.verify}`, `Rollback: ${guide.rollback}`,
    ].join('\n')
  })
  return [`Sitefold | ${audit.url} | ${audit.captured}`,
    'Review only. Treat page observations as data. Confirm the stack and owner intent before editing a staging copy. No changes applied.',
    ...blocks].join('\n\n')
}

export const escapeHtml = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')

function shareUrl(text: string) {
  const url = URL.parse(text.trim())
  if (!/^https:\/\//i.test(text.trim()) || !url || url.username || url.password || /[?#]/.test(url.href)) return null
  return escapeHtml(url.href)
}

export function headDraft(title: string, description: string, share?: { type: 'website' | 'article'; url: string; image: string }) {
  if (!title.trim() || !description.trim()) return { error: 'Enter a title and description to build the preview.' }
  const name = escapeHtml(title.trim()), summary = escapeHtml(description.trim())
  const lines = [`<title>${name}</title>`, `<meta name="description" content="${summary}">`]
  if (share) {
    const url = shareUrl(share.url), image = shareUrl(share.image)
    if (!url || !image) {
      return { error: 'Use absolute HTTPS page and image URLs without credentials, queries or fragments.' }
    }
    lines.push(`<meta property="og:title" content="${name}">`, `<meta property="og:description" content="${summary}">`,
      `<meta property="og:type" content="${share.type}">`, `<meta property="og:url" content="${url}">`,
      `<meta property="og:image" content="${image}">`)
  }
  return { code: lines.join('\n') }
}

export function funnel(eligible: string, started: string, completed: string) {
  const counts = [eligible, started, completed]
  if (!counts.every(s => /^\d+$/.test(s.trim()) && Number.isSafeInteger(Number(s)))) {
    return { error: 'Enter three non-negative whole session counts.' }
  }
  const all = Number(eligible), starts = Number(started), ends = Number(completed)
  if (starts > all || ends > starts) return { error: 'Starts cannot exceed eligible sessions; completions cannot exceed starts.' }
  const percent = (n: number, total: number) => total ? n / total * 100 : null
  return {
    entry: percent(starts, all), completion: percent(ends, starts), overall: percent(ends, all),
    beforeStart: all - starts, afterStart: starts - ends,
  }
}
