import assert from 'node:assert/strict'
import test from 'node:test'
import { auditWebsite } from '../src/audit.ts'
import { allFindings, compareAudits, exampleUrl, peerUrl, recheckRule } from '../src/contracts.ts'
import { answerQuestion } from '../src/conversation.ts'
import { funnel, headDraft, repairBrief } from '../src/guidance.ts'
import { actionPlan, benchmark, expertChecks, journeySignals, renderRows, retest, siteStructure } from '../src/insights.ts'
import { proposePatch, routeCandidates, sourceProject, templateHints } from '../src/patches.ts'
import { recommend } from '../src/recommend.ts'
import { aboutSource } from '../src/sampleSource.ts'
import { bottlenecks, editorialPlan, landingAdvice } from '../src/strategy.ts'
import { publicAddress, startUrl } from '../src/transport.ts'
import type { ResponseData, Transport } from '../src/transport.ts'

const input = 'https://site.example.org/'
const html = (body: string): ResponseData => ({ body, status: 200, ttfbMs: 35, headers: { 'content-type': 'text/html' } })
const policy = (body: string): ResponseData => ({ body, status: 200, ttfbMs: 2, headers: { 'content-type': 'text/plain' } })
const response = (status: number, location?: string): ResponseData => ({
  body: '', headers: location ? { location } : {}, ttfbMs: 12, status,
})
const report = (get: Transport, limit = 10) => auditWebsite(input, limit, false, () => {}, get)

test('submission rejects credentials, non-default ports, query URLs and non-public destinations', () => {
  assert.equal(startUrl('site.example.org/A').href, `${input}A`)
  for (const bad of ['localhost', '127.1', 'http://[::1]/', 'file:///test', 'site.local', 'site.example.org:8080',
    'https://a@site.example.org', `${input}?private=1`, `${input}a#part`]) assert.throws(() => startUrl(bad))
  for (const ip of ['0.0.0.0', '127.0.0.1', '10.1.1.1', '172.16.1.1', '169.254.1.1', '192.168.1.1', '100.64.1.1',
    '224.0.0.1', '192.0.2.1', '::', '::1', 'fe80::1', 'fc00::2', '::ffff:127.0.0.1', '2001:db8::1']) {
    assert.equal(publicAddress(ip), false, ip)
  }
})

test('same-origin sample respects robots, redirects, exclusions and sitemap evidence without inventing owner intent', async () => {
  const calls: string[] = []
  const audit = await report(async url => {
    calls.push(url.href)
    switch (url.pathname) {
      case '/robots.txt': return policy('User-agent: *\nDisallow: /hidden\nSitemap: /pages.xml')
      case '/pages.xml': return { ...policy(`<urlset><url><loc>${input}orphan</loc></url></urlset>`) }
      case '/': return html(`<title>First</title><a href="/move">Move</a><a href="/move">Again</a>
        <a href="/hidden">Hidden</a><a href="https://other.example.org/">Other</a><a href="/q?secret">Query</a>
        <a href="/ignored" rel="nofollow">No follow</a>`)
      case '/move': return response(302, '/moved')
      case '/moved': return response(301, 'https://outside.example.org/elsewhere')
      case '/orphan': return html('<title>From the sitemap</title>')
      default: throw new Error('Unexpected request')
    }
  })
  assert.deepEqual(calls, ['robots.txt', 'pages.xml', '', 'move', 'moved', 'orphan'].map(path => input + path))
  assert.equal(audit.pages.find(p => p.url.endsWith('/hidden'))?.status, null)
  assert.equal(audit.pages.find(p => p.url.endsWith('/move'))?.inlinks, 1)
  assert.equal(audit.pages.at(-1)?.sitemap, 'yes')
  assert.deepEqual(siteStructure(audit).map(row => row.hops), [0, 1, 2, 1, null])
  assert.equal(audit.coverage?.blocked, 1)
  assert.equal(audit.coverage?.checked, 4)
  assert.equal(audit.index?.coverage.intent.unknown, 5)
  assert.equal(audit.index?.coverage.expected_target.matched, 0)
  assert.ok(audit.index?.findings.some(f => f.code === 'target_chain'))
  assert.ok(audit.index?.findings.some(f => f.code === 'cross_host_target'))
  assert.doesNotMatch(JSON.stringify(audit), /secret/)
})

test('unavailable robots, disallowed home pages and rate limits stop expansion', async () => {
  const calls: string[] = []
  await assert.rejects(report(async url => { calls.push(url.pathname); return response(503) }), /robots policy/)
  const blocked = await report(async url => { calls.push(url.pathname); return policy('User-agent: *\nDisallow: /') })
  assert.deepEqual(calls, ['/robots.txt', '/robots.txt'])
  assert.equal(blocked.pages[0]?.robots, 'block')
  assert.equal(blocked.pages[0]?.html, null)
  await assert.rejects(report(async url => response(url.pathname === '/robots.txt' ? 404 : 429)), /Sitemap returned HTTP 429/)
  const limited = await report(async url => {
    if (url.pathname === '/') return html('<a href="/rate">A</a><a href="/stop">B</a>')
    if (url.pathname === '/rate') return response(429)
    return response(404)
  })
  assert.deepEqual(limited.pages.map(p => p.status), [200, 429])
  assert.match(limited.notes.join(' '), /rate-limit/)
})

test('source markup, schema and accessibility findings are evidence, not rendered or traffic claims', async () => {
  const audit = await report(async url => {
    if (url.pathname !== '/') return response(404)
    const result = html(`<html lang="en"><head><title>One</title><base href="/docs/"><link rel="canonical" href="landing">
      <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product"}]}</script>
      <script type="application/ld+json">not JSON</script></head><body>
      <h1>One</h1><h3>Three</h3><img src="x"><img src="y" alt=""><input type="text"></body></html>`)
    result.headers['x-robots-tag'] = 'noindex'
    return result
  })
  const page = audit.pages[0]!
  assert.equal(page.canonical, input + 'docs/landing')
  assert.equal(page.noindex, 'yes')
  assert.equal(page.html?.missingAlt, 1)
  assert.equal(page.html?.blocks, 2)
  const checks = page.findings.map(f => f.code)
  for (const code of ['heading-skip', 'html-wcag/h37', 'html-input-missing-label', 'json-ld']) assert.ok(checks.includes(code))
  const schema = page.findings.find(f => f.code === 'json-ld')!
  assert.match(schema.evidence, /Product needs name/)
  assert.match(schema.evidence, /invalid JSON/)
  assert.equal(audit.vitals.field, null)
  assert.equal(audit.index?.inspection_known, 0)
})

test('HTML proposals are tied to the saved page, escaped, reversible and verified against the source inspector', async () => {
  const audit = await auditWebsite(exampleUrl, 5, false, () => {})
  const page = audit.pages.find(p => p.url.endsWith('/about'))!
  const original = '\uFEFF' + aboutSource.replaceAll('\n', '\r\n')
  const path = 'about/index.html'
  const title = proposePatch(audit, page, path, original, 'title', 'About & </title><b>Team</b>')
  assert.match(title.patch, /\+.*<title>About &amp; &lt;\/title&gt;/)
  assert.match(title.rollback, /-.*<title>About &amp;/)
  assert.ok(title.next.startsWith('\uFEFF'))
  assert.doesNotMatch(title.next, /(?<!\r)\n/)
  const zoom = proposePatch(audit, page, path, original, 'zoom', '')
  assert.equal(zoom.next, original.replace(', user-scalable=no', ''))
  const fixedWidth = original.replace('width=device-width', 'width=980')
  assert.equal(proposePatch(audit, page, path, fixedWidth, 'zoom', '').after, 'width=980, initial-scale=1')
  for (const [code, result] of [['title', title], ['zoom', zoom]] as const) {
    const rechecked = await report(async url => url.pathname === '/' ? html(result.next.slice(1)) : response(404), 1)
    const codes = rechecked.pages[0]!.findings.map(f => f.code)
    assert.ok(!codes.includes(code) && codes.includes('html-input-missing-label'))
    for (const row of result.check.rows.filter(r => r.code === 'title' || r.code === 'zoom')) {
      assert.equal(row.before, 1)
      assert.equal(row.after, Number(codes.includes(row.code)))
    }
  }
  assert.throws(() => proposePatch(audit, page, path, aboutSource.replace('Meet', 'Other'), 'title', 'About'), /revision/)
  assert.throws(() => proposePatch(audit, page, path, aboutSource, 'description', 'Other'), /supported finding/)
  assert.throws(() => proposePatch(audit, page, path, aboutSource, 'title', 'City guides'), /unique/)
  assert.throws(() => proposePatch(audit, page, path, aboutSource + '{{ dynamic }}', 'title', 'About'), /literal HTML/)
  assert.throws(() => proposePatch(audit, page, '../index.html', aboutSource, 'title', 'About'), /safe project/)
})

test('only a confirmed, unambiguous meta exclusion on the same public canonical can be changed', async () => {
  const tag = '<meta name="robots" content="noindex, nofollow">'
  const source = '\uFEFF<!doctype html>\r\n<html><head><title>One</title>\r\n' +
    `<link rel="canonical" href="/">\r\n${tag}\r\n</head><body>Review</body></html>`
  function scan(body: string, header?: string) {
    return report(async url => {
      if (url.pathname !== '/') return response(404)
      const result = html(body.slice(1))
      if (header) result.headers['x-robots-tag'] = header
      return result
    }, 1)
  }
  const audit = await scan(source)
  function build(copy: string, intent: string, sample = audit) {
    return proposePatch(sample, sample.pages[0]!, 'index.html', copy, 'noindex', intent)
  }
  assert.throws(() => build(source, ''), /accidental/)
  const draft = build(source, 'public')
  assert.equal(draft.next, source.replace('noindex, nofollow', 'index, nofollow'))
  assert.equal(draft.check.target.before, 1)
  assert.equal(draft.check.target.after, 0)
  assert.equal((await scan(draft.next)).pages[0]?.noindex, 'no')
  assert.match(draft.rollback, /\+<meta name="robots" content="noindex, nofollow">/)
  const spaced = source.replace('content="noindex, nofollow"', "CONTENT = 'noindex, nofollow'")
  assert.equal(build(spaced, 'public').next, spaced.replace('noindex', 'index'))
  assert.throws(() => build(source.replace('noindex', 'no&#105;ndex'), 'public'), /literal noindex/)
  for (const copy of [
    source.replace('href="/"', 'href="/other"'), source.replace('nofollow', 'follow'),
    source.replace(tag, tag + tag), source.replace(tag, tag + '<meta name="googlebot" content="noindex">'),
  ]) assert.throws(() => build(copy, 'public'), /ambiguous/)
  for (const blocked of [
    await scan(source, 'noindex'), await scan(source, 'googlebot: noindex'), await scan(source.replace(tag, ''), 'noindex'),
    await scan(source.replace('noindex, nofollow', 'none')), await scan(source.replace('href="/"', 'href="/other"')),
  ]) assert.throws(() => build(source, 'public', blocked), /No safe meta-only repair/)
  delete audit.pages[0]!.noindexSource
  assert.throws(() => build(source, 'public'), /fresh audit/)
})

test('source review reads only manifest signals and targets the chosen image without changing siblings', async () => {
  const files = [
    new File(['{"dependencies":{"next":"*"},"scripts":{"test":"not shown"}}'], 'package.json'),
    new File([''], 'src/app/about/page.tsx'), new File([''], 'about/index.html'),
    new File([''], '.git/index.html'), new File([''], 'node_modules/index.html'), new File([''], 'wp-config.php'),
  ]
  const project = await sourceProject(files)
  assert.deepEqual(project.signals, ['package.json', 'next'])
  assert.deepEqual(project.tasks, ['package.json: test'])
  assert.equal(project.sources.size, 2)
  assert.deepEqual(routeCandidates(`${input}about`, [...project.sources.keys()]), ['src/app/about/page.tsx', 'about/index.html'])
  assert.deepEqual(templateHints('export const metadata = {}\n<form>'), ['Head and metadata: lines 1', 'Forms and labels: lines 2'])
  const original = '<html><head><title>Example</title></head><body><img alt="" width="1" height="1" src="a"><img width="0" src="b"></body></html>'
  const audit = await report(async url => url.pathname === '/' ? html(original) : response(404), 1)
  const build = (code: string, value: string, image = 1) => proposePatch(audit, audit.pages[0]!, 'index.html', original, code, value, image)
  assert.throws(() => build('html-wcag/h37', 'Photo'), /missing alt/)
  assert.match(build('html-wcag/h37', 'Harbor "view"', 2).next, /alt="Harbor &quot;view&quot;" width="0"/)
  assert.match(build('image-size', '300 x 150', 2).next, /height="1" src="a"><img height="150" width="300" src="b"/)
  assert.match(build('description', 'A & B').next, /content="A &amp; B"/)
  assert.match(build('viewport', '').next, /content="width=device-width"/)
  assert.match(build('language', 'ro-RO').next, /<html lang="ro-RO">/)
})

test('offline checks distinguish remaining images from a cleared page and refuse mismatched or hidden targets', async () => {
  const original = `<html><head><title>Photos</title></head><body><div hidden><img src="hidden"></div>
    <img src="first"><img src="second" width="20" height="10"></body></html>`
  const scan = (body: string) => report(async url => url.pathname === '/' ? html(body) : response(404), 1)
  const audit = await scan(original)
  const build = (code: string, value: string, image: number, source = original) =>
    proposePatch(audit, audit.pages[0]!, 'index.html', source, code, value, image)
  const size = build('image-size', '300 x 150', 2)
  assert.equal(size.check.target.before, 2)
  assert.equal(size.check.target.after, 1)
  assert.match(size.check.result, /Other images/)
  assert.equal((await scan(size.next)).pages[0]!.html?.signals?.unsizedImages, size.check.target.after)
  assert.throws(() => build('image-size', '1 x 1', 1, size.next), /differs from the audit/)
  assert.throws(() => build('html-wcag/h37', 'Hidden', 1), /hidden or decorative/)
  const alt = build('html-wcag/h37', 'A coastal path', 2)
  assert.match(alt.check.result, /Recheck accessibility/)
  const updated = (await scan(alt.next)).pages[0]!
  assert.equal(alt.check.target.after, updated.html?.missingAlt)
  assert.ok(updated.findings.some(f => f.code === 'html-wcag/h37'))
})

test('duplicate title checks count other saved pages and do not claim a result without that baseline', async () => {
  const original = '<html><head><title>Shared title</title></head><body><a href="/a">A</a><a href="/b">B</a></body></html>'
  const audit = await report(async url => url.pathname.endsWith('.txt') || url.pathname.endsWith('.xml') ? response(404) : html(original))
  const page = audit.pages[0]!
  const draft = proposePatch(audit, page, 'index.html', original, 'duplicate-title', 'Home')
  assert.equal(draft.check.target.before, 2)
  assert.equal(draft.check.target.after, 0)
  assert.equal(page.html?.title, 'Shared title')
  assert.throws(() => proposePatch({ ...audit, pages: [page] }, page, 'index.html', original, 'duplicate-title', 'Home'), /not found/)
})

test('page experience and journey checks count source signals without collecting contact or form data', async () => {
  const calls: string[] = []
  const audit = await report(async url => {
    calls.push(url.pathname)
    if (url.pathname !== '/') return response(404)
    return html(`<html lang="en"><head>
      <meta name="Viewport" content="width=device-width, user-scalable=no">
      <meta property="og:title" content="private-label"><meta property="og:image" content="">
      <script src="/sync.js"></script><script src="/defer.js" defer></script><script async src="/async.js"></script>
      <script type="module" src="/module.js"></script>
      <script type="application/ld+json">{"@context":"https://schema.org","@graph":[
        {"@type":"Product","name":"One","offers":{"@type":"Offer"}},{"@type":"Product","name":"Two"}]}</script>
      </head><body><article><img src="/image" alt=""><img width="60" height="50" alt=""></article>
      <a href="TEL:+0000000">Call</a><a href="mailto:synthetic@example.test?subject=private-label">Write</a>
      <a href="mailto:?subject=private-label">Share</a>
      <form action="/private-action"><input type="email" value="private-field"><textarea></textarea></form>
      <form><input type="search"></form><form><input disabled type="tel"></form></body></html>`)
  })
  assert.deepEqual(calls, ['/robots.txt', '/sitemap.xml', '/'])
  const page = audit.pages[0]!
  assert.deepEqual(page.html?.signals, {
    deviceWidth: true, restrictsZoom: true, unsizedImages: 1, blockingScripts: 1, sharing: ['title'],
    forms: 3, contactForms: 1, callLinks: 1, mailLinks: 1, products: 2, withOffers: 1, article: true, onwardLinks: 0,
  })
  const rules = page.findings.map(f => f.code)
  assert.equal(page.html?.content?.fields, 3)
  assert.equal(page.html?.content?.formsWithoutSubmit, 2)
  assert.equal(page.html?.content?.actions, 3)
  for (const code of ['zoom', 'image-size', 'sync-script', 'share-tags', 'article-links']) assert.ok(rules.includes(code))
  assert.ok(!rules.includes('viewport'))
  assert.doesNotMatch(JSON.stringify(audit), /0000000|synthetic@|private-label|private-action|private-field|sync\.js/)
})

test('the sampled link map locates the source of a gone link without counting repeats or unvisited destinations', async () => {
  const audit = await report(async url => {
    if (url.pathname === '/') return html(`<article><a href="/gone">A</a><a href="/gone#more">B</a>
      <a href="/next">Next</a><a href="/outside-budget">C</a></article>`)
    if (url.pathname === '/next') return html('<a href="/gone">Gone</a><a href="/skip" rel="nofollow">Skip</a>')
    return response(url.pathname === '/gone' ? 410 : 404)
  }, 3)
  assert.deepEqual(audit.pages[1]?.inlinkRecords, [1, 3])
  assert.equal(audit.pages[0]?.html?.signals?.onwardLinks, 3)
  assert.ok(!audit.pages[0]?.findings.some(f => f.code === 'article-links'))
  const action = actionPlan(audit).find(item => item.code === 'dead-link')
  assert.deepEqual(action?.samples, [input, input + 'next'])
  assert.match(action!.evidence, /record 2: \/gone \(HTTP 410\)/)
  assert.doesNotMatch(JSON.stringify(audit), /outside-budget|\/skip/)
})

test('editorial hypotheses separate overlapping titles, alternate pages and unsampled topics from measured evidence', async () => {
  const audit = await auditWebsite(exampleUrl, 5, false, () => {})
  const peer = await auditWebsite(peerUrl, 5, false, () => {})
  const plan = editorialPlan(audit, 'Guides\nTrail maps\nHarbor walks\nAbout us', peer)
  assert.deepEqual(plan.rows?.map(row => [row.decision, row.matches, row.other]), [
    ['Overlap candidate', 2, 0], ['Confirm exclusions', 0, 0], ['Potential gap', 0, 1], ['Align the page promise', 1, 0],
  ])
  assert.equal(plan.rows?.[1]?.excluded, 1)
  assert.match(plan.brief!, /https:\/\/example\.test\/guides/)
  assert.ok(editorialPlan({ ...audit, pages: [] }, 'guides').error)
  assert.ok(editorialPlan(audit, 'topic\n'.repeat(21)).error)
})

test('action, form and loading reviews retain counts instead of body copy, labels or scripts', async () => {
  const audit = await report(async url => url.pathname !== '/' ? response(404) :
    { ...html(`<head><script src="/private.js"></script></head><body><header><p>Header</p></header>
      <p>Sample body paragraph</p><a href="/next">Read more</a><button>Solicita oferta</button>
      <form><input required><input><input><input><input><input type="hidden" value="not-for-reports"></form>`), ttfbMs: 801 }, 1)
  const page = audit.pages[0]!
  assert.deepEqual(page.html?.content, { actions: 1, paragraphs: 1, words: 3, genericLinks: 1, fields: 5,
    required: 1, largestForm: 5, formsWithoutSubmit: 1 })
  assert.match(landingAdvice(page).join(' '), /submit path.*optional question.*ambiguous link/)
  assert.equal(bottlenecks(audit)[0]?.tests.length, 2)
  assert.doesNotMatch(JSON.stringify(audit), /not-for-reports|Sample body|Solicita|private\.js/)
})

test('link and sitemap retests withhold results for denied, conditional and temporary responses', async () => {
  const sample = (status: number, listed = false) => report(async url => {
    if (url.pathname === '/sitemap.xml') return policy(`<urlset><url><loc>${input}${listed ? 'target' : ''}</loc></url></urlset>`)
    if (url.pathname === '/') return html('<a href="/target">Visit</a>')
    if (url.pathname === '/target') return status === 200 ? html('<title>Available</title>') : response(status)
    return response(404)
  })
  const before = await sample(410, true)
  const link = actionPlan(before).find(item => item.code === 'dead-link')!
  const sitemap = actionPlan(before).find(item => item.code === 'sitemap_conflict')!
  for (const status of [304, 403, 429, 503]) {
    const after = await sample(status)
    assert.deepEqual(retest(link, before, after).unverified, [input], `Link target: HTTP ${status}`)
    assert.deepEqual(retest(sitemap, before, after).unverified, [input + 'target'], `Sitemap entry: HTTP ${status}`)
  }
  const available = await sample(200)
  assert.deepEqual(retest(link, before, available).notSeen, [input])
  assert.deepEqual(retest(sitemap, before, available).notSeen, [input + 'target'])
})

test('the example never goes online; a smaller sample is not credited for fixes on missing pages', async () => {
  const offline = async () => { throw new Error('Unexpected outbound request') }
  const full = await auditWebsite(exampleUrl, 5, false, () => {}, offline)
  const peer = await auditWebsite(peerUrl, 5, true, () => {}, offline)
  assert.deepEqual(peer.pages.map(page => page.url), [peerUrl, peerUrl + 'walks'])
  assert.equal(peer.vitals.field, null)
  const smaller = await auditWebsite(exampleUrl, 1, false, () => {}, offline)
  assert.equal(full.index?.records, 5)
  assert.equal(smaller.pages.length, 1)
  assert.ok(allFindings(full).some(f => f.code === 'target_conflict' && f.url.endsWith('/old-map')))
  assert.deepEqual(compareAudits(full, smaller), { comparable: 1, responses: [], added: [], removed: [] })
  smaller.pages[0]!.findings = []
  assert.deepEqual(compareAudits(full, smaller).removed, [exampleUrl + ' | html-wcag/h37'])
  smaller.pages[0]!.status = 404
  smaller.pages[0]!.html = null
  assert.deepEqual(compareAudits(full, smaller), {
    comparable: 0, responses: [exampleUrl + ' | HTTP 200 to 404'], added: [], removed: [],
  })
})

test('earlier collectors, missing markup and changed samples do not create false source changes', async () => {
  const current = await auditWebsite(exampleUrl, 5, false, () => {})
  const legacy = structuredClone(current)
  for (const page of legacy.pages) {
    if (page.html) delete page.html.signals
    delete page.inlinkRecords
    page.findings = page.findings.filter(f => !['viewport', 'zoom', 'share-tags'].includes(f.code))
  }
  assert.deepEqual(compareAudits(legacy, current).added, [])
  assert.deepEqual(compareAudits(current, legacy).removed, [])
  assert.equal(journeySignals(legacy).checked.length, 0)
  assert.equal(expertChecks(legacy).find(c => c.category === 'Experience')?.result, 'Unavailable')
  assert.equal(journeySignals(current).checked.length, 4)
  const removed = structuredClone(current)
  const guide = removed.pages[1]!
  guide.html!.blocks = 0
  guide.findings = guide.findings.filter(f => f.code !== 'json-ld')
  assert.deepEqual(compareAudits(current, removed).removed, [])
  const get: Transport = async url => url.pathname === '/' || url.pathname === '/two'
    ? html('<title>Repeated</title><a href="/two">Second page</a>') : response(404)
  const before = await report(get)
  const smaller = await report(get, 1)
  assert.deepEqual(compareAudits(before, smaller).removed, [])
})

test('a destination conflict needs a fresh trace to a usable target, not just a missing example', async () => {
  const moved = (excluded: boolean, limit: number) => report(async url => {
    if (url.pathname === '/') return response(301, '/destination')
    if (url.pathname === '/destination') return html(`<link rel="canonical" href="/destination">
      ${excluded ? '<meta name="robots" content="noindex">' : ''}<title>New location</title>`)
    return response(404)
  }, limit)
  const before = await moved(true, 2)
  const action = actionPlan(before).find(item => item.code === 'target_conflict')!
  assert.match(action.evidence, /\/destination \(HTTP 200, noindex\)/)
  assert.deepEqual(retest(action, before, await moved(false, 1)).unverified, [input])
  const after = await moved(false, 2)
  assert.deepEqual(retest(action, before, after).notSeen, [input])
  after.index = null
  assert.deepEqual(retest(action, before, after).unverified, [input])
})

test('a field retest needs the same device and metric in a new non-overlapping period', async () => {
  const audit = await auditWebsite(exampleUrl, 1, false, () => {})
  const field = { period: '2026-08-01 to 2026-08-28', device: 'PHONE', inpMs: 220, cls: 0, lcpMs: null }
  audit.vitals.field = field
  const next = structuredClone(audit)
  const result = () => recheckRule(audit, next, exampleUrl, 'field-INP (ms)')
  next.vitals.field = { ...field, inpMs: 170, period: '2026-08-28 to 2026-09-24' }
  assert.equal(result(), 'unverified')
  next.vitals.field.period = '2026-08-29 to 2026-09-25'
  assert.equal(result(), 'notSeen')
  next.vitals.field.inpMs = 210
  assert.equal(result(), 'recurring')
  next.vitals.field.inpMs = null
  assert.equal(result(), 'unverified')
  next.vitals.field = { ...next.vitals.field, inpMs: 188, device: 'DESKTOP' }
  assert.equal(result(), 'unverified')
})

test('the review builds escaped, non-executing metadata and a scoped implementation brief', async () => {
  const draft = headDraft('A & B </title>', 'Quote "><script>bad()</script>', {
    url: input, type: 'website', image: input + 'image.jpg',
  })
  assert.ok(draft.code)
  assert.match(draft.code, /A &amp; B &lt;\/title&gt;/)
  assert.doesNotMatch(draft.code, /<script>/)
  assert.match(draft.code, /property="og:image"/)
  for (const image of ['javascript:alert(1)', 'http://example.test/image', input + '?private=1', 'https://name@example.test/']) {
    assert.ok(headDraft('Name', 'Summary', { url: input, type: 'article', image }).error)
  }
  const audit = await auditWebsite(exampleUrl, 5, false, () => {})
  const brief = repairBrief(audit, actionPlan(audit).filter(item => item.code === 'title'))
  assert.match(brief, /example\.test\/about/)
  assert.match(brief, /<title>/)
  assert.match(brief, /Rollback:/)
  assert.doesNotMatch(brief, /target_conflict|harbor\.test/)
})

test('the funnel uses nested sessions and keeps missing denominators distinct from zero completions', () => {
  assert.deepEqual(funnel('100', '25', '5'), { entry: 25, completion: 20, overall: 5, beforeStart: 75, afterStart: 20 })
  assert.equal(funnel('20', '0', '0').completion, null)
  assert.equal(funnel('20', '0', '0').overall, 0)
  assert.equal(funnel('0', '0', '0').overall, null)
  for (const n of ['', '1.5', '-1', '9007199254740992', '1e1', '21']) assert.ok(funnel('20', n, '0').error)
  assert.ok(funnel('20', '10', '11').error)
})

test('expanded discovery bounds map reads, skips forbidden children and preserves unknown membership', async () => {
  const calls: string[] = []
  const get: Transport = async url => {
    calls.push(url.pathname)
    if (url.pathname === '/robots.txt') return policy('User-agent: *\nDisallow: /private')
    if (url.pathname === '/sitemap.xml') return policy(`<sitemapindex>${
      ['private', 'a', 'a', 'b', 'c', 'd', 'e', 'f'].map(n => `<sitemap><loc>${input}${n}.xml</loc></sitemap>`).join('')
    }<sitemap><loc>https://other.test/map.xml</loc></sitemap></sitemapindex>`)
    if (url.pathname.endsWith('.xml')) return policy(`<urlset><url><loc>${input}from-map</loc></url></urlset>`)
    return html('<h1>From the sitemap</h1>')
  }
  const ordinary = await report(get)
  assert.equal(ordinary.pages.length, 1)
  assert.deepEqual(calls, ['/robots.txt', '/sitemap.xml', '/'])
  calls.length = 0
  const expanded = await auditWebsite(input, 50, false, () => {}, get, { expand: true })
  assert.deepEqual(calls, ['/robots.txt', '/sitemap.xml', '/a.xml', '/b.xml', '/c.xml', '/d.xml', '/e.xml', '/', '/from-map'])
  assert.deepEqual(expanded.pages.map(p => p.sitemap), ['unknown', 'yes'])
  assert.match(expanded.sitemap, /file limit/)
  await assert.rejects(auditWebsite(input, 100, false, () => {}, async url =>
    url.pathname === '/a.xml' ? response(429) : get(url), { expand: true }), /HTTP 429/)
})

test('a large sample stops at its selected page budget even with more eligible links', async () => {
  const get: Transport = async url => url.pathname === '/' ?
    html(Array.from({ length: 130 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join('')) : response(404)
  const audit = await report(get, 100)
  assert.equal(audit.index?.records, 100)
  assert.equal(audit.pages.at(-1)?.url, input + 'p98')
  assert.equal(audit.coverage?.queued, 31)
  assert.match(audit.coverage!.reason, /budget/)
  await assert.rejects(report(get, 5001), /page limit/)
})

test('Deep and Full obey their budgets and reconcile large deduplicated offline inventories', async () => {
  const get: Transport = async url => url.pathname === '/' ? html(Array.from({ length: 5001 }, (_, i) =>
    `<a href="/p${i}">Page</a><a href="/p${i}#section">Again</a>`).join('')) : response(404)
  for (const limit of [1000, 5000]) {
    const audit = await report(get, limit)
    assert.equal(audit.index?.records, limit, audit.notes.join('; '))
    assert.equal(audit.pages.length, limit)
    assert.equal(audit.coverage?.discovered, 5002)
    assert.equal(audit.coverage?.failed, limit - 1)
    assert.equal(audit.coverage?.queued, 5002 - limit)
    assert.deepEqual(audit.pages.at(-1)?.inlinkRecords, [1])
  }
})

test('offline Lighthouse executes captured scripts but does not turn browser requests into crawler requests', async () => {
  const calls: string[] = []
  const get: Transport = async url => {
    calls.push(url.pathname)
    if (url.pathname === '/robots.txt') return policy('User-agent: *\nDisallow: /denied.js')
    if (url.pathname === '/') return html(`<!doctype html><html lang="en"><head><title>Before</title>
      <script src="/denied.js"></script><script src="/edit.js" defer></script><script src="/ignored.js?v=1"></script>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <script src="https://third.test/code.js"></script></head><body><h1>Sample</h1>
      <p style="font-size:10px;width:620px">Sample paragraph</p><button style="height:18px">Book now</button></body></html>`)
    if (url.pathname === '/edit.js') return {
      ...policy(`document.title = 'After'
        document.head.insertAdjacentHTML('beforeend','<meta name="robots" content="noindex">')
        document.body.insertAdjacentHTML('beforeend','<a href="/late">Next</a><input>')
        const extra = document.createElement('script')
        extra.src = '/uncaptured.js'
        document.body.appendChild(extra)`),
      headers: { 'content-type': 'application/javascript' },
    }
    return response(404)
  }
  const source = await report(get)
  assert.equal(source.browser, undefined)
  assert.deepEqual(calls, ['/robots.txt', '/sitemap.xml', '/'])
  calls.length = 0
  const audit = await auditWebsite(input, 5, false, () => {}, get, { browser: true })
  assert.deepEqual(calls, ['/robots.txt', '/sitemap.xml', '/', '/edit.js'])
  const browser = audit.browser
  assert.ok(browser?.lab, audit.notes.join('; '))
  assert.equal(browser.assets, 1)
  assert.equal(browser.omitted, 3)
  assert.ok(browser.blocked >= 1)
  assert.equal(browser.noindex, 'yes')
  assert.equal(browser.html.internal, 1)
  assert.ok(browser.findings.some(f => f.code === 'html-input-missing-label'))
  assert.equal(audit.pages[0]?.noindex, 'no')
  assert.equal(audit.pages[0]?.html?.internal, 0)
  assert.deepEqual(renderRows(audit)[0], { label: 'Title', source: 'Before', rendered: 'After' })
  assert.deepEqual(renderRows(audit).find(row => row.label === 'Eligible onward links'),
    { label: 'Eligible onward links', source: '0', rendered: '1' })
  assert.equal(browser.lab.device, 'mobile')
  assert.deepEqual(browser.layouts?.map(l => l.width), [320, 390, 1280], audit.notes.join('; '))
  const mobile = browser.layouts![1]!
  assert.ok(mobile.overflow > 0)
  assert.equal(browser.layouts![2]?.overflow, 0)
  assert.equal(mobile.smallText, 1)
  assert.ok(mobile.smallTargets >= 1)
  assert.ok(mobile.regions.some(r => r.kind === 'action'))
  assert.doesNotMatch(JSON.stringify(mobile), /Book now|Sample paragraph/)
  assert.ok(browser.lab.performance !== null && browser.lab.lcpMs !== null)
  assert.equal(audit.vitals.lab, null)
  assert.equal(audit.vitals.field, null)
})

test('an asset rate limit stops browser collection without losing the completed source audit', async () => {
  const calls: string[] = []
  const audit = await auditWebsite(input, 1, false, () => {}, async url => {
    calls.push(url.pathname)
    if (url.pathname === '/') return html('<title>Keep</title><script src="/first.js"></script><script src="/second.js"></script>')
    return response(url.pathname === '/first.js' ? 429 : 404)
  }, { browser: true })
  assert.deepEqual(calls, ['/robots.txt', '/sitemap.xml', '/', '/first.js'])
  assert.equal(audit.pages[0]?.html?.title, 'Keep')
  assert.equal(audit.browser, undefined)
  assert.match(audit.notes.join(' '), /HTTP 429/)
})

test('plans group repeated findings, rank by priority and include counts beyond reconciliation examples', async () => {
  const audit = await report(async url => {
    if (url.pathname === '/') return html(Array.from({ length: 5 }, (_, i) => `<a href="/a${i}">Link</a>`).join(''))
    if (url.pathname.startsWith('/a')) return response(301, '/gone')
    return response(404)
  })
  const plan = actionPlan(audit)
  assert.equal(plan[0]?.code, 'target_conflict')
  assert.equal(plan[0]?.count, 5)
  assert.equal(plan[0]?.samples.length, 3)
  const limited = retest(plan[0]!, audit, audit)
  assert.equal(limited.recurring.length, 3)
  assert.equal(limited.unlisted, 2)
  assert.deepEqual(limited.notSeen, [])
  assert.equal(plan[1]?.severity, 'High')
  assert.equal(plan.at(-1)?.severity, 'Review')
  assert.ok(plan.every(item => item.owner && item.evidence && item.fix && item.verify))
})

test('competitor rates use eligible denominators and CrUX comparisons require the same device and period', async () => {
  const audit = await auditWebsite(exampleUrl, 5, false, () => {})
  const peer = await auditWebsite(peerUrl, 5, false, () => {})
  const rows = benchmark(audit, peer).rows
  assert.deepEqual(rows.find(row => row.label.startsWith('Title')), {
    label: 'Title issues / HTML', current: '1/4 (25%)', peer: '0/2 (0%)',
  })
  assert.equal(rows.find(row => row.label.startsWith('JSON-LD'))?.peer, 'Unavailable')
  const field = { device: 'PHONE', period: '2026-08-01 to 2026-08-28', cls: 0, lcpMs: 2500, inpMs: null }
  audit.vitals.field = field
  peer.vitals.field = { ...field, device: 'DESKTOP' }
  assert.equal(benchmark(audit, peer).field, null)
  peer.vitals.field = { ...field, period: '2026-07-01 to 2026-07-28' }
  assert.equal(benchmark(audit, peer).field, null)
  peer.vitals.field = { ...field, cls: null }
  assert.deepEqual(benchmark(audit, peer).rows.at(-1), { label: 'CrUX p75 CLS', current: '0', peer: 'Unavailable' })
})

test('optional AI gets only known codes, priorities and counts and must cite real findings', async () => {
  const audit = await auditWebsite(exampleUrl, 5, false, () => {})
  const idea = { code: 'title', action: 'Write a distinct page title.', verify: 'Read the next response.' }
  const answer = (code: string) => Response.json({ done: true, response: JSON.stringify({ suggestions: [{ ...idea, code }] }) })
  const ideas = await recommend(audit, 'fixture', async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/generate')
    assert.equal(options?.redirect, 'error')
    const payload = JSON.parse(String(options?.body))
    assert.doesNotMatch(JSON.stringify(payload), /example\.test|Northwind|City guides/)
    for (const row of JSON.parse(payload.prompt)) assert.deepEqual(Object.keys(row), ['code', 'severity', 'count'])
    return answer('title')
  })
  assert.deepEqual(ideas, [idea])
  await recommend(audit, 'fixture', async (_, options) => {
    const payload = JSON.parse(String(options?.body))
    assert.match(payload.system, /negative control/)
    assert.deepEqual(JSON.parse(payload.prompt), [{ code: 'title', severity: 'High', count: 1 }])
    return answer('title')
  }, { mode: 'verify', code: 'title' })
  await assert.rejects(recommend(audit, 'fixture', async () => answer('title'), { mode: 'verify', code: 'unobserved' }), /No supported/)
  await assert.rejects(recommend(audit, 'fixture', async () => answer('unseen')), /unrecognized/)
  await assert.rejects(recommend(audit, 'fixture', async () => new Response('x'.repeat(33_000))), /32 KiB/)
  await assert.rejects(recommend(audit, 'fixture', async () => new Response(null, { status: 404 })), /404/)
  assert.ok(actionPlan(audit).length > 0)
})

test('the conversation uses the selected audit, follows a finding and distinguishes missing evidence', async () => {
  const audit = await auditWebsite(exampleUrl, 5, false, () => {})
  const peer = await auditWebsite(peerUrl, 5, false, () => {})
  const ask = (text: string, selected = '') => answerQuestion(text, { audit, selected })
  assert.equal(ask('Which problems should I fix first?').focus?.code, 'target_conflict')
  const title = ask('Explain the page title')
  assert.deepEqual(title.pages, [exampleUrl + 'about'])
  const follow = ask('Generate the code to fix this problem', title.focus!.code)
  assert.match(follow.pattern!, /<title>/)
  assert.equal(follow.section, 'source')
  assert.match(ask('How can I generate more quotation requests?').lines.join(' '), /1 of 4.*not measured conversions/)
  assert.match(ask('De ce e up to 5 pages?').lines.join(' '), /Recorded 5, of which 4 were HTML/)
  assert.equal(ask('Explain [unobserved]').focus, undefined)
  assert.match(ask('Compare with competitors').lines[0]!, /Select/)
  assert.match(answerQuestion('Compare with competitors', { audit, selected: '', peer }).lines.join(' '), /1\/4 \(25%\) vs. 0\/2/)
  assert.match(ask('What changed?').title, /No comparable/)
  assert.match(ask('How is traffic?').title, /unknown/)
  assert.equal(ask('Deploy to production').focus, undefined)
})
