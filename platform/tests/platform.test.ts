import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import https from 'node:https'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import type { TestContext } from 'node:test'
import { chromium } from 'playwright-core'
import type { Page } from 'playwright-core'
import { createApp } from '../src/api.ts'
import { auditWebsite } from '../src/audit.ts'
import { analyticsScope, businessScope, inspectionLimit, latestGoogleEnd, offsetDay, searchScope } from '../src/contracts.ts'
import type { DailyStatus } from '../src/contracts.ts'
import type { IndexCapture, IndexReading, IndexSample } from '../src/contracts.ts'
import type { ProfileReader } from '../src/googleSettings.ts'
import { compareIndex, indexTimeline } from '../src/indexHistory.ts'
import { trendCsv } from '../src/monitoring.ts'
import { printable } from '../src/pdf.ts'
import { aboutSource, atlasUrl, exampleEvidence, exampleGet, exampleUrl, fixtureAudit, peerUrl } from '../src/preflightFixtures.ts'
import { Store } from '../src/store.ts'
import { publicGet } from '../src/transport.ts'

async function local(t: TestContext, env: NodeJS.ProcessEnv = {}, provider?: typeof fetch, profile?: ProfileReader,
  store = new Store(':memory:'), seoProfile?: Parameters<typeof createApp>[5], transport = exampleGet) {
  const server = createServer()
  await new Promise<void>(ready => server.listen(0, '127.0.0.1', ready))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  const runtime = createApp(store, origin, env, provider, profile, seoProfile, transport)
  server.on('request', runtime.app)
  t.after(async () => {
    runtime.stopInspections()
    await new Promise<void>(done => server.close(() => done()))
    await runtime.idle()
    store.db.close()
  })
  function request(path: string, cookie: string, data?: object, caller = origin) {
    return fetch(origin + '/api/' + path, {
      headers: { cookie, origin: caller, 'Content-Type': 'application/json' }, redirect: 'manual',
      ...(data ? { method: 'POST', body: JSON.stringify(data) } : {}),
    })
  }
  async function signup(name: string) {
    const response = await request('session', '', { name, password: randomUUID(), create: true })
    assert.equal(response.status, 200)
    const header = response.headers.get('set-cookie')!
    assert.match(header, /HttpOnly/)
    return header.split(';')[0]!
  }
  return { origin, request, signup, store, runtime }
}

async function offlineOAuth(page: Page, origin: string, errors: string[], cookie?: string) {
  if (cookie) {
    const [name, value] = cookie.split('=')
    assert.ok(name && value)
    await page.context().addCookies([{ name, value, url: origin }])
  }
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const target = new URL(route.request().url())
    if (target.origin !== origin || target.pathname.startsWith('/api/example') || route.request().postData()?.includes('browser-only')) {
      errors.push('Unexpected external, demo or source request')
      return route.abort()
    }
    if (!target.pathname.endsWith('/google') && !target.pathname.endsWith('/bing')) return route.continue()
    // Replace only the provider sign-in page. The actual local authorization and callback routes still run.
    const response = await route.fetch()
    if (!response.ok()) return route.fulfill({ response })
    const auth = new URL((await response.json()).url)
    const callback = new URL(auth.searchParams.get('redirect_uri')!)
    assert.equal(callback.origin, origin)
    callback.searchParams.set('state', auth.searchParams.get('state')!)
    callback.searchParams.set('code', 'offline')
    return route.fulfill({ response, json: { url: callback.href } })
  })
}

const retired = ['https://example.test/', 'https://harbor.test/', 'https://atlas.test/'] as const

test('retired demos cannot be requested, scheduled, counted, downloaded or mixed into workspace evidence', async t => {
  const { request, signup, store } = await local(t)
  const owner = await signup('workspace-owner')
  const team = 'workspaces/1'
  for (const path of ['example', 'example/peer', 'example/report.pdf', 'example/inventory.csv', 'example/evidence/search']) {
    assert.equal((await request(path, '')).status, 404)
    assert.equal((await request(path, owner)).status, 404)
  }
  const audit = { authorized: true, limitPages: 5, google: false }
  for (const url of retired) {
    assert.equal((await request(`${team}/sites`, owner, { url, authorized: true })).status, 400)
    assert.equal((await request(`${team}/audits`, owner, { ...audit, url })).status, 400)
  }
  assert.equal((await request(`${team}/audits`, owner, { ...audit, url: exampleUrl, examples: true })).status, 400)
  const saved = store.reserve(1, exampleUrl, 5, false)
  store.complete(saved.id, await fixtureAudit())
  store.schedule(1, 1, 'daily')
  const evidence = store.save(1, 1, await exampleEvidence('search'), 'Local import')
  store.db.prepare('UPDATE sites SET url=? WHERE id=1').run(retired[0])
  store.fail(store.reserve(1, retired[1], 1, false).id, 'Practice alert')
  const pending = store.reserve(1, retired[2], 5, false)
  const real = store.addSite(1, 'https://site.example.org/')
  const dashboard = await (await request(team, owner)).json()
  assert.deepEqual(dashboard.sites.map((s: { id: number }) => s.id), [real])
  assert.deepEqual([dashboard.runs, dashboard.evidence, dashboard.used], [[], [], 0])
  assert.deepEqual(await (await request(`${team}/alerts`, owner)).json(), [])
  for (const path of [`audits/${saved.id}`, `audits/${saved.id}/report.pdf`, `evidence/${evidence}`]) {
    assert.equal((await request(`${team}/${path}`, owner)).status, 404)
  }
  assert.equal((await request(`${team}/audits/${pending.id}/control`, owner, { command: 'pause' })).status, 404)
  assert.deepEqual(store.due(new Date(Date.now() + 2 * 86_400_000)), [])
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM sites').get()?.n, 4)
})

test('mutations need a local origin, explicit authorization and the correct role; reports stay in the team', async t => {
  const { request, signup, runtime } = await local(t)
  const owner = await signup('studio')
  const other = await signup('tester')
  const team = 'workspaces/1'
  const audit = { url: exampleUrl, limitPages: 5, authorized: true, google: false }
  const run = `${team}/audits`
  assert.equal((await request(team, '')).status, 401)
  assert.equal((await request(team, other)).status, 404)
  assert.equal((await request(run, owner, audit, 'https://other.test')).status, 403)
  assert.equal((await request(run, owner, { ...audit, authorized: false })).status, 403)
  assert.equal((await request(run, owner, { ...audit, url: 'http://127.0.0.1', authorized: true })).status, 400)
  assert.equal((await request(run, owner, { ...audit, limitPages: 5001 })).status, 400)
  assert.equal((await request(run, owner, audit)).status, 202)
  await runtime.idle()
  const report = await (await request(`${run}/1`, owner)).json()
  assert.equal(report.index.records, 5)
  assert.equal((await (await request(team, owner)).json()).used, 1)
  assert.equal((await request('workspaces/2/audits/1', other)).status, 404)
  assert.equal((await request('workspaces/2/audits/1/report.pdf', other)).status, 404)
  assert.equal((await request(`${run}/1/suggestions`, owner, {})).status, 409)
  assert.equal((await request(`${team}/connections/model`, owner, {})).status, 409)
  assert.equal((await request(`${run}/1/report.pdf?peer=1`, owner)).status, 400)
  assert.equal((await request('workspaces/2/audits', other, { ...audit, url: peerUrl })).status, 202)
  await runtime.idle()
  assert.equal((await request(`${run}/1/report.pdf?peer=2`, owner)).status, 404)
  assert.equal((await request(`${run}/2/suggestions`, owner, {})).status, 404)
  const google = await request('workspaces/2/sites/2/google', other, { checkOnly: true, property: peerUrl })
  assert.equal(google.status, 409)
  assert.match((await google.json()).error, /Google OAuth is not configured/)
  const csv = await (await request(`${run}/1/inventory.csv`, owner)).text()
  const upload = `${team}/sites/1/evidence`
  assert.equal((await request(upload, owner, { kind: 'inventory', inventory: csv })).status, 201)
  assert.equal((await request('workspaces/2/evidence/1', other)).status, 404)
  const permissions = { name: 'tester', role: 'viewer' }
  assert.equal((await request(`${team}/members`, owner, permissions)).status, 409)
  const settings = { name: 'Studio', plan: 'Studio', brand: 'Sample & Co' }
  assert.equal((await request(`${team}/settings`, owner, settings)).status, 200)
  assert.match(printable(report, settings.brand), /Sample &amp; Co/)
  assert.equal((await request(`${team}/members`, owner, permissions)).status, 200)
  assert.equal((await request(`${run}/1`, other)).status, 200)
  assert.equal((await request(run, other, audit)).status, 403)
  assert.equal((await request(upload, other, { kind: 'inventory', inventory: csv })).status, 403)
  assert.equal((await request(`${team}/members`, owner, { ...permissions, role: 'editor' })).status, 200)
  assert.equal((await request(`${team}/settings`, other, settings)).status, 403)
  assert.equal((await request(`${team}/sites/1/schedule`, other, { schedule: 'daily', authorized: true })).status, 403)
  assert.equal((await request(`${team}/sites/1/google`, other, { checkOnly: true })).status, 403)
  assert.equal((await request(run, other, { ...audit, browser: true })).status, 403)
  assert.equal((await request(`${run}/1/suggestions`, other, {})).status, 403)
  assert.equal((await request(`${team}/connections/model`, other, {})).status, 403)
  assert.equal((await request(run, other, audit)).status, 202)
  assert.equal((await request(`${team}/members`, owner, { ...permissions, role: 'remove' })).status, 200)
  assert.equal((await request(`${run}/1`, other)).status, 404)
  assert.equal((await request('logout', owner, {})).status, 200)
  assert.equal((await request(team, owner)).status, 401)
})

test('tracked repairs are scoped to a site and baseline, and a partial retest never clears missing pages', async t => {
  const { request, signup, store } = await local(t)
  const owner = await signup('owner')
  const other = await signup('colleague')
  const audit = await fixtureAudit()
  const save = (report: typeof audit) => store.complete(store.reserve(1, report.url, report.limitPages, false).id, report)
  save(audit)
  save(await fixtureAudit(peerUrl, 1))
  const path = 'workspaces/1/sites/1/fixes'
  const task = { runId: 1, code: 'title', stage: 'Planned', revision: 0 }
  const read = async (runId: number) => {
    const response = await request(`${path}?runId=${runId}`, owner)
    assert.equal(response.status, 200)
    return response.json()
  }
  assert.deepEqual(await read(1), [])
  assert.equal((await request(path, other, task)).status, 404)
  assert.equal((await request(path, owner, { ...task, runId: 2 })).status, 409)
  assert.equal((await request(path, owner, { ...task, code: 'unobserved' })).status, 400)
  assert.equal((await request(path, owner, { ...task, stage: 'Fixed' })).status, 400)
  assert.equal((await request(path, owner, { ...task, samples: [peerUrl] })).status, 400)
  store.settings(1, 'Shared', 'Studio', '')
  store.setMember(1, 'Studio', 'colleague', 'viewer')
  assert.equal((await request(path, other, task)).status, 403)
  store.setMember(1, 'Studio', 'colleague', 'editor')
  assert.equal((await request(path, other, task)).status, 200)
  assert.equal((await request(path, owner, task)).status, 409)
  const [initial] = await read(1)
  assert.equal(initial.retest, null)
  assert.deepEqual(store.dashboard(1, 1).sites.map(site => site.tracked), [0, 1])
  const stop = { ...task, stage: null, revision: initial.revision }
  assert.equal((await request(path, owner, stop)).status, 200)
  assert.equal((await request(path, owner, { ...task, stage: 'In progress' })).status, 200)
  assert.equal((await request(path, other, stop)).status, 409)
  const [restarted] = await read(1)
  assert.equal(restarted.stage, 'In progress')
  store.setMember(1, 'Studio', 'colleague', 'viewer')
  assert.equal((await request(`${path}?runId=1`, other)).status, 200)
  assert.equal((await request(path, other, { ...stop, revision: restarted.revision })).status, 403)
  assert.deepEqual(await (await request('workspaces/1/sites/2/fixes?runId=2', owner)).json(), [])
  save(await fixtureAudit(exampleUrl, 1))
  assert.equal((await request(path, owner, { ...task, revision: restarted.revision })).status, 409)
  assert.deepEqual((await read(3))[0].retest, { recurring: [], notSeen: [], unverified: [exampleUrl + 'about'], unlisted: 0 })
  save(audit)
  assert.deepEqual((await read(4))[0].retest.recurring, [exampleUrl + 'about'])
  const ready = { ...task, runId: 4, stage: 'Ready for retest', revision: restarted.revision }
  assert.equal((await request(path, owner, ready)).status, 200)
  assert.equal((await read(4))[0].retest, null)
  const corrected = structuredClone(audit)
  const about = corrected.pages.find(p => p.url === exampleUrl + 'about')!
  about.html!.title = 'About us'
  about.findings = about.findings.filter(f => f.code !== 'title')
  save(corrected)
  const [result] = await read(5)
  assert.equal(result.stage, 'Ready for retest')
  assert.equal(result.baselineId, 1)
  assert.equal(result.afterId, 4)
  assert.deepEqual(result.retest.notSeen, [about.url])
  assert.equal((await request(path, owner, { ...stop, runId: 5, revision: result.revision })).status, 200)
  assert.deepEqual(await read(5), [])
  store.archive(1, 1)
  assert.equal((await request(path, owner, task)).status, 404)
})

test('connection checks never disclose settings, accept a target or send findings to unlisted or remote models', async t => {
  const calls: string[] = []
  let listing = Response.json({ models: [{ name: 'private-fixture:latest' }, { name: 'unrelated-fixture' }] })
  const { request, signup, store } = await local(t, {
    SITEFOLD_GOOGLE_CLIENT_ID: 'id-fixture', SITEFOLD_GOOGLE_CLIENT_SECRET: 'secret-fixture',
    SITEFOLD_PAGESPEED_API_KEY: 'lab-fixture', SITEFOLD_CRUX_API_KEY: 'field-fixture',
    SITEFOLD_OLLAMA_MODEL: 'private-fixture',
  }, async (url, options) => {
    calls.push(String(url))
    assert.equal(options?.method, 'GET')
    assert.equal(options?.redirect, 'error')
    assert.equal(options?.body, undefined)
    return listing
  })
  const owner = await signup('operator')
  const session = await (await request('session', owner)).json()
  assert.deepEqual(session.providers, { search: true, pageSpeed: true, crux: true, localAI: true, browser: true })
  assert.doesNotMatch(JSON.stringify(session), /fixture/)
  const path = 'workspaces/1/connections/model'
  assert.equal((await request(path, '', {})).status, 401)
  assert.equal((await request(path, owner, { model: 'other', url: 'https://other.test' })).status, 400)
  assert.deepEqual(calls, [])
  const check = await request(path, owner, {})
  assert.equal(check.status, 200)
  const receipt = await check.json()
  assert.deepEqual(Object.keys(receipt), ['checked'])
  assert.ok(Number.isFinite(Date.parse(receipt.checked)))
  const job = store.reserve(1, exampleUrl, 5, false)
  store.complete(job.id, await fixtureAudit())
  assert.equal((await request('workspaces/1/audits/1/suggestions', owner, { question: 'browser-only' })).status, 400)
  assert.equal((await request('workspaces/1/audits/1/suggestions', owner, { focus: { mode: 'unknown', code: 'title' } })).status, 400)
  for (const entry of [
    { name: 'private-fixture:other' },
    { name: 'private-fixture', remote_model: 'upstream-fixture' },
    { name: 'private-fixture:latest', remote_host: 'https://upstream-fixture.test' },
  ]) {
    listing = Response.json({ models: [entry] })
    const response = await request('workspaces/1/audits/1/suggestions', owner, {})
    assert.equal(response.status, 409)
    assert.doesNotMatch(await response.text(), /fixture/)
  }
  listing = new Response('private-fixture'.repeat(3000))
  const oversized = await request(path, owner, {})
  assert.equal(oversized.status, 502)
  assert.match(await oversized.text(), /32 KiB/)
  assert.deepEqual(calls, Array(5).fill('http://127.0.0.1:11434/api/tags'))
})

test('saving a website makes no requests and only its owner can load, use and clear workspace settings', async t => {
  const reads: number[] = []
  const calls: string[] = []
  let connected = true
  const { request, signup, store, runtime } = await local(t, {}, async url => {
    calls.push(String(url))
    return new Response(null, { status: 403 })
  }, async (id, instance) => {
    assert.equal(instance, store.windowsInstance())
    reads.push(id)
    return connected && id === 1 ? { clientId: 'id-fixture', clientSecret: 'secret-fixture', cruxKey: 'field-fixture' } : null
  })
  t.mock.method(https, 'get', () => { calls.push('website'); throw new Error('Unexpected request') })
  const owner = await signup('manager')
  const other = await signup('colleague')
  const team = 'workspaces/1'
  const site = `${team}/sites`
  const settings = `${team}/connections/windows`
  const add = { url: 'site.example.org', authorized: true }
  const google = `${site}/1/google`
  const operation = { property: 'sc-domain:example.org', checkOnly: true }
  const before = await (await request(team, owner)).json()
  assert.deepEqual(before.windowsGoogle, { search: false, pageSpeed: false, crux: false })
  const unrelated = new Store(':memory:')
  try { assert.notEqual(unrelated.windowsInstance(), before.windowsInstance) }
  finally { unrelated.db.close() }
  assert.equal((await request(site, '', add)).status, 401)
  assert.equal((await request(site, other, add)).status, 404)
  store.settings(1, 'Sites', 'Studio', '')
  store.setMember(1, 'Studio', 'colleague', 'viewer')
  assert.equal((await request(site, other, add)).status, 403)
  store.setMember(1, 'Studio', 'colleague', 'editor')
  for (const bad of [{ ...add, authorized: false }, { ...add, url: retired[0] }, { ...add, url: 'localhost' }, { ...add, google: true }]) {
    assert.equal((await request(site, owner, bad)).status, 400)
  }
  assert.deepEqual(await (await request(site, other, add)).json(), { id: 1 })
  assert.equal(store.site(1, 1).url, 'https://site.example.org/')
  store.schedule(1, 1, 'weekly', 1000)
  assert.deepEqual(await (await request(site, owner, add)).json(), { id: 1 })
  assert.equal(store.site(1, 1).limitPages, 1000)
  store.archive(1, 1)
  assert.deepEqual(await (await request(site, owner, add)).json(), { id: 1 })
  assert.equal(store.site(1, 1).schedule, 'off')
  assert.equal((await request(google, owner, operation)).status, 409)
  assert.equal((await request(settings, owner, { path: 'not-accepted' })).status, 400)
  assert.equal((await request(settings, other, {})).status, 403)
  assert.deepEqual(reads, [])
  assert.deepEqual(await (await request(settings, owner, {})).json(), { loaded: true })
  const dashboard = await (await request(team, owner)).json()
  assert.deepEqual(dashboard.windowsGoogle, { search: true, pageSpeed: false, crux: true })
  assert.doesNotMatch(JSON.stringify(dashboard), /fixture/)
  assert.equal((await (await request(team, other)).json()).windowsInstance, undefined)
  assert.equal((await (await request('session', owner)).json()).providers.crux, false)
  assert.equal((await (await request('workspaces/2', other)).json()).windowsGoogle.search, false)
  assert.equal((await request(google, other, operation)).status, 403)
  const audit = { ...add, google: true, limitPages: 1, measurements: { pageSpeed: false, crux: true } }
  assert.equal((await request(`${team}/audits`, other, audit)).status, 403)
  assert.equal((await request(`${team}/audits`, owner, { ...audit, google: false })).status, 400)
  assert.equal((await request(`${team}/audits`, owner, { ...audit, measurements: { pageSpeed: true, crux: false } })).status, 400)
  assert.equal((await request(`${team}/audits`, owner, { ...audit, url: retired[0] })).status, 400)
  const link = new URL((await (await request(google, owner, operation)).json()).url)
  assert.equal(link.searchParams.get('client_id'), 'id-fixture')
  assert.doesNotMatch(link.href, /secret-fixture|field-fixture/)
  connected = false
  assert.deepEqual(await (await request(settings, owner, {})).json(), { loaded: false })
  const callback = await request(`google/callback?state=${link.searchParams.get('state')}&code=unused`, owner)
  assert.match(callback.headers.get('location')!, /expired/)
  assert.equal((await request(google, owner, operation)).status, 409)
  await runtime.idle()
  assert.deepEqual(reads, [1, 1])
  assert.deepEqual(calls, [])
  assert.equal(store.usage(1), 0)
  assert.deepEqual(store.dashboard(1, 1).runs, [])
})

test('a permitted audit sends only the selected speed request using its original workspace settings', async t => {
  const url = 'https://site.example.org/'
  const sent: string[] = []
  const website: string[] = []
  t.mock.method(https, 'get', (target: URL, _options: unknown, callback: (stream: Readable) => void) => {
    website.push(target.href)
    const html = target.href === url
    const stream = Readable.from([Buffer.from(html ? '<title>Test</title><p>Public sample</p>' : '')])
    callback(Object.assign(stream, { statusCode: html ? 200 : 404, headers: { 'content-type': 'text/html' } }))
    return new EventEmitter()
  })
  let original = true
  const { request, signup, runtime, store } = await local(t, {}, async (input, options) => {
    const endpoint = new URL(String(input))
    sent.push(`${endpoint.hostname}: ${new Headers(options?.headers).get('X-Goog-Api-Key')}`)
    if (endpoint.hostname === 'www.googleapis.com') {
      assert.equal(endpoint.searchParams.get('url'), url)
      assert.equal(endpoint.searchParams.get('strategy'), 'mobile')
      return Response.json({ lighthouseResult: {
        requestedUrl: url, fetchTime: '2025-09-02T12:00:00Z', configSettings: { formFactor: 'mobile' },
        categories: { performance: { score: 0 } }, audits: {},
      } })
    }
    assert.equal(JSON.parse(String(options?.body)).url, url)
    return new Response(null, { status: 404 })
  }, async () => ({ pageSpeedKey: original ? 'first-lab' : 'later-lab', cruxKey: 'field-only' }), undefined, undefined, publicGet)
  const owner = await signup('speed')
  const reload = async () => assert.equal((await request('workspaces/1/connections/windows', owner, {})).status, 200)
  const audit = async (pageSpeed: boolean, crux: boolean) => {
    const response = await request('workspaces/1/audits', owner, {
      url, authorized: true, limitPages: 1, google: pageSpeed || crux, measurements: { pageSpeed, crux },
    })
    assert.equal(response.status, 202)
  }
  await reload()
  await audit(true, false)
  original = false
  await reload()
  await runtime.idle()
  assert.deepEqual(sent, ['www.googleapis.com: first-lab'])
  assert.deepEqual(website, [url + 'robots.txt', url + 'sitemap.xml', url])
  assert.equal(store.report(1, 1).vitals.lab?.performance, 0)
  await audit(false, true)
  await runtime.idle()
  assert.deepEqual(sent, ['www.googleapis.com: first-lab', 'chromeuxreport.googleapis.com: field-only'])
  const report = store.report(1, 2)
  assert.equal(report.vitals.field, null)
  assert.equal(report.vitals.lab, null)
  assert.match(report.vitals.notes[0]!, /no public field record/)
  assert.doesNotMatch(JSON.stringify(report), /first-lab|later-lab|field-only/)
  await audit(false, false)
  await runtime.idle()
  assert.deepEqual(store.report(1, 3).vitals, { lab: null, field: null, notes: [] })
  const job = store.reserve(1, url, 1, true)
  store.control(1, 'owner', job.id, { command: 'pause', authorized: false })
  const resumed = await request(`workspaces/1/audits/${job.id}/control`, owner, { command: 'resume', authorized: true })
  assert.equal(resumed.status, 202)
  await runtime.idle()
  assert.match(store.report(1, job.id).vitals.notes[0]!, /Google was not contacted/)
  assert.equal(sent.length, 2)
})

test('Search Console callback checks exact property access and saves only completed two-window comparisons', async t => {
  const property = 'sc-domain:example.org'
  const endpoint = 'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.org'
  const periods: string[] = []
  let siteUrl = property
  let permissionLevel = 'siteFullUser'
  let status = 200
  let exchanges = 0
  const { request, signup, store, origin } = await local(t, {
    SITEFOLD_GOOGLE_CLIENT_ID: 'fixture', SITEFOLD_GOOGLE_CLIENT_SECRET: 'fixture',
  }, async (input, options) => {
    assert.equal(options?.redirect, 'error')
    const path = String(input)
    if (path === 'https://oauth2.googleapis.com/token') {
      const form = new URLSearchParams(String(options?.body))
      assert.equal(form.get('code'), 'mock')
      assert.ok(form.get('code_verifier'))
      assert.equal(form.get('redirect_uri'), origin + '/api/google/callback')
      exchanges++
      return Response.json({ access_token: 'fixture', scope: 'https://www.googleapis.com/auth/webmasters.readonly' })
    }
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer fixture')
    if (path === endpoint) return Response.json({ siteUrl, permissionLevel }, { status })
    assert.equal(path, endpoint + '/searchAnalytics/query')
    assert.equal(options?.method, 'POST')
    const { startDate, endDate, ...settings } = JSON.parse(String(options?.body))
    assert.deepEqual(settings, { type: 'web', dimensions: ['page'], dataState: 'final', aggregationType: 'auto', rowLimit: 25000,
      dimensionFilterGroups: [{ filters: [{ dimension: 'page', operator: 'includingRegex', expression: '^https://site\\.example\\.org/' }] }],
    })
    periods.push(`${startDate} to ${endDate}`)
    return Response.json({
      responseAggregationType: 'byPage', rows: [{ keys: ['https://site.example.org/'], clicks: periods.length, impressions: 20 }],
    })
  }, async () => { throw new Error('Manual settings must not load a Windows profile') })
  const owner = await signup('search-owner')
  assert.equal((await request('workspaces/1/connections/windows', owner, {})).status, 409)
  const path = 'workspaces/1/sites/1/google'
  store.addSite(1, 'https://site.example.org/')
  const start = async (data: object = { checkOnly: true }) => {
    const response = await request(path, owner, { property, ...data })
    assert.equal(response.status, 200)
    const url = new URL((await response.json()).url)
    return url.searchParams.get('state')
  }
  const callback = async (state: string | null, result = 'code=mock') => {
    const response = await request(`google/callback?state=${state}&${result}`, owner)
    assert.equal(response.status, 303)
    return decodeURIComponent(response.headers.get('location')!)
  }
  assert.equal((await request(path, owner, { checkOnly: true, property: 'sc-domain:other.test' })).status, 400)
  assert.match(await callback('unknown'), /expired/)
  const denied = await start()
  assert.match(await callback(denied, 'error=access_denied'), /denied/)
  assert.match(await callback(denied), /expired/)
  assert.equal(exchanges, 0)
  assert.equal(await callback(await start()), '/#1/search/1')
  const session = await (await request('session', owner)).json()
  assert.equal(session.verified.property, property)
  assert.equal((await (await request('session', owner)).json()).verified, undefined)
  assert.equal(exchanges, 1)
  status = 403
  assert.match(await callback(await start()), /HTTP 403/)
  status = 200
  permissionLevel = 'siteUnverifiedUser'
  assert.match(await callback(await start()), /did not confirm/)
  permissionLevel = 'siteOwner'
  siteUrl = 'sc-domain:other.test'
  const comparison = { end: '2025-09-20', days: 7 }
  assert.match(await callback(await start(comparison)), /exact property/)
  assert.deepEqual(periods, [])
  assert.deepEqual(store.dashboard(1, 1).evidence, [])
  siteUrl = property
  const state = await start(comparison)
  assert.equal(await callback(state), '/#1/evidence/1')
  assert.match(await callback(state), /expired/)
  assert.deepEqual(periods, ['2025-09-07 to 2025-09-13', '2025-09-14 to 2025-09-20'])
  const saved = store.evidence(1, 1)
  assert.equal(saved.kind, 'search')
  assert.equal(saved.result.totals.delta.clicks, 1)
  assert.equal(saved.result.linked, undefined)
  assert.equal(saved.result.originOnly, true)
  assert.doesNotMatch(JSON.stringify(saved), /fixture|example\.org/)
  const interrupted = await start()
  await request('logout', owner, {})
  assert.match(await callback(interrupted), /Sign in/)
  assert.equal(store.dashboard(1, 1).evidence.length, 1)
})

test('inspection and GA4 use separate read-only scopes, validate replies and minimize stored data', async t => {
  const site = 'https://site.example.org/'
  const property = 'sc-domain:example.org'
  const search = 'https://www.googleapis.com/auth/webmasters.readonly'
  const analytics = 'https://www.googleapis.com/auth/analytics.readonly'
  const requests: string[] = []
  let scope = search
  let valid = true
  const { request, signup, store } = await local(t, {
    SITEFOLD_GOOGLE_CLIENT_ID: 'fixture', SITEFOLD_GOOGLE_CLIENT_SECRET: 'fixture',
  }, async (input, options) => {
    const url = String(input)
    requests.push(url)
    assert.equal(options?.redirect, 'error')
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'fixture', scope })
    assert.equal(new Headers(options?.headers).get('Authorization'), 'Bearer fixture')
    if (url === 'https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aexample.org') {
      return Response.json({ siteUrl: property, permissionLevel: 'siteRestrictedUser' })
    }
    assert.equal(options?.method, 'POST')
    const body = JSON.parse(String(options?.body))
    if (url === 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect') {
      assert.deepEqual(body, { siteUrl: property, inspectionUrl: site + 'article', languageCode: 'en-US' })
      return Response.json({ inspectionResult: { inspectionResultLink: 'omit', indexStatusResult: {
        verdict: valid ? 'PASS' : 'UNEXPECTED', coverageState: 'Submitted and indexed', lastCrawlTime: '2025-08-03T10:05:01Z',
        googleCanonical: site, userCanonical: 'https://outside.example.org/omit', referringUrls: ['omit'], sitemap: ['omit'],
      } } })
    }
    assert.equal(url, 'https://analyticsdata.googleapis.com/v1beta/properties/123456:runReport')
    assert.deepEqual(body, {
      dateRanges: [{ startDate: '2025-08-01', endDate: '2025-08-28' }], dimensions: [{ name: 'hostName' }],
      dimensionFilter: { filter: { fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: 'site.example.org', caseSensitive: true } } },
      metrics: [{ name: 'activeUsers' }, { name: 'sessions' }, { name: 'keyEvents' }], limit: '1',
    })
    return Response.json({ dimensionHeaders: body.dimensions, metricHeaders: body.metrics, rowCount: valid ? 1 : 0,
      rows: valid ? [{ dimensionValues: [{ value: 'site.example.org' }], metricValues: [{ value: '12' }, { value: '17' }, { value: '0' }] }] : [],
      metadata: { timeZone: 'Europe/Bucharest', subjectToThresholding: true, dataLossFromOtherRow: true,
        samplingMetadatas: [{ omitted: true }], dataTruncationReasons: ['omit'] } })
  })
  const owner = await signup('reports')
  const report = await auditWebsite(site, 2, false, () => {}, async url => ({
    body: '<title>Report</title><a href="/article">Article</a>', headers: { 'content-type': 'text/html' }, ttfbMs: 1,
    status: url.pathname === '/' || url.pathname === '/article' ? 200 : 404,
  }))
  store.complete(store.reserve(1, site, 2, false).id, report)
  const path = 'workspaces/1/sites/1/google'
  const inspection = { kind: 'inspection', property, url: site + 'article' }
  const ga = { kind: 'analytics', propertyId: '123456', days: 28, end: '2025-08-28' }
  const start = async (body: object, expectedScope: string) => {
    const response = await request(path, owner, body)
    assert.equal(response.status, 200)
    const url = new URL((await response.json()).url)
    assert.equal(url.searchParams.get('scope'), expectedScope)
    assert.equal(url.searchParams.get('access_type'), 'online')
    assert.doesNotMatch(url.href, /123456|article|example\.org/)
    return url.searchParams.get('state')
  }
  const follow = async (state: string | null) => decodeURIComponent((await request(`google/callback?code=test&state=${state}`, owner)).headers.get('location')!)
  for (const body of [
    { ...inspection, url: site + 'unobserved' }, { ...inspection, url: 'https://other.example.org/' },
    { ...inspection, url: site + '?private' }, { ...ga, propertyId: 'G-1234' }, { ...ga, days: 30 },
    { ...ga, end: '2099-10-01' }, { ...ga, property: 'not-applicable' },
  ]) assert.equal((await request(path, owner, body)).status, 400)
  const state = await start(inspection, search)
  assert.equal(requests.length, 0)
  assert.equal(await follow(state), '/#1/evidence/1')
  const saved = store.evidence(1, 1)
  assert.equal(saved.kind, 'inspection')
  assert.equal(saved.result.url, inspection.url)
  assert.equal(saved.result.googleCanonical, site)
  assert.match(saved.result.userCanonical!, /Outside the saved URL sample/)
  assert.equal(saved.result.lastCrawl, '2025-08-03T10:05:01Z')
  assert.equal(saved.result.fetchState, null)
  assert.doesNotMatch(JSON.stringify(saved), /omit|outside\.example|fixture/)
  const [capture] = store.indexReports(1, 1)
  assert.equal(capture?.evidenceId, 1)
  assert.equal(capture?.property, property)
  assert.equal(capture?.runId, 1)
  assert.equal(capture?.counts.unknown, 1, 'PASS with a different Google canonical is conflicting evidence')
  valid = false
  assert.match(await follow(await start(inspection, search)), /no usable index status/)
  assert.match(await follow(await start(ga, analytics)), /did not grant/)
  requests.length = 0
  scope = analytics
  assert.match(await follow(await start(ga, analytics)), /No usable GA4 row/)
  valid = true
  assert.equal(await follow(await start(ga, analytics)), '/#1/evidence/2')
  assert.equal(requests.length, 4)
  assert.ok(requests.every(url => !url.includes('webmasters')))
  const totals = store.evidence(1, 2)
  assert.equal(totals.kind, 'analytics')
  assert.equal(totals.result.keyEvents, 0)
  assert.equal(totals.result.sessions, 17)
  assert.equal(totals.result.warnings.length, 4)
  assert.doesNotMatch(JSON.stringify(totals), /omit|123456|fixture/)
  const older = await start(inspection, search)
  store.complete(store.reserve(1, site, 1, false).id, { ...report, limitPages: 1, pages: report.pages.slice(0, 1) })
  assert.match(await follow(older), /latest audit/)
  assert.equal(requests.length, 4)
  const pending = await start(ga, analytics)
  store.archive(1, 1)
  assert.match(await follow(pending), /Active website not found/)
  assert.equal(requests.length, 4)
  assert.equal(store.dashboard(1, 1).evidence.length, 2)
})

const reportingSite = 'https://site.example.org/shop/'
const currentPeriod = { days: 7, end: '2024-03-03', authorized: true, compare: true }
const googleEnv = { SITEFOLD_GOOGLE_CLIENT_ID: 'test-client', SITEFOLD_GOOGLE_CLIENT_SECRET: 'test-only' }

async function dailyEnv(t: TestContext) {
  const folder = await mkdtemp(resolve(tmpdir(), 'sitefold-daily-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  const key = resolve(folder, 'key.json')
  await writeFile(key, JSON.stringify(randomBytes(32).toString('hex')), { mode: 0o600 })
  return { ...googleEnv, SITEFOLD_SYNC_KEY_FILE: key, SITEFOLD_BING_CLIENT_ID: 'fixture', SITEFOLD_BING_CLIENT_SECRET: 'fixture' }
}

test('daily search is opt-in, owner-only, persists after sign-out, rotates grants and compares confirmed indexing', async t => {
  const env = await dailyEnv(t)
  const endpoint = 'workspaces/1/sites/1/daily'
  const property = 'sc-domain:example.org'
  const approval = { source: 'search', target: property, inspections: 10, authorized: true }
  const first = randomUUID(), second = randomUUID()
  let grants = 0, inspections = 0, searches = 0
  const { signup, request, store, runtime } = await local(t, env, async (input, options) => {
    const url = String(input)
    assert.equal(options?.redirect, 'error')
    if (url === 'https://oauth2.googleapis.com/token') {
      const form = new URLSearchParams(String(options?.body))
      if (form.get('code')) {
        assert.ok(form.get('code_verifier'))
        return Response.json({ access_token: 'initial', refresh_token: first, scope: searchScope })
      }
      assert.equal(form.get('refresh_token'), grants ? second : first)
      grants++
      return Response.json({ access_token: 'once', refresh_token: second, token_type: 'Bearer', scope: searchScope })
    }
    assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer once')
    if (url.endsWith('/searchAnalytics/query')) {
      searches++
      if (grants === 2) return Response.json({ responseAggregationType: 'byPage', rows: [] })
      return Response.json({ responseAggregationType: 'byPage', rows: [{ keys: [exampleUrl], clicks: 20 - searches, impressions: 40 }] })
    }
    if (url.endsWith('index:inspect')) {
      inspections++
      assert.equal(JSON.parse(String(options?.body)).inspectionUrl, exampleUrl)
      return Response.json({ inspectionResult: { indexStatusResult: { verdict: grants === 1 ? 'PASS' : 'NEUTRAL' } } })
    }
    assert.equal(url, 'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(property))
    return Response.json({ siteUrl: property, permissionLevel: 'siteOwner' })
  })
  const owner = await signup('owner'), editor = await signup('editor')
  store.settings(1, 'Studio', 'Studio', '')
  store.setMember(1, 'Studio', 'editor', 'editor')
  store.complete(store.reserve(1, exampleUrl, 1, false).id, await fixtureAudit(exampleUrl, 1))
  runtime.tick()
  await runtime.idle()
  assert.equal(grants, 0)
  for (const body of [undefined, approval]) assert.equal((await request(endpoint, editor, body)).status, 403)
  for (const invalid of [{ authorized: false }, { inspections: 2001 }, { target: 'sc-domain:other.org' },
    { source: 'business' }, { source: 'seo' }, { source: 'ga4' }, { url: peerUrl }]) {
    assert.equal((await request(endpoint, owner, { ...approval, ...invalid })).status, 400)
  }
  const sign = new URL((await (await request(endpoint, owner, approval)).json()).url)
  assert.equal(sign.searchParams.get('access_type'), 'offline')
  assert.equal(sign.searchParams.get('scope'), searchScope)
  const callback = `google/callback?state=${sign.searchParams.get('state')}&code=offline`
  assert.match((await request(callback, editor)).headers.get('location')!, /expired/)
  assert.equal((await request(callback, owner)).headers.get('location'), '/#1/connections/1')
  assert.match((await request(callback, owner)).headers.get('location')!, /expired/)
  await runtime.idle()
  const state = await (await request(endpoint, owner)).json() as DailyStatus[]
  assert.equal(state[0]?.error, null)
  assert.match(state[0]?.summary ?? '', /clicuri pierdute/)
  assert.equal(state[0]?.indexId, 1)
  assert.equal((await request(endpoint, owner, approval)).status, 409)
  const saved = store.db.prepare('SELECT * FROM daily_sources').get()!
  const file = resolve(env.SITEFOLD_SYNC_KEY_FILE, '..', `${saved.grantId}.json`)
  for (const data of [JSON.stringify(saved), JSON.stringify(state), await readFile(file, 'utf8')]) {
    assert.ok(!data.includes(first) && !data.includes(second))
  }
  assert.equal((await request('logout', owner, {})).status, 200)
  runtime.tick()
  await runtime.idle()
  assert.equal(grants, 1)
  store.db.prepare('UPDATE daily_sources SET nextRun=? WHERE siteId=1').run('2020-01-01')
  runtime.tick()
  runtime.tick()
  await runtime.idle()
  assert.deepEqual([grants, inspections], [2, 2])
  const updated = store.db.prepare('SELECT * FROM daily_sources').get()!
  assert.match(String(updated.summary), /pierderi de indexare/)
  assert.match(String(updated.error), /empty or incompatible/)
  assert.equal(updated.evidenceId, null)
  assert.equal(store.dashboard(1, 1).evidence.length, 1)
  assert.equal((await request(endpoint + '/stop', editor, { source: 'search' })).status, 403)
  store.archive(1, 1)
  store.addSite(1, exampleUrl)
  assert.equal(store.db.prepare('SELECT 1 FROM daily_sources').get(), undefined)
})

test('daily GA4 accepts only a unique exact stream, Bing reads only the saved root and disconnect discards in-flight data', async t => {
  const env = await dailyEnv(t)
  let ambiguous = true, analytics = 0, bingReads = 0
  let release!: () => void, started!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  const busy = new Promise<void>(resolve => { started = resolve })
  const { request, signup, store, runtime } = await local(t, env, async (input, options) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/token')) {
      const fields = new URLSearchParams(String(options?.body))
      const scope = url.hostname === 'www.bing.com' ? 'webmaster.read' : analyticsScope
      return Response.json({ access_token: 'short', token_type: 'bearer', scope,
        ...(fields.get('code') && { refresh_token: randomUUID() }) })
    }
    if (url.pathname.endsWith('/accountSummaries')) return Response.json({
      accountSummaries: [{ propertySummaries: [{ property: 'properties/11' }, { property: 'properties/22' }] }],
    })
    if (url.pathname.endsWith('/dataStreams')) return Response.json({ dataStreams: [{ webStreamData: {
      defaultUri: ambiguous || url.pathname.includes('/22/') ? reportingSite : 'https://other.example.org/',
    } }] })
    if (url.hostname === 'www.bing.com') {
      assert.equal(url.searchParams.get('siteUrl'), new URL(reportingSite).origin + '/')
      bingReads++
      started()
      await wait
      return Response.json({ d: [{ Date: `${latestGoogleEnd()}T00:00:00Z`, Clicks: 3, Impressions: 25 }] })
    }
    assert.equal(url.pathname, '/v1beta/properties/22:batchRunReports')
    const reply = acquisitionReply(analytics++ === 1)
    reply.reports[3]!.rows[0]!.dimensionValues[1]!.value = offsetDay(latestGoogleEnd(), analytics === 1 ? 0 : -7).replaceAll('-', '')
    return Response.json(reply)
  })
  const owner = await signup('owner')
  store.addSite(1, reportingSite)
  const path = 'workspaces/1/sites/1/daily'
  async function connect(source: string) {
    const auth = new URL((await (await request(path, owner, { source, authorized: true })).json()).url)
    const callback = `${source === 'ga4' ? 'google' : 'bing'}/callback?state=${auth.searchParams.get('state')}&code=offline`
    return decodeURIComponent((await request(callback, owner)).headers.get('location')!)
  }
  assert.match(await connect('ga4'), /ID-ul numeric GA4/)
  assert.equal(analytics, 0)
  ambiguous = false
  assert.equal(await connect('ga4'), '/#1/connections/1')
  await runtime.idle()
  assert.equal(analytics, 2)
  assert.equal(store.dashboard(1, 1).evidence[0]?.kind, 'traffic')
  assert.equal(await connect('bing'), '/#1/connections/1')
  await busy
  try {
    assert.equal((await request(path + '/stop', owner, { source: 'bing' })).status, 200)
  } finally { release() }
  await runtime.idle()
  assert.equal(bingReads, 1)
  assert.equal(store.dashboard(1, 1).evidence.length, 1)
  assert.equal((await request('workspaces/1/sites/1/archive', owner, {})).status, 200)
  assert.equal(store.db.prepare('SELECT 1 FROM daily_sources').get(), undefined)
  assert.deepEqual(await readdir(resolve(env.SITEFOLD_SYNC_KEY_FILE, '..')), ['key.json'])
})

test('archiving during daily OAuth prevents a late grant even if the website is reactivated', async t => {
  const env = await dailyEnv(t)
  let release!: () => void, started!: () => void
  const wait = new Promise<void>(resolve => { release = resolve })
  const busy = new Promise<void>(resolve => { started = resolve })
  const { request, signup, store } = await local(t, env, async () => {
    started()
    await wait
    return Response.json({ access_token: 'short', refresh_token: randomUUID(), scope: searchScope })
  })
  const owner = await signup('owner')
  store.addSite(1, exampleUrl)
  const site = 'workspaces/1/sites/1'
  const sign = new URL((await (await request(site + '/daily', owner, {
    source: 'search', target: 'sc-domain:example.org', authorized: true,
  })).json()).url)
  const callback = request(`google/callback?state=${sign.searchParams.get('state')}&code=offline`, owner)
  await busy
  try {
    assert.equal((await request(site + '/archive', owner, {})).status, 200)
    store.addSite(1, exampleUrl)
  } finally { release() }
  assert.match(decodeURIComponent((await callback).headers.get('location')!), /anulată/)
  assert.equal(store.db.prepare('SELECT 1 FROM daily_sources').get(), undefined)
  assert.deepEqual(await readdir(resolve(env.SITEFOLD_SYNC_KEY_FILE, '..')), ['key.json'])
})

test('mobile owner opts into daily speed checks separately, sees real gaps and can stop them', async t => {
  let reads = 0
  const { origin, signup, store } = await local(t, { SITEFOLD_CRUX_API_KEY: 'fixture' }, async input => {
    assert.equal(new URL(String(input)).hostname, 'chromeuxreport.googleapis.com')
    reads++
    return new Response(null, { status: 404 })
  })
  const owner = await signup('daily-owner')
  store.addSite(1, reportingSite)
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 800 } })
    const errors: string[] = []
    await offlineOAuth(page, origin, errors, owner)
    await page.goto(origin + '/#1/connections/1')
    await page.getByText('Nicio sursă activă.').waitFor()
    const picker = page.getByRole('combobox', { name: 'Sursa de date' })
    await picker.selectOption('crux')
    assert.equal(reads, 0)
    await page.getByLabel(/Autorizez citirea zilnică/).check()
    await page.getByRole('button', { name: 'Activează colectarea zilnică' }).click()
    await page.getByText('CrUX: no public field record for this URL.', { exact: true }).waitFor()
    assert.equal(reads, 1)
    assert.equal(store.dashboard(1, 1).evidence.length, 0)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.getByRole('button', { name: 'Oprește colectarea zilnică' }).click()
    await page.getByText('Nicio sursă activă.').waitFor()
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

const seoKeys = { login: 'fixture-login', password: 'fixture-password', maxCostUsd: .018 }
const seoPath = 'workspaces/1/sites/1/dataforseo'
const keywords = { kind: 'keywords', market: 'RO' }
function keywordReply() {
  const geo = { location_code: 2642, language_code: 'ro' }
  const data = { ...geo, target: 'site.example.org' }
  function row(keyword: string, url: string, rank_group: number, search_volume: number | null) {
    return {
      keyword_data: { ...geo, keyword, keyword_info: { search_volume }, keyword_properties: { keyword_difficulty: 0 } },
      ranked_serp_element: { is_lost: false, last_updated_time: '2026-02-10 12:00:00 +00:00',
        serp_item: { type: 'organic', url, rank_group, title: 'omit' } },
    }
  }
  const result = { ...data, se_type: 'google', total_count: 80, items_count: 3,
    items: [row('SynthETic Topic', reportingSite, 9, 200), row('Fixture', reportingSite + 'new', 2, 0),
      row('omit@omit', reportingSite + '?omit', 30, null)] }
  const task = { status_code: 20000, data, cost: .01236, status_message: 'omit', result_count: 1, result: [result],
    path: ['v3', 'dataforseo_labs', 'google', 'ranked_keywords', 'live'] }
  return { status_code: 20000, tasks_count: 1, tasks_error: 0, cost: task.cost, tasks: [task] }
}

test('DataForSEO quotes isolate credentials and require one matching owner, project, ceiling and approval', async t => {
  const root = await mkdtemp(resolve(tmpdir(), 'sitefold-paid-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const config = resolve(root, 'bindings.json')
  const db = new Store(':memory:')
  await writeFile(config, JSON.stringify([{ ...seoKeys, workspace: 1, instance: db.windowsInstance() },
    { ...seoKeys, workspace: 2, instance: 'cc'.repeat(12) }]), { mode: 0o600 })
  let calls = 0
  const { request, store, signup } = await local(t, { SITEFOLD_DATAFORSEO_CONFIG: config }, async (url, init) => {
    calls++
    assert.equal(String(url), 'https://api.dataforseo.com/v3/dataforseo_labs/google/ranked_keywords/live')
    assert.equal(new Headers(init?.headers).get('Authorization'), `Basic ${Buffer.from('fixture-login:fixture-password').toString('base64')}`)
    assert.deepEqual(JSON.parse(String(init?.body)), [{ target: 'site.example.org', location_code: 2642, language_code: 'ro',
      limit: 50, item_types: ['organic'], historical_serp_mode: 'live', order_by: ['keyword_data.keyword_info.search_volume,desc'] }])
    return Response.json(keywordReply())
  }, undefined, db, async () => assert.fail('Operator configuration must not be replaced'))
  const owner = await signup('seo-owner'), other = await signup('other')
  store.settings(1, 'Studio', 'Studio', '')
  store.addSite(1, reportingSite)
  store.addSite(1, 'https://site.example.org/')
  store.addSite(1, retired[0])
  store.addSite(2, reportingSite)
  const team = await (await request('workspaces/1', owner)).json()
  assert.equal(team.seoSetup.maxCostUsd, .018)
  assert.equal(team.seoSetup.windows, false)
  assert.equal((await request('workspaces/1/connections/dataforseo', owner, {})).status, 409)
  assert.doesNotMatch(JSON.stringify(team), /fixture|bindings\.json/)
  const preview = `${seoPath}/quote`
  const approve = async () => {
    const { state, estimateUsd } = await (await request(preview, owner, keywords)).json()
    assert.match(state, /^[0-9a-f]{64}$/)
    return { state, estimateUsd, authorized: true }
  }
  assert.equal((await request(preview, '', keywords)).status, 401)
  assert.equal((await request(preview, other, keywords)).status, 404)
  assert.equal((await request(preview, owner, keywords, 'https://other.example.org')).status, 403)
  assert.equal((await request('workspaces/1/sites/3/dataforseo/quote', owner, keywords)).status, 404)
  assert.equal((await request('workspaces/1/sites/1/evidence', owner, { kind: 'seo' })).status, 400)
  const unbound = 'workspaces/2/sites/4/dataforseo'
  assert.deepEqual(await (await request(`${unbound}/quote`, other, keywords)).json(),
    { target: 'site.example.org', estimateUsd: .018, maxCostUsd: null, state: null })
  assert.equal((await request(unbound, other, await approve())).status, 409)
  for (const role of ['viewer', 'editor'] as const) {
    store.setMember(1, 'Studio', 'other', role)
    assert.equal((await (await request('workspaces/1', other)).json()).seoSetup, undefined)
    assert.equal((await request('workspaces/1/connections/dataforseo', other, {})).status, 403)
    assert.equal((await request(preview, other, keywords)).status, 403)
    assert.equal((await request(seoPath, other, await approve())).status, 403)
  }
  const serp = { kind: 'serp', market: 'RO', engine: 'google', device: 'desktop', term: 'fixture' }
  for (const invalid of [{ ...keywords, limit: 500 }, { ...keywords, target: 'other.example.org' }, { ...keywords, market: 'unknown' },
    { ...keywords, include_clickstream_data: true }, { kind: 'backlinks', market: 'RO' }, { kind: 'ai', platform: 'chat_gpt', market: 'RO' },
    { ...serp, engine: 'yahoo' }, { ...serp, term: 'site:fixture' }, { ...serp, term: 'site%3Afixture' }]) {
    assert.equal((await request(preview, owner, invalid)).status, 400)
  }
  const old = await approve()
  const blocked = await (await request(preview, owner, { kind: 'backlinks' })).json()
  assert.deepEqual([blocked.estimateUsd, blocked.state], [.024036, null])
  assert.equal((await request(seoPath, owner, old)).status, 400)
  const wrongSite = await approve()
  assert.equal((await request('workspaces/1/sites/2/dataforseo', owner, wrongSite)).status, 409)
  assert.equal((await request(seoPath, owner, wrongSite)).status, 400)
  const expired = await approve()
  const deadline = Date.now() + 600_001
  const clock = t.mock.method(Date, 'now', () => deadline)
  assert.equal((await request(seoPath, owner, expired)).status, 400)
  clock.mock.restore()
  const body = await approve()
  assert.equal((await request(seoPath, owner, { ...body, estimateUsd: .001 })).status, 409)
  const valid = await approve()
  assert.equal((await request(seoPath, owner, { ...valid, authorized: false })).status, 400)
  assert.equal((await request(seoPath, owner, { ...valid, kind: 'ai' })).status, 400)
  assert.equal(calls, 0)
  const attempts = await Promise.all([request(seoPath, owner, valid), request(seoPath, owner, valid)])
  assert.deepEqual(attempts.map(a => a.status).sort(), [201, 400])
  const receipt = await attempts.find(a => a.ok)!.json()
  assert.deepEqual(receipt.hints, [{ label: 'synthetic topic', page: reportingSite },
    { label: 'fixture', page: reportingSite + 'new' }, { label: null, page: null }])
  const saved = await (await request('workspaces/1/evidence/1', other)).json()
  assert.deepEqual(saved.result.rows.map((r: { rank: number; page: string | null; volume: number | null }) => [r.rank, r.page, r.volume]),
    [[9, reportingSite, 200], [2, null, 0], [30, null, null]])
  assert.deepEqual([saved.kind, saved.result.total, saved.result.costUsd], ['seo', 80, .01236])
  assert.deepEqual([saved.result.rows[0].difficulty, saved.result.rows[0].updated], [0, '2026-02-10T12:00:00Z'])
  assert.doesNotMatch(JSON.stringify(saved), /synthetic|fixture|omit|hints|\/new|Authorization|keyword_data|password/i)
  assert.equal((await request('workspaces/2/evidence/1', other)).status, 404)
  const beforeArchive = await approve()
  assert.equal((await request('workspaces/1/sites/1/archive', owner, {})).status, 200)
  assert.equal((await request(seoPath, owner, beforeArchive)).status, 404)
  assert.equal(calls, 1)
})

test('DataForSEO keeps previews session-specific and allows only one request in flight per workspace', async t => {
  let calls = 0
  let duringRequest: () => Promise<void>
  const { request, store } = await local(t, {}, async () => {
    assert.equal(++calls, 1)
    await duringRequest()
    const data = keywordReply()
    data.tasks[0]!.result[0]!.items[1]!.ranked_serp_element.serp_item.url = reportingSite + 'path%2F123456'
    return Response.json(data)
  }, undefined, undefined, async () => seoKeys)
  const password = randomUUID()
  const signIn = async (create: boolean) => {
    const response = await request('session', '', { name: 'research', create, password })
    assert.ok(response.ok)
    return response.headers.get('set-cookie')!.split(';')[0]!
  }
  const first = await signIn(true), second = await signIn(false)
  store.addSite(1, reportingSite)
  const settings = 'workspaces/1/connections/dataforseo'
  await request(settings, first, {})
  async function approve(session: string) {
    const { state, estimateUsd } = await (await request(`${seoPath}/quote`, session, keywords)).json()
    return { state, estimateUsd, authorized: true }
  }
  const a = await approve(first), b = await approve(second)
  assert.equal((await request(seoPath, second, a)).status, 400)
  duringRequest = async () => {
    assert.equal((await request(seoPath, second, b)).status, 409)
    assert.equal((await request(`${seoPath}/quote`, second, keywords)).status, 409)
  }
  const response = await request(seoPath, first, a)
  assert.equal(response.status, 201)
  assert.equal((await response.json()).hints[1].page, null)
  assert.equal((await request(seoPath, second, b)).status, 400)
  assert.equal(calls, 1)
  assert.equal(store.dashboard(1, 1).evidence.length, 1)
})

test('DataForSEO consumes failed grants, never retries, and discards a response when the owner signs out', async t => {
  let mode = 'limit', calls = 0, connected = true
  const { request, signup, store } = await local(t, {}, async () => {
    calls++
    const reply = keywordReply()
    if (mode === 'limit') {
      reply.tasks_error = 1
      reply.tasks[0]!.status_code = 40203
    }
    if (mode === 'access') reply.status_code = 40100
    if (mode === 'timeout') throw new DOMException('omit', 'TimeoutError')
    if (mode === 'network') throw new TypeError('omit')
    if (mode === 'http') return new Response('omit', { status: 401 })
    if (mode === 'invalid') return new Response('omit')
    if (mode === 'large') return new Response(new Uint8Array(4 * 1024 * 1024 + 1))
    if (mode === 'endpoint') reply.tasks[0]!.path[2] = 'other'
    if (mode === 'count') reply.tasks[0]!.result[0]!.items_count = 50
    if (mode === 'site') reply.tasks[0]!.result[0]!.target = 'other.example.org'
    if (mode === 'price') reply.cost = -1
    if (mode === 'session') await request('logout', owner, {})
    return Response.json(reply)
  }, undefined, undefined, async () => connected ? seoKeys : null)
  const owner = await signup('owner')
  store.addSite(1, reportingSite)
  const settings = 'workspaces/1/connections/dataforseo'
  const approve = async () => {
    const { state, estimateUsd } = await (await request(`${seoPath}/quote`, owner, keywords)).json()
    return { state, estimateUsd, authorized: true }
  }
  assert.equal((await approve()).state, null)
  assert.equal((await request(settings, owner, { password: 'not-accepted' })).status, 400)
  assert.deepEqual(await (await request(settings, owner, {})).json(), { loaded: true })
  const stale = await approve()
  connected = false
  assert.deepEqual(await (await request(settings, owner, {})).json(), { loaded: false })
  connected = true
  await request(settings, owner, {})
  assert.equal((await request(seoPath, owner, stale)).status, 400)
  assert.equal(calls, 0)
  for (mode of ['limit', 'access', 'timeout', 'network', 'http', 'invalid', 'large', 'endpoint', 'count', 'site', 'price', 'session']) {
    const body = await approve()
    const before: number = calls
    const response = await request(seoPath, owner, body)
    const error = (await response.json()).error
    assert.equal(response.status, mode === 'session' ? 401 : 502)
    assert.doesNotMatch(error, /omit|fixture|example\.org/)
    if (mode === 'limit') assert.match(error, /40203.*Daily spending limit/)
    if (mode === 'access') assert.match(error, /40100/)
    if (mode === 'timeout') assert.match(error, /timed out/)
    if (mode === 'large') assert.match(error, /exceeded/)
    assert.equal((await request(seoPath, owner, body)).status, mode === 'session' ? 401 : 400)
    assert.equal(calls, before + 1)
  }
  assert.deepEqual(store.dashboard(1, 1).evidence, [])
})

test('traffic imports bind to an active real site and restrict creation to owners, not team readers', async t => {
  const calls: string[] = []
  const { request, signup, store } = await local(t, googleEnv, async () => {
    calls.push('unexpected')
    throw new Error('A CSV needs no external services.')
  })
  const owner = await signup('owner'), other = await signup('other')
  store.settings(1, 'Team', 'Studio', '')
  store.addSite(1, reportingSite)
  store.addSite(1, retired[0])
  const body = { ...currentPeriod, source: 'crm', csv: 'metric,current,previous\nleads,10,4\ncalls,0,', timeZone: 'UTC' }
  const path = 'workspaces/1/sites/1'
  const save = `${path}/traffic`
  assert.equal((await request(save, other, body)).status, 404)
  assert.equal((await request(save, owner, body, 'https://other.example.org')).status, 403)
  assert.equal((await request('workspaces/1/sites/2/traffic', owner, body)).status, 404)
  assert.equal((await request(`${path}/evidence`, owner, { kind: 'traffic', ...body })).status, 400)
  for (const change of [
    { source: 'business' }, { source: 'ga4' }, { compare: false }, { timeZone: 'Unknown/Zone' }, { authorized: false },
    { days: 30 }, { end: '2024-02-30' }, { end: '2999-01-01' }, { csv: 'metric,current,previous\nleads,=12,4' },
  ]) assert.equal((await request(save, owner, { ...body, ...change })).status, 400)
  assert.equal(store.dashboard(1, 1).evidence.length, 0)
  assert.equal((await request(save, owner, body)).status, 201)
  assert.equal((await request('workspaces/2/evidence/1', other)).status, 404)
  for (const role of ['editor', 'viewer'] as const) {
    store.setMember(1, 'Studio', 'other', role)
    assert.equal((await (await request('workspaces/1', other)).json()).trafficSetup, undefined)
    for (const target of [save, `${path}/bing`, `${path}/firebase`, `${path}/google`]) {
      assert.equal((await request(target, other, body)).status, 403)
    }
    const shared = await (await request('workspaces/1/evidence/1', other)).json()
    assert.deepEqual(shared.result.current.metrics, { leads: 10, calls: 0 })
    assert.doesNotMatch(JSON.stringify(shared), /metric,current/)
  }
  store.archive(1, 1)
  assert.equal((await request(save, owner, body)).status, 404)
  assert.equal(store.dashboard(1, 1).evidence.length, 1)
  assert.deepEqual(calls, [])
})

function acquisitionReply(prior: boolean) {
  const host = 'site.example.org'
  function report(dimensions: string[], metrics: string[], rows: [string[], number[]][]) {
    return {
      metadata: { timeZone: 'Europe/Bucharest', subjectToThresholding: true }, rowCount: rows.length,
      dimensionHeaders: ['hostName', ...dimensions].map(name => ({ name })), metricHeaders: metrics.map(name => ({ name })),
      rows: rows.map(([keys, values]) => ({
        dimensionValues: [host, ...keys].map(value => ({ value })), metricValues: values.map(value => ({ value: String(value) })),
      })),
    }
  }
  return { reports: [
    report([], ['sessions', 'activeUsers', 'engagedSessions', 'screenPageViews', 'eventCount', 'keyEvents', 'sessionKeyEventRate'],
      [[[], [prior ? 50 : 100, 40, 22, 120, 300, 15.5, prior ? .1 : .07]]]),
    report(['sessionSource', 'sessionDefaultChannelGroup'], ['sessions', 'engagedSessions', 'keyEvents'], [
      [['yahoo', 'Organic Search'], [12, 3, 2]], [['chatgpt.com', 'Referral'], [prior ? 3 : 8, 1, 1.5]],
      [['chat.openai.com', 'Referral'], [2, 1, .5]], [['chatgpt.com.unclassified.test', 'Referral'], [2, 1, 0]],
      [['unknown-source', 'unrecognized-channel'], [1, 0, 0]], [['facebook', 'Paid Social'], [4, 3, 2]],
    ]),
    report(['eventName'], ['eventCount', 'keyEvents'], prior ? [[['generate_lead'], [3, 3]]] :
      [[['click'], [14, 0]], [['form_submit'], [6, 0]], [['generate_lead'], [4, 4]]]),
    report(['date'], ['sessions', 'screenPageViews', 'keyEvents'], [[[prior ? '20240222' : '20240229'], [15, 50, 3]]]),
    report(['deviceCategory'], ['sessions', 'engagedSessions', 'keyEvents'], [[['mobile'], [22, 15, 3]]]),
  ] }
}

function businessReply() {
  return { multiDailyMetricTimeSeries: [{ dailyMetricTimeSeries: [
    { dailyMetric: 'WEBSITE_CLICKS', timeSeries: { datedValues: [
      { date: { year: 2024, month: 2, day: 29 }, value: '12' }, { date: { year: 2024, month: 3, day: 1 } },
    ] } },
    { dailyMetric: 'CALL_CLICKS', timeSeries: { datedValues: [{ date: { year: 2024, month: 2, day: 29 }, value: '5' }] } },
  ] }] }
}

test('GA4 reporting uses consecutive exact-host windows and stores only normalized sources, events and provider rates', async t => {
  const periods: string[] = []
  let invalid = ''
  const { request, signup, store } = await local(t, googleEnv, async (input, options) => {
    if (String(input) === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'fixture', scope: analyticsScope })
    assert.equal(String(input), 'https://analyticsdata.googleapis.com/v1beta/properties/123456:batchRunReports')
    assert.equal(options?.redirect, 'error')
    const { requests } = JSON.parse(String(options?.body))
    assert.equal(requests.length, 5)
    assert.doesNotMatch(String(options?.body), /pageLocation|userId|campaignName|linkUrl/i)
    const dates = requests[0].dateRanges[0]
    periods.push(`${dates.startDate} to ${dates.endDate}`)
    for (const r of requests) {
      assert.deepEqual(r.dateRanges, [dates])
      assert.deepEqual((r.dimensionFilter.andGroup?.expressions[0] ?? r.dimensionFilter).filter, {
        fieldName: 'hostName', stringFilter: { matchType: 'EXACT', value: 'site.example.org', caseSensitive: true },
      })
    }
    assert.ok(requests[2].dimensionFilter.andGroup.expressions[1].filter.inListFilter.values.includes('click'))
    const data = acquisitionReply(dates.endDate !== currentPeriod.end)
    if (invalid === 'host') data.reports[3]!.rows[0]!.dimensionValues[0]!.value = 'another.example.org'
    if (invalid === 'zone' && dates.endDate !== currentPeriod.end) data.reports[1]!.metadata.timeZone = 'UTC'
    if (invalid === 'event') data.reports[2]!.rows[0]!.dimensionValues[1]!.value = 'not_requested'
    if (invalid === 'limit') data.reports[1]!.rowCount = 10000
    if (invalid === 'date') data.reports[3]!.rows[0]!.dimensionValues[1]!.value = '20240230'
    if (invalid === 'header') data.reports[0]!.metricHeaders.reverse()
    return Response.json(data)
  })
  const owner = await signup('owner')
  store.addSite(1, reportingSite)
  const url = 'workspaces/1/sites/1/google'
  const data = { ...currentPeriod, kind: 'acquisition', propertyId: '123456' }
  assert.equal((await request(url, owner, { ...data, authorized: false })).status, 400)
  async function collect() {
    const auth = new URL((await (await request(url, owner, data)).json()).url)
    assert.equal(auth.searchParams.get('scope'), analyticsScope)
    assert.doesNotMatch(auth.href, /123456|example\.org/)
    return decodeURIComponent((await request(`google/callback?code=test&state=${auth.searchParams.get('state')}`, owner)).headers.get('location')!)
  }
  assert.equal(await collect(), '/#1/evidence/1')
  assert.deepEqual(periods, ['2024-02-26 to 2024-03-03', '2024-02-19 to 2024-02-25'])
  const saved = store.evidence(1, 1)
  assert.equal(saved.kind, 'traffic')
  assert.equal(saved.result.provider, 'ga4')
  assert.equal(saved.result.current.metrics.clickEvents, 14)
  assert.equal(saved.result.prior?.metrics.clickEvents, undefined)
  assert.equal(saved.result.current.metrics.sessionKeyEventRate, .07)
  assert.equal(saved.result.current.metrics.keyEvents, 15.5)
  assert.equal(saved.result.current.rows.find(row => row.label === 'ChatGPT')?.metrics.sessions, 10)
  assert.equal(saved.result.current.rows.find(row => row.label === 'Yahoo')?.metrics.keyEvents, 2)
  assert.ok(saved.result.warnings.some(w => w.includes('thresholds')))
  assert.doesNotMatch(JSON.stringify(saved), /unclassified|unrecognized|unknown-source|chatgpt\.com|123456|fixture/)
  for (invalid of ['host', 'zone', 'limit', 'date', 'header', 'event']) assert.match(await collect(), /^\/#error/)
  assert.equal(store.dashboard(1, 1).evidence.length, 1)
})

test('Business Profile requires explicit manage consent, matching website and owner-only one-time display, never saved evidence', async t => {
  let hostname = 'other.example.org'
  let reads = 0, scope = analyticsScope
  const { request, signup, store } = await local(t, googleEnv, async (input, options) => {
    const target = new URL(String(input))
    if (target.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'fixture', scope })
    assert.equal(options?.method ?? 'GET', 'GET')
    assert.equal(options?.body, undefined)
    assert.equal(options?.redirect, 'error')
    if (target.hostname === 'mybusinessbusinessinformation.googleapis.com') {
      assert.equal(target.href, 'https://mybusinessbusinessinformation.googleapis.com/v1/locations/123456?readMask=name,websiteUri')
      return Response.json({ name: 'locations/123456', websiteUri: `https://${hostname}/?utm_source=omit` })
    }
    assert.equal(target.hostname, 'businessprofileperformance.googleapis.com')
    assert.equal(target.pathname, '/v1/locations/123456:fetchMultiDailyMetricsTimeSeries')
    assert.equal(target.searchParams.get('dailyRange.startDate.day'), '26')
    assert.equal(target.searchParams.get('dailyRange.endDate.month'), '3')
    assert.ok(target.searchParams.getAll('dailyMetrics').includes('CALL_CLICKS'))
    reads++
    const data = businessReply()
    if (reads === 1) data.multiDailyMetricTimeSeries[0]!.dailyMetricTimeSeries[0]!.timeSeries.datedValues[0]!.date.day = 30
    return Response.json(data)
  })
  const owner = await signup('owner'), other = await signup('other')
  store.settings(1, 'Team', 'Studio', '')
  store.setMember(1, 'Studio', 'other', 'editor')
  store.addSite(1, reportingSite)
  store.addSite(1, 'https://site.example.org/')
  const path = 'workspaces/1/sites/1/google'
  const body = { kind: 'business', locationId: '123456', authorized: true, days: 7, end: currentPeriod.end, manageConsent: true }
  assert.equal((await request(path, other, body)).status, 403)
  for (const change of [{ manageConsent: false }, { authorized: false }, { locationId: '../other' }, { compare: true }]) {
    assert.equal((await request(path, owner, { ...body, ...change })).status, 400)
  }
  async function open() {
    const url = new URL((await (await request(path, owner, body)).json()).url)
    assert.equal(url.searchParams.get('prompt'), 'consent')
    assert.equal(url.searchParams.get('scope'), businessScope)
    assert.doesNotMatch(url.href, /123456|example\.org/)
    return decodeURIComponent((await request(`google/callback?state=${url.searchParams.get('state')}&code=test`, owner)).headers.get('location')!)
  }
  assert.match(await open(), /did not grant/)
  scope = businessScope
  assert.match(await open(), /hostname/)
  assert.equal(reads, 0)
  hostname = 'site.example.org'
  assert.match(await open(), /unexpected or repeated/i)
  const route = await open()
  assert.match(route, /^\/#1\/traffic\/1\/profile\//)
  const preview = `workspaces/1/sites/1/business-preview/${route.split('/').at(-1)}`
  assert.equal((await request(preview, other)).status, 403)
  assert.equal((await request(preview.replace('sites/1', 'sites/2'), owner)).status, 404)
  const summary = await (await request(preview, owner)).json()
  assert.deepEqual(summary.rows[3], { date: '2024-02-29', metrics: { WEBSITE_CLICKS: 12, CALL_CLICKS: 5 } })
  assert.deepEqual(summary.rows[4].metrics, { WEBSITE_CLICKS: 0 })
  assert.deepEqual(summary.rows[5].metrics, {})
  assert.doesNotMatch(JSON.stringify(summary), /omit|fixture|123456/)
  assert.equal((await request(preview, owner)).status, 404)
  const unopened = `workspaces/1/sites/1/business-preview/${(await open()).split('/').at(-1)}`
  const afterExpiry = Date.now() + 61_000
  t.mock.method(Date, 'now', () => afterExpiry)
  assert.equal((await request(unopened, owner)).status, 404)
  assert.deepEqual(store.dashboard(1, 1).evidence, [])
})

test('Bing read OAuth consumes state once, filters all-vertical dates and marks partial comparisons', async t => {
  let reads = 0
  const { request, store, signup, origin } = await local(t, {
    SITEFOLD_BING_CLIENT_ID: 'client', SITEFOLD_BING_CLIENT_SECRET: 'hidden-setting',
  }, async (input, options) => {
    const target = new URL(String(input))
    assert.equal(target.origin, 'https://www.bing.com')
    assert.equal(options?.redirect, 'error')
    if (target.pathname === '/webmasters/oauth/token') {
      assert.equal(options.method, 'POST')
      const fields = new URLSearchParams(String(options.body))
      assert.equal(fields.get('client_secret'), 'hidden-setting')
      assert.equal(fields.get('redirect_uri'), origin + '/api/bing/callback')
      return Response.json({ access_token: 'fixture', refresh_token: 'discard', token_type: 'Bearer' })
    }
    assert.equal(options.method, 'GET')
    assert.equal(new Headers(options.headers).get('authorization'), 'Bearer fixture')
    assert.equal(target.pathname, '/webmaster/api.svc/json/GetRankAndTrafficStats')
    assert.deepEqual([...target.searchParams], [['siteUrl', 'https://site.example.org/']])
    reads++
    return Response.json({ d: [
      { Date: `/Date(${Date.parse('2024-02-25T22:00:00Z')}+0200)/`, Clicks: 3, Impressions: 20 },
      { Date: '2024-02-27T00:00:00Z', Clicks: 0, Impressions: 10 },
      { Date: '2024-02-25T00:00:00Z', Clicks: 0, Impressions: 0 },
      { Date: '2024-03-04T00:00:00Z', Clicks: 999, Impressions: 999 },
    ] })
  })
  const owner = await signup('owner'), other = await signup('other')
  store.addSite(1, reportingSite)
  const start = 'workspaces/1/sites/1/bing'
  assert.equal((await request(start, owner, { ...currentPeriod, siteUrl: reportingSite })).status, 400)
  const denied = new URL((await (await request(start, owner, currentPeriod)).json()).url)
  const cancel = `bing/callback?state=${denied.searchParams.get('state')}&error=access_denied`
  assert.match((await request(cancel, owner)).headers.get('location')!, /denied/)
  assert.match((await request(cancel, owner)).headers.get('location')!, /expired/)
  const auth = new URL((await (await request(start, owner, currentPeriod)).json()).url)
  assert.equal(auth.searchParams.get('scope'), 'webmaster.read')
  assert.doesNotMatch(auth.href, /hidden-setting|site\.example/)
  const callback = `bing/callback?state=${auth.searchParams.get('state')}&code=offline`
  assert.match((await request(callback, other)).headers.get('location')!, /expired/)
  assert.match((await request('bing/callback?code=offline', owner)).headers.get('location')!, /expired/)
  assert.equal(reads, 0)
  assert.equal((await request(callback, owner)).headers.get('location'), '/#1/evidence/1')
  assert.match((await request(callback, owner)).headers.get('location')!, /expired/)
  assert.equal(reads, 1)
  const data = store.evidence(1, 1)
  assert.equal(data.kind, 'traffic')
  assert.equal(data.result.current.incomplete, true)
  assert.deepEqual(data.result.current.metrics, { clicks: 3, impressions: 30, ctr: .1 })
  assert.equal(data.result.prior?.metrics.ctr, undefined)
  assert.doesNotMatch(JSON.stringify(data), /999|fixture|discard|hidden-setting/)
})

test('a lost session stops a traffic comparison and prevents persistence after a provider response', async t => {
  let reads = 0
  const { request, store, signup } = await local(t, googleEnv, async input => {
    if (String(input) === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'fixture', scope: analyticsScope })
    reads++
    await request('logout', owner, {})
    return Response.json(acquisitionReply(false))
  })
  const owner = await signup('owner')
  store.addSite(1, reportingSite)
  const result = await request('workspaces/1/sites/1/google', owner, { ...currentPeriod, kind: 'acquisition', propertyId: '123456' })
  const state = new URL((await result.json()).url).searchParams.get('state')
  const response = await request(`google/callback?state=${state}&code=offline`, owner)
  assert.match(decodeURIComponent(response.headers.get('location')!), /session ended/)
  assert.equal(reads, 1)
  assert.equal(store.dashboard(1, 1).evidence.length, 0)
})

test('Firebase permits only bound owner reads of validated aggregate windows from Firestore and Realtime Database', async t => {
  const temp = await mkdtemp(resolve(tmpdir(), 'sitefold-aggregate-'))
  t.after(() => rm(temp, { recursive: true, force: true }))
  const config = resolve(temp, 'bindings.json'), keyFile = resolve(temp, 'report.json')
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  await writeFile(keyFile, JSON.stringify({
    type: 'service_account', project_id: 'demo-reports', client_email: 'reader@demo-reports.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  }), { mode: 0o600 })
  const db = new Store(':memory:')
  const common = { instance: db.windowsInstance(), workspace: 1, site: 1, url: reportingSite, series: 'main', project: 'demo-reports', keyFile }
  const databaseHost = 'demo-reports-default-rtdb.europe-west1.firebasedatabase.app'
  await writeFile(config, JSON.stringify([{ ...common, engine: 'firestore' }, { ...common, engine: 'realtime', databaseHost }]), { mode: 0o600 })
  let calls = 0, bad = ''
  const { request, store, signup, runtime, origin } = await local(t, { SITEFOLD_FIREBASE_CONFIG: config }, async (input, options) => {
    calls++
    const target = new URL(String(input))
    if (target.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'fixture', expires_in: 3600 })
    assert.equal(options?.redirect, 'error')
    assert.equal(options.method, 'GET')
    assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer fixture')
    const latest = target.pathname.includes('2024-') ? '2024-03-03' : latestGoogleEnd()
    const prior = target.pathname.includes(offsetDay(latest, -7))
    const end = prior ? offsetDay(latest, -7) : latest
    const dates = { start: offsetDay(end, -6), end }
    const path = `sitefoldReports/main/windows/${dates.end}-7`
    const site = bad === 'site' ? 'https://site.example.org/' : reportingSite
    const fields = { site, ...dates, timeZone: prior && bad === 'zone' ? 'UTC' : 'Europe/Bucharest' }
    if (target.hostname === 'firestore.googleapis.com') {
      const name = `projects/demo-reports/databases/(default)/documents/${path}`
      assert.equal(target.pathname, '/v1/' + name)
      assert.ok(target.searchParams.getAll('mask.fieldPaths').includes('metrics.leads'))
      return Response.json({ name, fields: {
        ...Object.fromEntries(Object.entries(fields).map(([k, stringValue]) => [k, { stringValue }])),
        metrics: { mapValue: { fields: { leads: { integerValue: prior ? '1' : '4' } } } },
      } })
    }
    assert.equal(target.href, `https://${databaseHost}/${path}.json`)
    return Response.json({ ...fields, metrics: { sessions: 20, convertedSessions: 3 }, ...(bad === 'extra' && { extra: 'omit' }) })
  }, undefined, db)
  const owner = await signup('owner'), other = await signup('other')
  store.addSite(1, reportingSite)
  store.addSite(1, 'https://site.example.org/')
  store.addSite(2, reportingSite)
  const info = await (await request('workspaces/1', owner)).json()
  assert.equal(info.trafficSetup.firebase.length, 2)
  assert.doesNotMatch(JSON.stringify(info), /demo-reports|bindings\.json|report\.json/)
  const body = { ...currentPeriod, engine: 'firestore' }
  const path = 'workspaces/1/sites/1/firebase'
  assert.equal((await request('workspaces/2/sites/3/firebase', other, body)).status, 409)
  assert.equal((await request('workspaces/1/sites/2/firebase', owner, body)).status, 409)
  assert.equal((await request(path, owner, { ...body, path: '/other' })).status, 400)
  assert.equal((await request(path, owner, { ...body, authorized: false })).status, 400)
  assert.equal(calls, 0)
  assert.equal((await request(path, owner, body)).status, 201)
  const realtime = { ...body, engine: 'realtime' }
  assert.equal((await request(path, owner, realtime)).status, 201)
  const first = store.evidence(1, 1), second = store.evidence(1, 2)
  assert.equal(first.kind, 'traffic')
  assert.equal(second.kind, 'traffic')
  assert.deepEqual(first.result.current.metrics, { leads: 4 })
  assert.deepEqual(first.result.prior?.metrics, { leads: 1 })
  assert.equal(second.result.current.metrics.convertedRate, .15)
  assert.doesNotMatch(JSON.stringify([first, second]), /demo-reports|fixture|private_key|\/shop\//)
  for (bad of ['site', 'extra', 'zone']) assert.equal((await request(path, owner, realtime)).status, 400)
  assert.equal(store.dashboard(1, 1).evidence.length, 2)
  bad = ''
  const daily = 'workspaces/1/sites/1/daily'
  const approval = { source: 'firestore', authorized: true }
  const before = calls
  assert.equal((await request(daily, owner, approval)).status, 400)
  assert.equal(calls, before)
  assert.equal((await request(daily, owner, { ...approval, acceptReadCosts: true })).status, 200)
  await runtime.idle()
  assert.equal(calls, before + 3)
  const status = (await (await request(daily, owner)).json() as DailyStatus[]).find(d => d.source === 'firestore')
  assert.match(status?.summary ?? '', /1 → 4 cereri/)
  assert.equal(status?.target, null)
  runtime.stopInspections()
  await writeFile(config, JSON.stringify([{ ...common, series: 'other', engine: 'firestore' }]))
  const restarted = createApp(store, origin, { SITEFOLD_FIREBASE_CONFIG: config }, async () => {
    calls++
    throw new Error('Unexpected request with changed binding')
  })
  store.db.prepare('UPDATE daily_sources SET nextRun=?').run('2020-01-01')
  restarted.tick()
  await restarted.idle()
  assert.equal(calls, before + 3)
  assert.match(String(store.db.prepare('SELECT error FROM daily_sources').get()?.error), /Firebase s-a schimbat/)
  restarted.stopInspections()
})

test('index reports follow exact URLs and properties across grants, retaining failed and omitted observations', async t => {
  const site = 'https://site.example.org/news/'
  const a = site + 'a', b = site + 'b', c = site + 'c'
  const property = 'sc-domain:example.org'
  let round = 0
  const inspected: string[] = []
  let release!: () => void
  let grants = 0
  const { store, request, signup, runtime } = await local(t, {
    SITEFOLD_GOOGLE_CLIENT_ID: 'fixture', SITEFOLD_GOOGLE_CLIENT_SECRET: 'fixture',
  }, async (input, options) => {
    const url = new URL(String(input))
    if (url.pathname === '/token') {
      grants++
      return Response.json({ access_token: 'fixture', scope: searchScope })
    }
    if (url.hostname === 'www.googleapis.com') {
      return Response.json({ siteUrl: decodeURIComponent(url.pathname.split('/').at(-1)!), permissionLevel: 'siteFullUser' })
    }
    assert.equal(url.href, 'https://searchconsole.googleapis.com/v1/urlInspection/index:inspect')
    const { inspectionUrl: page } = JSON.parse(String(options?.body))
    inspected.push(page)
    if (round === 2 && page === c) return new Response('private-detail', { status: 429 })
    if (round === 4) return Response.json({ inspectionResult: { ampResult: { verdict: 'PASS' } } })
    if (round === 5) return new Response('private-detail', { status: 403 })
    if (round >= 7) await new Promise<void>(resolve => { release = resolve })
    const verdict = page === a ? (round === 2 ? 'NEUTRAL' : 'PASS') : page === b ? (round === 1 ? 'FAIL' : 'PASS') : 'PARTIAL'
    return Response.json({ inspectionResult: { indexStatusResult: {
      verdict, referringUrls: ['omit'], googleCanonical: page, lastCrawlTime: '2025-09-01T01:02:03Z',
    } } })
  })
  const owner = await signup('index-owner')
  const viewer = await signup('observer')
  const path = 'workspaces/1/sites/1'
  const history = `${path}/index-history`
  const report = await auditWebsite(site, 6, false, () => {}, async url => ({
    status: url.pathname.endsWith('.txt') || url.pathname.endsWith('.xml') ? 404 : 200,
    headers: { 'content-type': 'text/html' }, ttfbMs: 1,
    body: url.href !== site ? '<title>Story</title>' :
      '<a href="a">A</a><a href="b">B</a><a href="c">C</a><a href="a/">A slash</a><a href="/other">Other</a>',
  }))
  store.complete(store.reserve(1, site, 6, false).id, report)
  store.addSite(1, site + 'other')
  const data = { kind: 'indexing', runId: 1, property, authorized: true, urls: [a, b, a, c, a + '/'] }
  const start = async (body: object) => {
    const response = await request(`${path}/google`, owner, body)
    assert.equal(response.status, 200)
    const auth = new URL((await response.json()).url)
    assert.equal(auth.searchParams.get('scope'), searchScope)
    assert.doesNotMatch(auth.href, /example\.org/)
    return auth.searchParams.get('state')
  }
  const finish = async (state: string | null) =>
    decodeURIComponent((await request(`google/callback?code=offline&state=${state}`, owner)).headers.get('location')!)
  const read = async (id: number): Promise<IndexSample> => (await request(`${history}/${id}`, viewer)).json()
  assert.deepEqual(await (await request(history, owner)).json(), [])
  assert.equal((await request(history, viewer)).status, 404)
  store.settings(1, 'Index', 'Studio', '')
  store.setMember(1, 'Studio', 'observer', 'viewer')
  assert.equal((await request(`${path}/google`, viewer, data)).status, 403)
  assert.equal((await request(`${history}/1/stop`, viewer, {})).status, 403)
  for (const invalid of [
    { urls: [] }, { urls: Array(inspectionLimit + 1).fill(a) }, { urls: [b, site + 'unknown'] },
    { urls: [a + '?private'] }, { property: site, urls: ['https://site.example.org/other'] },
    { runId: null }, { authorized: false },
  ]) assert.equal((await request(`${path}/google`, owner, { ...data, ...invalid })).status, 'runId' in invalid ? 409 : 400)
  const stale = await start(data)
  store.complete(store.reserve(1, site, 6, false).id, report)
  assert.match(await finish(stale), /latest audit changed/)
  assert.equal(grants, 0)
  data.runId = 2
  async function capture(urls: string[], selected = property) {
    round++
    const state = await start({ ...data, urls, property: selected })
    assert.equal(await finish(state), `/#1/indexing/1/${round}`)
    assert.match(await finish(state), /expired/)
    await runtime.idle()
    return read(round)
  }
  const first = await capture(data.urls)
  assert.deepEqual(inspected, [a, b, c, a + '/'])
  assert.deepEqual(compareIndex(null, first).map(row => row.change), ['baseline', 'baseline', 'unconfirmed', 'unconfirmed'])
  const second = await capture([b, a, c, site])
  assert.deepEqual(inspected.slice(4), [b, a, c])
  assert.deepEqual(compareIndex(first, second).map(row => [row.url, row.change]), [
    [b, 'entered'], [a, 'lost'], [c, 'unconfirmed'], [site, 'unconfirmed'], [a + '/', 'unconfirmed'],
  ])
  const summaries: IndexCapture[] = await (await request(history, viewer)).json()
  assert.match(summaries[0]!.stopped!, /HTTP 429/)
  assert.deepEqual(summaries[0]!.counts, { indexed: 1, excluded: 1, error: 0, unknown: 0, failed: 1, skipped: 1, pending: 0 })
  assert.ok(summaries.every(row => row.finished && row.total === 4))
  assert.doesNotMatch(JSON.stringify([summaries, second]), /private-detail|fixture|omit/)
  const third = await capture([a, b])
  assert.deepEqual(compareIndex(second, third).map(row => row.change), ['recovered', 'retained', 'unconfirmed', 'unconfirmed'])
  assert.deepEqual(third.overlaps, [{ id: 2, shared: 2 }, { id: 1, shared: 2 }])
  const invalid = await capture([a, b])
  assert.deepEqual(invalid.rows.map(row => row.state), ['failed', 'skipped'])
  const denied = await capture([a, b])
  assert.match(denied.rows[0]!.issue!, /403/)
  const prefix = await capture([a], site)
  assert.deepEqual(prefix.overlaps, [])
  assert.equal(prefix.rows[0]?.seenBefore, false)
  assert.throws(() => compareIndex(third, prefix), /exact Search Console property/)
  const timeline: IndexReading[] = await (await request(`${history}/2/urls/2`, viewer)).json()
  assert.deepEqual(timeline.map(row => row.state), ['indexed', 'excluded', 'indexed', 'failed', 'failed'])
  assert.ok(timeline.every(row => row.url === a && row.observed))
  const steps = indexTimeline(store.indexReports(1, 1).filter(r => r.property === property), timeline)
  assert.deepEqual(steps.map(s => s.change), ['baseline', 'lost', 'recovered', 'unconfirmed', 'unconfirmed'])
  const gap = indexTimeline(store.indexReports(1, 1).filter(r => r.property === property),
    [timeline[0]!, { ...timeline[1]!, reportId: 4 }])
  assert.equal(gap[3]?.previous?.reportId, 1)
  assert.equal(gap[3]?.gap, 2)
  assert.equal(gap[3]?.change, 'lost')
  assert.equal((await request(`${history}/1/urls/99`, viewer)).status, 404)
  assert.equal((await request('workspaces/1/sites/2/index-history/1', owner)).status, 404)
  assert.equal((await request('workspaces/2/sites/1/index-history/1/urls/1', viewer)).status, 404)
  assert.equal(grants, 6)
  round++
  try {
    assert.equal(await finish(await start(data)), '/#1/indexing/1/7')
    assert.equal((await request(`${path}/google`, owner, data)).status, 409)
    assert.equal((await request(`${history}/7`, owner)).status, 409)
    assert.equal((await request('workspaces/1/sites/2/index-history/7/stop', owner, {})).status, 409)
    assert.equal((await request(`${history}/7/stop`, owner, {})).status, 202)
  } finally { release() }
  await runtime.idle()
  assert.deepEqual((await read(7)).rows.map(row => row.state), ['indexed', 'skipped', 'skipped', 'skipped'])
  round++
  try {
    assert.equal(await finish(await start(data)), '/#1/indexing/1/8')
    assert.equal((await request('logout', owner, {})).status, 200)
  } finally { release() }
  await runtime.idle()
  const expired = await read(8)
  assert.deepEqual(expired.rows.map(row => row.state), ['failed', 'skipped', 'skipped', 'skipped'])
  assert.equal(expired.rows[0]?.result, null)
  assert.match(expired.rows[0]!.issue!, /session ended/)
})

test('private monthly limits, restart recovery and recurring work use the same reservations', async t => {
  const store = new Store(':memory:')
  store.localAudits = false
  t.after(() => store.db.close())
  await store.authenticate(true, 'owner', randomUUID())
  const job = store.reserve(1, exampleUrl, 5, false)
  assert.throws(() => store.reserve(1, exampleUrl, 5, false), /already/)
  store.progress(job.id, 'Reading sample')
  assert.equal(store.dashboard(1, 1).runs[0]?.state, 'running')
  store.interrupt()
  assert.equal(store.dashboard(1, 1).runs[0]?.state, 'paused')
  assert.throws(() => store.reserve(1, exampleUrl, 5, false), /already/)
  store.control(1, 'owner', job.id, { command: 'cancel', authorized: false })
  store.schedule(1, 1, 'daily')
  const due = new Date(store.site(1, 1).nextRun!)
  assert.equal(store.due(new Date(due.getTime() - 1000)).length, 0)
  const scheduled = store.due(due)
  assert.equal(scheduled.length, 1)
  assert.equal(scheduled[0]?.google, false)
  assert.equal(store.due(due).length, 0)
  store.fail(scheduled[0]!.id, 'Fixture failure')
  const remaining = 20 - store.usage(1)
  for (let i = 0; i < remaining; i++) store.fail(store.reserve(1, exampleUrl, 1, false).id, 'Test')
  assert.throws(() => store.reserve(1, exampleUrl, 1, false), /Monthly/)
  const future = new Date(due)
  future.setUTCMonth(future.getUTCMonth() + 2)
  assert.equal(store.due(future).length, 1)
  assert.equal(store.usage(1, future), 1)
  store.interrupt()
  store.control(1, 'owner', store.dashboard(1, 1).runs[0]!.id, { command: 'cancel', authorized: false })
  store.archive(1, 1)
  assert.equal(store.dashboard(1, 1).sites[0]?.schedule, 'off')
  assert.ok(store.dashboard(1, 1).runs.length > 0)
})

test('private website limits apply per customer; archives retain history and a later run restores the same project', async t => {
  const store = new Store(':memory:')
  store.localAudits = false
  t.after(() => store.db.close())
  for (const user of ['first', 'second']) await store.authenticate(true, user, randomUUID())
  for (const name of ['one', 'two', 'three']) {
    const job = store.reserve(1, `https://${name}.test/`, 1, false)
    store.fail(job.id, 'Offline reservation only')
  }
  assert.throws(() => store.reserve(1, exampleUrl, 1, false), /website limit/)
  assert.throws(() => store.addSite(1, 'https://new.example.org/'), /website limit/)
  assert.equal(store.dashboard(1, 1).used, 3)
  assert.equal(store.dashboard(2, 2).sites.length, 0)
  const different = store.reserve(2, 'https://one.test/', 1, false)
  assert.equal(store.dashboard(2, 2).runs[0]?.id, different.id)
  assert.throws(() => store.site(2, 1), /not found/)
  store.archive(1, 1)
  store.reserve(1, 'https://one.test/', 1, false)
  const restored = store.dashboard(1, 1)
  assert.equal(restored.sites.filter(site => !site.archived).length, 3)
  assert.equal(restored.runs.filter(run => run.siteId === 1).length, 2)
})

test('loopback removes commercial caps, keeps role checks and controls queued jobs without changing schedule scope', async t => {
  const { store, request, signup, runtime } = await local(t)
  const owner = await signup('owner')
  const other = await signup('viewer')
  for (let i = 0; i < 22; i++) store.fail(store.reserve(1, `https://site${i}.test/`, 1000, false).id, 'Offline fixture')
  const team = 'workspaces/1'
  const job = store.reserve(1, exampleUrl, 5000, false)
  const path = `${team}/audits/${job.id}/control`
  assert.equal(store.dashboard(1, 1).used, 23)
  assert.equal((await request(`workspaces/2/audits/${job.id}/control`, other, { command: 'pause' })).status, 404)
  store.settings(1, 'Review', 'Studio', '')
  store.setMember(1, 'Studio', 'viewer', 'viewer')
  assert.equal((await request(path, other, { command: 'pause' })).status, 403)
  assert.equal((await request(path, owner, { command: 'pause' })).status, 202)
  assert.equal(store.claim(job.id), null)
  assert.equal((await request(path, owner, { command: 'pause' })).status, 409)
  assert.equal((await request(path, owner, { command: 'resume' })).status, 403)
  assert.equal((await request(path, owner, { command: 'resume', authorized: true })).status, 202)
  await runtime.idle()
  assert.equal(store.report(1, job.id).limitPages, 5000)
  assert.equal(store.report(1, job.id).coverage?.queued, 0)
  assert.equal(store.report(1, job.id).coverage?.resumed, true)
  const site = store.dashboard(1, 1).sites[0]!
  const schedule = `${team}/sites/${site.id}/schedule`
  assert.equal((await request(schedule, owner, { schedule: 'weekly', limitPages: 1000, authorized: false })).status, 403)
  assert.equal((await request(schedule, owner, { schedule: 'weekly', limitPages: 1000, authorized: true })).status, 200)
  const manual = store.reserve(1, exampleUrl, 1, false)
  assert.equal(store.site(1, site.id).limitPages, 1000)
  assert.equal((await request(`${team}/audits/${manual.id}/control`, owner, { command: 'cancel' })).status, 202)
  assert.equal(store.dashboard(1, 1).runs[0]?.state, 'cancelled')
  const [scheduled] = store.due(new Date(store.site(1, site.id).nextRun!))
  assert.equal(scheduled?.limitPages, 1000)
  store.setMember(1, 'Studio', 'viewer', 'editor')
  assert.equal((await request(`${team}/audits/${scheduled!.id}/control`, other, { command: 'pause' })).status, 403)
  store.claim(scheduled!.id)
  store.control(1, 'owner', scheduled!.id, { command: 'cancel', authorized: false })
  store.fail(scheduled!.id, 'Synthetic request failure during cancellation')
  assert.equal(store.dashboard(1, 1).runs[0]!.state, 'cancelled')
  assert.ok(!store.alerts(1).some(a => a.runId === scheduled!.id))
})

test('a queued pause and resume keeps the resumed scope when the worker is still busy', async t => {
  const { request, signup, store, runtime } = await local(t)
  const owner = await signup('queue-owner')
  const path = 'workspaces/1/audits'
  for (const url of [atlasUrl, exampleUrl]) {
    assert.equal((await request(path, owner, { url, limitPages: 1000, authorized: true, google: false })).status, 202)
  }
  for (const command of ['pause', 'resume']) {
    assert.equal((await request(`${path}/2/control`, owner, { command, authorized: true })).status, 202)
  }
  assert.deepEqual(store.dashboard(1, 1).runs.map(run => run.state), ['queued', 'running'])
  assert.equal((await request(`${path}/1/control`, owner, { command: 'cancel' })).status, 202)
  await runtime.idle()
  assert.equal(store.report(1, 2).coverage?.resumed, true)
  assert.equal(store.usage(1), 2)
})

test('monitoring compares saved reports only, retains skipped checks and scopes alert review to editors', async t => {
  const { store, request, signup } = await local(t)
  const owner = await signup('operator')
  const other = await signup('other')
  const root = 'https://site.example.org/'
  async function collect(changed: boolean) {
    const budget = changed ? 3 : 4
    const job = store.reserve(1, root, budget, false)
    const audit = await auditWebsite(root, budget, false, () => {}, async url => {
      const path = url.pathname
      if (path === '/robots.txt') return { status: 200, ttfbMs: 4, headers: { 'content-type': 'text/plain' },
        body: `User-agent: *\n${changed ? 'Disallow: /stop' : 'Allow: /'}` }
      if (path === '/sitemap.xml' || (changed && path === '/gone')) return { status: 404, ttfbMs: 5, headers: {}, body: '' }
      return { status: 200, ttfbMs: 5, headers: { 'content-type': 'text/html' },
        body: `<!doctype html><html lang="en"><head><title>Site ${path}</title>
          ${changed ? '<meta name="robots" content="noindex">' : '<meta name="description" content="Visit the site">'}</head>
          <body><h1>Site</h1><a href="/gone">Link</a><a href="/stop">Stop</a><a href="/more">More</a></body></html>` }
    })
    store.complete(job.id, audit)
    return audit
  }
  await collect(false)
  assert.deepEqual(store.alerts(1), [])
  store.schedule(1, 1, 'daily')
  const paused = store.reserve(1, root, 10, false)
  store.control(1, 'owner', paused.id, { command: 'pause', authorized: false })
  const due = new Date(store.site(1, 1).nextRun!)
  assert.deepEqual(store.due(due), [])
  assert.deepEqual(store.due(due), [])
  store.control(1, 'owner', paused.id, { command: 'cancel', authorized: false })
  store.fail(store.reserve(1, root, 4, false).id, 'Offline fixture failure')
  const after = await collect(true)
  const history = store.reportHistory(1, 4)
  assert.deepEqual(history.map(r => r.id), [1, 4])
  assert.deepEqual(store.reportHistory(1, 1).map(r => r.id), [1])
  assert.deepEqual(store.reportHistory(2, 4), [])
  assert.deepEqual(history[1]!.change, {
    previous: 1, comparable: 1, added: 3, notSeen: 0, responses: 1, newErrors: 1, newBlocks: 1, newNoindex: 1,
    priorPages: 4, priorHtml: 4, html: 1, priorLimit: 4, limit: 3,
  })
  const csv = trendCsv(history).split('\r\n')
  assert.equal(csv.length, 3)
  assert.equal(csv[1]!.split(',').slice(7).join(''), '')
  assert.match(csv[2]!, /,1,1,3,0,1,1,1,1$/)
  assert.match(printable(after, '', undefined, history), /Monitoring history[\s\S]+1 comparable HTML pages/)
  const path = 'workspaces/1/alerts'
  const [change, failure, skip] = await (await request(path, owner)).json()
  assert.match(change.message, /Since audit #1.*HTTP changes: 1.*robots.*noindex.*Coverage changed.*Budget changed.*Partial report/)
  assert.match(failure.message, /failed/)
  assert.match(skip.message, /skipped.*in progress/)
  assert.equal(skip.runId, null)
  assert.equal(store.dashboard(1, 1).sites[0]!.openAlerts, 3)
  const review = `${path}/${change.id}/review`
  assert.equal((await request(path, other)).status, 404)
  assert.equal((await request(`workspaces/2/alerts/${change.id}/review`, other, {})).status, 404)
  store.settings(1, 'Team', 'Studio', '')
  store.setMember(1, 'Studio', 'other', 'viewer')
  assert.equal((await request(path, other)).status, 200)
  assert.equal((await request(review, other, {})).status, 403)
  store.setMember(1, 'Studio', 'other', 'editor')
  assert.equal((await request(review, other, {})).status, 200)
  assert.equal(store.dashboard(1, 1).sites[0]!.openAlerts, 2)
  assert.ok(store.alerts(1)[0]!.reviewed)
  store.archive(1, 1)
  assert.deepEqual(store.alerts(1), [])
  assert.equal((await request(`${path}/${failure.id}/review`, owner, {})).status, 404)
})

test('real-only onboarding, owner authorization and evidence-linked fixes work in the browser', async t => {
  const url = 'https://site.example.org/'
  const calls: string[] = []
  let reads = 0
  const { origin, store } = await local(t, {}, async (input, options) => {
    const target = new URL(String(input))
    calls.push(target.pathname)
    if (target.pathname === '/token') return Response.json({ access_token: 'test-only' })
    if (target.pathname.endsWith(':runReport')) return Response.json({
      rowCount: 1, dimensionHeaders: [{ name: 'hostName' }], metadata: { timeZone: 'Europe/Bucharest' },
      metricHeaders: ['activeUsers', 'sessions', 'keyEvents'].map(name => ({ name })),
      rows: [{ dimensionValues: [{ value: 'site.example.org' }], metricValues: [{ value: '17' }, { value: '25' }, { value: '0' }] }],
    })
    if (target.pathname.endsWith(':inspect')) return Response.json({ inspectionResult: { indexStatusResult: {
      verdict: 'NEUTRAL', googleCanonical: url, lastCrawlTime: '2024-01-01T00:00:00Z',
    } } })
    if (target.pathname.endsWith('/searchAnalytics/query')) {
      const prior = JSON.parse(String(options?.body)).startDate === '2025-08-15'
      return Response.json({ responseAggregationType: 'byPage',
        rows: [{ keys: [url + 'info'], clicks: prior ? 7 : 0, impressions: prior ? 87 : 60 }] })
    }
    return Response.json({ siteUrl: target.pathname.endsWith('sc-domain%3Aexample.org') ? 'sc-domain:example.org' : url, permissionLevel: 'siteOwner' })
  }, async () => {
    reads++
    return { clientId: 'test-client', clientSecret: 'hidden-setting', pageSpeedKey: 'hidden-lab', cruxKey: 'hidden-field' }
  })
  const browser = await chromium.launch({ channel: process.env.SITEFOLD_BROWSER === 'msedge' ? 'msedge' : 'chrome', chromiumSandbox: true })
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 780 } })
    page.setDefaultTimeout(10_000)
    const errors: string[] = []
    await offlineOAuth(page, origin, errors)
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const link = (name: string) => page.getByRole('link', { name, exact: true })
    const main = page.getByRole('main')
    async function fits() {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()!.width)
      assert.doesNotMatch(await main.innerText(), /hidden-setting|hidden-lab|hidden-field|example\.test|Synthetic failure/)
    }
    await page.goto(`${origin}/#0/report/1`)
    await page.getByRole('heading', { name: 'Start with your website' }).waitFor()
    assert.doesNotMatch(await page.locator('body').innerText(), /demo|offline examples/i)
    await fits()
    await link('Connection guide').click()
    await page.getByText(origin + '/api/google/callback', { exact: true }).waitFor()
    await fits()
    await button('Open workspace').click()
    await page.getByLabel('Username').fill('flow-owner')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('dialog').getByRole('button', { name: 'Create account' }).click()
    await page.getByLabel('Public website URL').fill(url)
    await page.getByLabel(/I can save/).check()
    await button('Save website').click()
    await page.getByText(/No audit report yet/).waitFor()
    assert.equal(store.usage(1), 0)
    assert.equal(reads, 0)
    await page.getByText(`npm.cmd run connect -- -Port ${new URL(origin).port} -Workspace 1 -Instance ${store.windowsInstance()}`).waitFor()
    await fits()
    await button('Load Windows settings').click()
    await link('Connect GA4').waitFor()
    const setup = page.waitForEvent('download')
    await button('Download setup checklist').click()
    const checklist = await readFile(await (await setup).path(), 'utf8')
    assert.ok(checklist.includes(`-Workspace 1 -Instance ${store.windowsInstance()}`))
    assert.doesNotMatch(checklist, /test-client|hidden-/)
    await button('Choose speed checks').click()
    assert.equal(await page.getByLabel(/Send the starting URL to PageSpeed/).isChecked(), false)
    assert.equal(await page.getByLabel(/Send the starting URL to CrUX/).isChecked(), false)
    await button('Close').click()
    await link('Connect GA4').click()
    await page.getByLabel('GA4 property ID').fill('123456')
    await page.getByLabel('End date').fill('2025-08-28')
    await fits()
    assert.equal(reads, 1)
    assert.equal(calls.length, 0)
    await button('Continue to Google').click()
    await page.getByText('GA4 / site.example.org').waitFor()
    assert.deepEqual(await main.locator('dd').allTextContents(), ['17', '25', '0'])
    await fits()
    await main.getByRole('link', { name: 'Site review' }).click()
    await page.getByText('25 sessions / 17 active users').waitFor()
    await page.getByText(/No technical audit yet/).waitFor()
    const audit = await auditWebsite(url, 2, false, () => {}, async target => ({
      status: ['/', '/info'].includes(target.pathname) ? 200 : 404, ttfbMs: 10, headers: { 'content-type': 'text/html' },
      body: target.pathname === '/' ? '<title>Home</title><a href="/info">Info</a>' : '<link rel="canonical" href="/info"><h1>Info</h1>',
    }))
    store.complete(store.reserve(1, url, 2, false).id, audit)
    store.fail(store.reserve(1, retired[0], 1, false).id, 'Synthetic failure')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await link('Data sources').click()
    await link('Inspect a URL').click()
    await page.getByLabel('URL to inspect').selectOption(url + 'info')
    await button('Continue to Google').click()
    await page.getByText('Google index observation').waitFor()
    assert.equal(await main.getByText(url + 'info', { exact: true }).count(), 1)
    await fits()
    await main.getByRole('link', { name: 'Site review' }).click()
    await page.getByText(/Canonicals differ/).waitFor()
    await page.getByText(/Google crawled before/).waitFor()
    await link('Data sources').click()
    await link('Connect Search Console').click()
    await page.getByLabel('Search Console property').fill('sc-domain:example.org')
    await button('Check property access').click()
    await page.getByText(/Google confirmed read access to sc-domain:example.org/).waitFor()
    assert.equal(await page.getByLabel('Search Console property').inputValue(), 'sc-domain:example.org')
    await page.getByLabel(/Also compare traffic/).check()
    await page.getByLabel('End date').fill('2025-08-28')
    await button('Continue to Google').click()
    await page.getByText('Matched pages / audit #1').waitFor()
    await page.getByText('#2 /info').waitFor()
    assert.equal(await page.getByRole('region', { name: 'Matched audit pages' }).locator('tbody tr').count(), 1)
    await fits()
    await link('Latest fix queue').click()
    const finding = page.locator('.fix').filter({ hasText: 'Provide one descriptive page title' })
    await finding.locator('summary').click()
    await finding.getByText(/Clicks: 7 to 0 \(-7\). Impressions: 87 to 60 \(-27\)/).waitFor()
    await fits()
    await finding.getByRole('button', { name: '/info', exact: true }).last().click()
    assert.equal(await page.getByLabel('Page in this audit').inputValue(), url + 'info')
    store.complete(store.reserve(1, url, 2, false).id, audit)
    await page.reload()
    await button('Fix queue').click()
    await page.getByText(/not linked to audit #3/).waitFor()
    assert.equal(await main.getByText(/Clicks: 7 to 0/).count(), 0)
    await button('Growth lab').click()
    assert.equal(await page.getByLabel('Eligible sessions').inputValue(), '')
    await page.setViewportSize({ width: 1280, height: 820 })
    await link('Websites').click()
    await page.locator('.site-card').getByText('site.example.org', { exact: true }).waitFor()
    assert.equal(await page.locator('.site-card').count(), 1)
    await fits()
    await link('Audit history').click()
    await page.getByText(/All manual and scheduled/).waitFor()
    assert.equal(await page.locator('.history-row').count(), 2)
    await fits()
    await page.getByRole('link', { name: /Monitoring/ }).click()
    await page.getByText(/Baseline: .*high-priority/).waitFor()
    assert.equal(await main.locator('article').count(), 1)
    await fits()
    await link('Connections').click()
    await main.getByText('Add another website').click()
    await page.getByLabel('Public website URL').fill(url + 'other')
    await page.getByLabel(/I can save/).check()
    await button('Save website').click()
    await page.getByText(/No audit report yet/).waitFor()
    assert.equal(await main.getByText('No Google report saved.').count(), 3)
    await link('Connect GA4').click()
    await main.getByText('No saved reports for this workflow yet.').waitFor()
    const website = main.getByRole('combobox', { name: 'Website', exact: true })
    assert.equal(await website.locator('option:checked').innerText(), url + 'other')
    await website.selectOption('1')
    await main.locator('.saved-row').click()
    await page.getByText('GA4 / site.example.org').waitFor()
    await page.locator('.crumb').getByRole('link').click()
    assert.equal(await website.inputValue(), '1')
    await page.goto(`${origin}/?examples=1#1/sites`)
    await page.getByText('site.example.org', { exact: true }).waitFor()
    assert.doesNotMatch(await page.locator('body').innerText(), /demo|offline examples|example\.test|Synthetic failure/i)
    await button('New audit').click()
    assert.equal(await page.getByLabel('Website URL', { exact: true }).inputValue(), '')
    assert.equal(await page.getByLabel(/I have permission/).isChecked(), false)
    assert.doesNotMatch(await page.getByRole('dialog').innerText(), /practice|offline examples|atlas|harbor/i)
    assert.equal(calls.filter(path => path === '/token').length, 4)
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test('DataForSEO in Chrome gates charges, resets changed previews, recovers from errors and keeps topic labels private', async t => {
  let calls = 0, connected = true
  const { origin, store, signup } = await local(t, {}, async () => {
    calls++
    const data = keywordReply()
    if (calls === 1) data.tasks[0]!.status_code = 40203
    return Response.json(data)
  }, undefined, undefined, async () => connected ? seoKeys : null)
  const owner = await signup('research-owner')
  store.addSite(1, reportingSite)
  const browser = await chromium.launch({ channel: process.env.SITEFOLD_BROWSER === 'msedge' ? 'msedge' : 'chrome', chromiumSandbox: true })
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 800 }, colorScheme: 'light' })
    page.setDefaultTimeout(10_000)
    const errors: string[] = []
    await offlineOAuth(page, origin, errors, owner)
    await page.clock.install()
    const main = page.getByRole('main')
    const button = (name: string) => main.getByRole('button', { name, exact: true })
    const choose = (name: string) => main.getByRole('combobox', { name, exact: true })
    const pay = button('Run one paid report')
    const permission = main.getByLabel(/I set a daily limit/)
    async function fits() {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()!.width)
      assert.deepEqual(await main.locator('button:visible, input:visible, select:visible').evaluateAll(items =>
        items.filter(el => el.getBoundingClientRect().right > window.innerWidth && !el.closest('.table-wrap')).map(el => el.tagName)), [])
      assert.doesNotMatch(await main.innerText(), /fixture-login|fixture-password|omit@/)
    }
    await page.goto(origin + '/#1/connections/1')
    await main.getByText(/npm.cmd run connect -- -DataForSEO/).waitFor()
    const open = main.getByRole('link', { name: 'Open SEO intelligence' })
    await open.click()
    await choose('Market').selectOption('RO')
    await button('Preview cost').click()
    await main.getByText(/Paid requests are disabled/).waitFor()
    assert.equal(await pay.count(), 0)
    await main.getByRole('link', { name: 'Set up DataForSEO' }).click()
    await button('Load DataForSEO settings').click()
    await main.getByText(/Estimate ceiling: \$0\.018 per report/).waitFor()
    await open.click()
    const kind = choose('Research report')
    await kind.selectOption('serp')
    await choose('Market').selectOption('RO')
    assert.equal(await choose('Search engine').locator('option[value=yahoo]').count(), 0)
    await choose('Market').selectOption('US')
    await choose('Search engine').selectOption('yahoo')
    await main.getByLabel(/Public search topic/).fill('fixture')
    await button('Preview cost').click()
    await main.getByText(/Estimated cost: \$0.002000/).waitFor()
    assert.equal(await pay.isDisabled(), true)
    await permission.check()
    await fits()
    await choose('Device').selectOption('desktop')
    assert.equal(await pay.count(), 0)
    await kind.selectOption('ai')
    await choose('AI source').selectOption('chat_gpt')
    await choose('Market').selectOption('RO')
    assert.equal(await choose('AI source').locator('option[value=chat_gpt]').count(), 0)
    await button('Preview cost').click()
    await main.getByText(/Request blocked/).waitFor()
    assert.equal(await pay.count(), 0)
    await kind.selectOption('keywords')
    await button('Preview cost').click()
    await permission.check()
    await page.clock.fastForward(600_001)
    await main.getByText(/This preview expired/).waitFor()
    assert.equal(await pay.count(), 0)
    await button('Preview cost').click()
    assert.equal(await permission.isChecked(), false)
    await permission.check()
    assert.equal(calls, 0)
    await pay.click()
    await main.getByRole('alert').getByText(/40203/).waitFor()
    assert.equal(calls, 1)
    assert.equal(await pay.count(), 0)
    await button('Preview cost').click()
    assert.equal(await permission.isChecked(), false)
    await permission.check()
    await pay.click()
    const rows = main.getByRole('region', { name: 'Organic keyword opportunities' })
    await rows.getByText(/synthetic topic/).waitFor()
    await main.getByText(/3 of 80 keyword rows/).waitFor()
    await fits()
    await main.getByLabel('Show only positions 4 to 20').check()
    assert.equal(await rows.locator('tbody tr').count(), 1)
    await page.setViewportSize({ width: 390, height: 850 })
    await button('Dark dashboard').click()
    await fits()
    const download = page.waitForEvent('download')
    await button('Summary JSON').click()
    const json = await readFile(await (await download).path(), 'utf8')
    assert.doesNotMatch(json, /synthetic|fixture|hints|\/new|omit/i)
    assert.equal(JSON.parse(json).result.rows.length, 3)
    await page.clock.fastForward(300_001)
    await rows.getByText(/synthetic topic/).waitFor({ state: 'detached' })
    assert.doesNotMatch(await rows.innerText(), /synthetic|fixture|\/new/i)
    await page.setViewportSize({ width: 1280, height: 900 })
    connected = false
    await main.getByRole('link', { name: 'Source setup' }).click()
    await button('Load DataForSEO settings').click()
    await main.getByText(/No DataForSEO profile found/).waitFor()
    await open.click()
    await rows.getByText(/No page matched/).first().waitFor()
    assert.doesNotMatch(await rows.innerText(), /synthetic|fixture|\/new/i)
    await fits()
    await main.getByRole('link', { name: 'Review fixes' }).click()
    await main.getByRole('link', { name: 'Open SEO intelligence' }).click()
    await rows.waitFor()
    assert.equal(calls, 2)
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test('traffic dashboard in Chrome distinguishes attributed sources, missing days, private previews and saved imports', async t => {
  const calls: string[] = []
  let scope = analyticsScope
  const { origin, signup, store } = await local(t, {
    ...googleEnv, SITEFOLD_BING_CLIENT_ID: 'test-only', SITEFOLD_BING_CLIENT_SECRET: 'test-only',
  }, async (input, options) => {
    const url = new URL(String(input))
    calls.push(url.pathname)
    if (url.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'fixture', scope })
    if (url.pathname.endsWith(':batchRunReports')) {
      const end = JSON.parse(String(options?.body)).requests[0].dateRanges[0].endDate
      return Response.json(acquisitionReply(end === '2024-02-25'))
    }
    if (url.pathname === '/v1/locations/1234') return Response.json({ name: 'locations/1234', websiteUri: reportingSite })
    if (url.pathname.endsWith(':fetchMultiDailyMetricsTimeSeries')) return Response.json(businessReply())
    if (url.pathname === '/webmasters/oauth/token') return Response.json({ access_token: 'fixture', token_type: 'bearer' })
    assert.equal(url.pathname, '/webmaster/api.svc/json/GetRankAndTrafficStats')
    return Response.json({ d: [{ Date: '2024-03-01T00:00:00Z', Clicks: 2, Impressions: 15 }] })
  })
  const cookie = await signup('traffic-owner')
  store.addSite(1, reportingSite)
  const browser = await chromium.launch({ channel: process.env.SITEFOLD_BROWSER === 'msedge' ? 'msedge' : 'chrome', chromiumSandbox: true })
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 780 }, colorScheme: 'light' })
    page.setDefaultTimeout(10_000)
    const errors: string[] = [], writes: string[] = []
    await offlineOAuth(page, origin, errors, cookie)
    page.on('request', req => { if (req.method() === 'POST') writes.push(new URL(req.url()).pathname) })
    const main = page.getByRole('main')
    const button = (name: string) => main.getByRole('button', { name, exact: true })
    const source = main.getByRole('combobox', { name: 'Data source' })
    const end = main.getByLabel('Report end date')
    const compare = main.getByLabel(/Compare with the preceding/)
    const panel = main.getByText('New traffic report', { exact: true })
    const file = main.getByLabel('Aggregate counts CSV')
    const upload = (body: string) => file.setInputFiles({
      name: 'totals.csv', mimeType: 'text/csv', buffer: Buffer.from('metric,current,previous\n' + body),
    })
    async function fits() {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()!.width)
      assert.deepEqual(await main.locator('button:visible, input:visible, select:visible').evaluateAll(items =>
        items.filter(el => el.getBoundingClientRect().right > window.innerWidth && !el.closest('.table-wrap')).map(el => el.tagName)), [])
      assert.doesNotMatch(await main.innerText(), /test-only|unrecognized-channel|chatgpt\.com|unknown-source/)
    }
    await page.goto(origin + '/#1/connections/1')
    await main.getByText(origin + '/api/bing/callback', { exact: true }).waitFor()
    await main.getByRole('link', { name: 'Open traffic dashboard' }).click()
    await main.getByText(/No traffic measurements saved/).waitFor()
    await source.selectOption('firestore')
    await main.getByText(/Settings missing/).waitFor()
    await source.selectOption('ga4')
    await main.getByLabel('GA4 property ID').fill('123456')
    await end.fill('2024-03-03')
    await compare.check()
    await fits()
    await button('Continue to Google').click()
    assert.equal(writes.length, 0)
    assert.equal(calls.length, 0)
    await main.getByLabel(/I authorize this read/).check()
    await button('Continue to Google').click()
    await main.getByRole('heading', { name: /GA4 acquisition/ }).waitFor()
    await main.getByText('7%', { exact: true }).waitFor()
    await main.getByText(/Partial coverage: changes withheld/).waitFor()
    assert.equal(await main.locator('.delta').count(), 0)
    assert.equal(await main.locator('.daily-chart rect').count(), 2)
    await fits()
    await main.getByLabel('Known AI sources only').check()
    const sources = main.getByRole('region', { name: 'Session sources' })
    assert.equal(await sources.locator('tbody tr').count(), 1)
    await sources.getByText('ChatGPT').click()
    await main.getByText(/separately captured answers/).waitFor()
    await main.getByRole('combobox', { name: 'Channel', exact: true }).selectOption({ label: 'Paid Social' })
    await main.getByText(/No matching observations/).waitFor()
    await button('Events').click()
    await main.getByText('generate_lead', { exact: true }).waitFor()
    await button('Devices').click()
    await main.getByText('mobile', { exact: true }).waitFor()
    await main.getByRole('combobox', { name: 'Daily metric' }).selectOption({ label: 'Key events' })
    await main.getByText('Daily values / Key events').click()
    const days = main.getByRole('region', { name: 'Daily traffic values' })
    assert.equal(await days.locator('tbody tr').count(), 7)
    assert.equal(await days.getByText('Unknown', { exact: true }).count(), 12)
    await page.setViewportSize({ width: 390, height: 840 })
    await button('Dark dashboard').click()
    assert.equal(await button('Dark dashboard').getAttribute('aria-pressed'), 'true')
    await fits()
    const download = page.waitForEvent('download')
    await button('Traffic CSV').click()
    const csv = await readFile(await (await download).path(), 'utf8')
    assert.match(csv, /source,ChatGPT,Referral,sessions,10,count/)
    assert.match(csv, /sessionKeyEventRate,0\.07,fraction/)
    assert.doesNotMatch(csv, /unknown-source|chatgpt\.com|fixture|123456/)

    await panel.click()
    await source.selectOption('file')
    await main.getByLabel('File source').selectOption('business')
    await main.getByLabel('Reporting time zone').fill('UTC')
    await upload('CALL_CLICKS,12,')
    await button('Check counts locally').click()
    await main.getByText(/Local preview \/ Google Business Profile/).waitFor()
    assert.equal(await button('Save aggregate report').count(), 0)
    await button('Discard preview').click()
    await main.getByLabel('File source').selectOption('crm')
    await main.getByLabel('Reporting time zone').fill('UTC')
    await end.fill('2024-03-03')
    await compare.check()
    await upload('leads,=1,2')
    await button('Check counts locally').click()
    await main.getByRole('alert').filter({ hasText: 'non-negative whole counts' }).waitFor()
    assert.equal(writes.length, 1)
    await upload('sessions,50,100\nconvertedSessions,5,15\nleads,8,')
    await button('Check counts locally').click()
    await main.getByText(/Local preview \/ CRM/).waitFor()
    await main.getByText('-5 pp', { exact: true }).waitFor()
    await main.getByLabel(/I confirm the website/).check()
    await end.fill('2024-03-02')
    assert.equal(await button('Save aggregate report').count(), 0)
    await button('Check counts locally').click()
    assert.equal(await main.getByLabel(/I confirm the website/).isChecked(), false)
    await main.getByLabel(/I confirm the website/).check()
    await button('Save aggregate report').click()
    await main.getByRole('heading', { name: /CRM \/ sales \/ Owner CSV/ }).waitFor()
    await main.getByText(/Fewer sessions converted/).waitFor()
    await fits()
    assert.equal(writes.length, 2)
    await page.setViewportSize({ width: 1280, height: 840 })
    await main.getByRole('combobox', { name: /Saved reports/ }).selectOption('1')
    await main.getByText('Yahoo', { exact: true }).waitFor()
    await fits()
    await panel.click()
    await source.selectOption('bing')
    await end.fill('2024-03-03')
    await main.getByLabel(/I authorize this read/).check()
    await button('Continue to Bing').click()
    await main.getByText(/1\/7 days reported/).waitFor()
    await main.getByRole('link', { name: 'Source setup' }).click()
    await main.getByRole('link', { name: 'Preview a location' }).click()
    scope = businessScope
    await main.getByLabel('Business Profile location ID').fill('1234')
    await end.fill('2024-03-03')
    await main.getByLabel(/I manage this location/).check()
    await button('Continue to Google').click()
    assert.equal(writes.length, 3)
    await main.getByLabel(/I understand that business.manage/).check()
    await button('Continue to Google').click()
    const listing = main.getByRole('region', { name: 'Daily Business Profile measurements' })
    await listing.getByText('2024-02-29').waitFor()
    assert.equal(await listing.getByText('0', { exact: true }).count(), 1)
    assert.equal(await listing.getByText('Unknown', { exact: true }).count(), 60)
    assert.equal(await button('Traffic CSV').count(), 0)
    assert.equal(await button('Report JSON').count(), 0)
    await fits()
    await button('Discard preview').click()
    await main.getByText(/1\/7 days reported/).waitFor()
    await page.goBack()
    await main.getByText(/already opened/).waitFor()
    assert.equal(store.dashboard(1, 1).evidence.length, 3)
    assert.deepEqual(writes.map(path => path.split('/').at(-1)), ['google', 'traffic', 'bing', 'google'])
    assert.equal(calls.length, 8)
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test('index history in Chrome compares repeated selections and leads to an approved, byte-preserving fix for the chosen URL', async t => {
  const site = 'https://site.example.org/'
  const pageUrl = site + 'news'
  const property = 'sc-domain:example.org'
  const source = '\uFEFF<!doctype html>\r\n<html lang="en"><head><title>News</title>\r\n' +
    '<link rel="canonical" href="/news"><meta name="robots" content="noindex, nofollow">\r\n</head><body>browser-only</body></html>'
  const reads: string[] = []
  let round = 0
  const { store, origin, signup } = await local(t, {
    SITEFOLD_GOOGLE_CLIENT_ID: 'fixture', SITEFOLD_GOOGLE_CLIENT_SECRET: 'fixture',
  }, async (input, options) => {
    const target = new URL(String(input))
    if (target.pathname === '/token') {
      round++
      return Response.json({ access_token: 'fixture' })
    }
    if (target.hostname === 'www.googleapis.com') return Response.json({ siteUrl: property, permissionLevel: 'siteOwner' })
    const { inspectionUrl: url } = JSON.parse(String(options?.body))
    reads.push(url)
    const indexed = url === pageUrl ? round !== 2 : url === site + 'second' && round > 1
    return Response.json({ inspectionResult: { indexStatusResult: {
      verdict: indexed ? 'PASS' : 'NEUTRAL', googleCanonical: url, lastCrawlTime: '2024-10-01T04:00:00Z',
      coverageState: indexed ? 'Submitted and indexed' : url === pageUrl ? '=1+1' : 'Excluded by noindex tag',
      indexingState: indexed ? 'INDEXING_ALLOWED' : 'BLOCKED_BY_META_TAG', pageFetchState: 'SUCCESSFUL',
    } } })
  })
  const cookie = await signup('history-owner')
  const audit = await auditWebsite(site, 3, false, () => {}, async url => ({
    status: ['/', '/news', '/second'].includes(url.pathname) ? 200 : 404, ttfbMs: 1, headers: { 'content-type': 'text/html' },
    body: url.href === pageUrl ? source.slice(1) : `<html><head><link rel="canonical" href="${url.href}">
      <meta name="robots" content="noindex"></head><body><a href="/news">News</a><a href="/second">Second</a></body></html>`,
  }))
  store.complete(store.reserve(1, site, 3, false).id, audit)
  const browser = await chromium.launch({ channel: process.env.SITEFOLD_BROWSER === 'msedge' ? 'msedge' : 'chrome', chromiumSandbox: true })
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 780 } })
    page.setDefaultTimeout(10_000)
    const errors: string[] = []
    await offlineOAuth(page, origin, errors, cookie)
    const main = page.getByRole('main')
    const button = (name: string) => main.getByRole('button', { name, exact: true })
    const heading = (name: string) => main.getByRole('heading', { name, exact: true })
    const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()!.width)
    async function download(name: string, filename: string) {
      const pending = page.waitForEvent('download')
      await button(name).click()
      const file = await pending
      assert.equal(file.suggestedFilename(), filename)
      return readFile(await file.path())
    }
    async function authorize() {
      assert.ok(await button('Continue to Google').isDisabled())
      await page.getByLabel(/I reviewed the full selection/).check()
      await button('Continue to Google').click()
    }
    await page.goto(`${origin}/#1/indexing/1`)
    await main.getByText(/No index reports yet/).waitFor()
    await page.getByLabel(/I reviewed the full selection/).check()
    await button('Select all 3 matches').click()
    assert.ok(await button('Continue to Google').isDisabled())
    await page.getByLabel(/I reviewed the full selection/).check()
    await page.getByLabel('Search Console property').fill(property)
    await main.getByText('1 property check + up to 3 URL inspections').waitFor()
    await fits()
    assert.equal(round, 0)
    await authorize()
    await heading('First report on this property').waitFor()
    assert.deepEqual(reads, [site, pageUrl, site + 'second'])
    await fits()
    await button('Repeat selection').click()
    assert.equal(await page.getByLabel('Search Console property').inputValue(), property)
    await authorize()
    await heading('Changes from #1 to #2').waitFor()
    assert.deepEqual(await main.locator('.crawl-stats dd').allTextContents(), ['1', '1', '0', '1', '0', '0'])
    await page.getByLabel('Index change').selectOption('lost')
    await page.getByLabel('Status in #2').selectOption('indexed')
    await main.getByText(/0 of 3 URLs/).waitFor()
    assert.equal(await button('Export filtered CSV').count(), 0)
    await page.getByLabel('Status in #2').selectOption('excluded')
    await page.getByLabel('Search URL, coverage or review step').fill('noindex')
    const csv = (await download('Export filtered CSV', 'sitefold-index-2.csv')).toString()
    assert.equal(csv.trimEnd().split('\r\n').length, 2)
    assert.match(csv, /\/news,Deindexed,Check noindex,1,2,/)
    assert.ok(csv.includes(`,Excluded,NEUTRAL,'=1+1,2024-10-01T04:00:00Z,SUCCESSFUL,,BLOCKED_BY_META_TAG,${pageUrl},`))
    assert.doesNotMatch(csv, /second|browser-only/)
    await button('/news').press('Enter')
    await main.getByText(/Google crawled before this audit/).waitFor()
    assert.ok(await heading('URL history / Deindexed').evaluate(el => el === document.activeElement))
    const repair = main.getByRole('link', { name: 'Review HTML fix' })
    await page.getByLabel('Intended state').selectOption('exclude')
    await main.getByText(/Keep the intentional exclusion/).waitFor()
    assert.equal(await repair.count(), 0)
    await page.getByLabel('Intended state').selectOption('public')
    await repair.waitFor()
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 820 })
      await fits()
    }
    await repair.click()
    await heading('Source review').waitFor()
    assert.equal(await page.getByLabel('Audited URL').inputValue(), pageUrl)
    assert.equal(await page.getByLabel('Finding to investigate').inputValue(), 'noindex')
    await page.getByLabel(/I am authorized to review/).check()
    await page.getByLabel('Or select files').setInputFiles({ name: 'news.html', mimeType: 'text/html', buffer: Buffer.from(source) })
    await button('Inspect source').click()
    await page.getByLabel(/I confirm this is the public/).check()
    await button('Build and test patch').click()
    await main.getByText(/Generic robots meta exclusions: 1 before, 0 after/).first().waitFor()
    assert.equal(await button('Download corrected HTML').count(), 0)
    await page.getByLabel(/I checked the route/).check()
    const corrected = await download('Download corrected HTML', 'sitefold-corrected-news.html')
    assert.deepEqual(corrected, Buffer.from(source.replace('noindex, nofollow', 'index, nofollow')))
    assert.match((await download('Rollback patch', 'sitefold-rollback.patch')).toString(), /\+.*noindex, nofollow/)
    await page.getByLabel(/I confirm this is the public/).uncheck()
    assert.equal(await button('Download corrected HTML').count(), 0)
    await page.goto(`${origin}/#1/indexing/1/2`)
    await button('Repeat selection').click()
    await authorize()
    await heading('Changes from #2 to #3').waitFor()
    await button('/news').click()
    const timeline = main.getByRole('region', { name: 'Index timeline' })
    await timeline.getByText('Reindexed since #2').waitFor()
    assert.equal(await timeline.locator('tbody tr').count(), 3)
    await main.getByRole('combobox', { name: 'Earlier report' }).selectOption('1')
    await heading('Changes from #1 to #3').waitFor()
    await main.getByRole('combobox', { name: 'Index report' }).selectOption('2')
    await button('/news').click()
    await main.getByText(/not the latest selection/).waitFor()
    await page.getByLabel('Intended state').selectOption('public')
    assert.equal(await repair.count(), 0)
    store.complete(store.reserve(1, site, 3, false).id, audit)
    await page.goto(`${origin}/#1/review/1/source/1-2-noindex`)
    await page.reload()
    await main.getByText(/selected audit or finding has changed/).waitFor()
    assert.equal(await main.locator('input[type=file]').count(), 0)
    assert.equal(round, 3)
    assert.equal(reads.length, 9)
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test('paging a large index selection does not submit it and stopping preserves only the attempted check', async t => {
  const site = 'https://index.example.org/'
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  let reads = 0
  const { store, origin, signup } = await local(t, {
    SITEFOLD_GOOGLE_CLIENT_ID: 'fixture', SITEFOLD_GOOGLE_CLIENT_SECRET: 'fixture',
  }, async input => {
    const target = new URL(String(input))
    if (target.pathname === '/token') return Response.json({ access_token: 'fixture' })
    if (target.hostname === 'www.googleapis.com') return Response.json({ siteUrl: site, permissionLevel: 'siteOwner' })
    reads++
    await pending
    return Response.json({ inspectionResult: { indexStatusResult: { verdict: 'NEUTRAL', indexingState: 'BLOCKED_BY_HTTP_HEADER' } } })
  })
  const cookie = await signup('batch-owner')
  const locations = Array.from({ length: 2000 }, (_, i) => `<url><loc>${site}item-${i + 1}</loc></url>`).join('')
  const audit = await auditWebsite(site, 5000, false, () => {}, async url => {
    if (url.pathname === '/sitemap.xml') return { status: 200, headers: { 'content-type': 'application/xml' },
      body: `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locations}</urlset>`, ttfbMs: 1 }
    return { status: url.href === site ? 200 : 404, ttfbMs: 1, headers: { 'content-type': 'text/html' },
      body: '<html><head><link rel="canonical" href="/"><meta name="robots" content="noindex"></head></html>' }
  })
  store.complete(store.reserve(1, site, 5000, false).id, audit)
  const browser = await chromium.launch({ channel: process.env.SITEFOLD_BROWSER === 'msedge' ? 'msedge' : 'chrome', chromiumSandbox: true })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 820 } })
    page.setDefaultTimeout(10_000)
    const errors: string[] = []
    await offlineOAuth(page, origin, errors, cookie)
    const button = (name: string) => page.getByRole('main').getByRole('button', { name, exact: true })
    await page.goto(`${origin}/#1/indexing/1`)
    await button('Select matches 2001 to 2001').click()
    await page.getByLabel(site + 'item-2000', { exact: true }).waitFor()
    await button('Select matches 1 to 2000').click()
    await page.getByLabel(/I reviewed the full selection/).check()
    await button('Next').click()
    await page.getByText('41 to 80 of 2000').waitFor()
    const filter = page.getByLabel('Filter eligible URLs')
    await filter.fill('item-2000')
    await filter.press('Enter')
    assert.ok(await page.getByLabel(site + 'item-2000', { exact: true }).isDisabled())
    assert.equal(reads, 0)
    await button('Continue to Google').click()
    await page.getByRole('progressbar', { name: 'Inspection progress' }).waitFor()
    const stopped = page.waitForResponse(r => r.url().endsWith('/stop'))
    await button('Stop after current URL').click()
    assert.equal((await stopped).status(), 202)
    release()
    await page.getByText(/Stopped by the owner/).waitFor()
    await button('/').click()
    await page.getByLabel('Intended state').selectOption('public')
    await page.getByText(/HTML patch cannot remove an HTTP header/).waitFor()
    assert.equal(await page.getByRole('link', { name: 'Review HTML fix' }).count(), 0)
    await button('Select 1999 failed or skipped URLs').click()
    await page.getByText('1 property check + up to 1999 URL inspections').waitFor()
    assert.ok(await button('Continue to Google').isDisabled())
    assert.equal(reads, 1)
    assert.deepEqual(errors, [])
  } finally {
    release()
    await browser.close()
  }
})

async function createAndStart(page: Page, name: string, url: string) {
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.getByLabel('Username').fill(name)
  await page.getByLabel('Password').fill(randomUUID())
  await page.getByRole('dialog').getByRole('button', { name: 'Create account' }).click()
  await page.getByRole('button', { name: 'New audit' }).click()
  await page.getByLabel('Website URL', { exact: true }).fill(url)
}

async function startAudit(page: Page) {
  await page.getByLabel(/I have permission to check/).check()
  await page.getByRole('button', { name: 'Start audit', exact: true }).click()
}

test('mobile browser can create a local account, filter, open a finding, rerun, compare, download and import', async t => {
  const { origin } = await local(t)
  const browser = await chromium.launch({ channel: process.env.SITEFOLD_BROWSER === 'msedge' ? 'msedge' : 'chrome', chromiumSandbox: true })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(10_000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await page.goto(origin)
    await createAndStart(page, 'sample-owner', exampleUrl)
    await startAudit(page)
    await page.getByRole('heading', { name: 'Findings by priority' }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
    await page.getByLabel('Filter by priority').selectOption('High')
    assert.equal(await page.locator('.issue-header').count(), 2)
    await page.locator('.issue-header').first().click()
    assert.match(await page.locator('.issue-details').innerText(), /How to fix/)
    await button('Run again').click()
    await startAudit(page)
    await page.waitForURL('**/report/2')
    await button('Compare').click()
    await page.getByText(/Comparing 4 shared HTML/).waitFor()
    const event = page.waitForEvent('download')
    await button('Export PDF').click()
    const download = await event
    const bytes = await readFile(await download.path())
    assert.match(bytes.subarray(0, 8).toString(), /^%PDF-/)
    assert.match(bytes.subarray(-10).toString(), /%%EOF/)
    await page.setViewportSize({ width: 1280, height: 820 })
    await page.getByRole('link', { name: 'Search Console' }).click()
    for (const [label, filename] of [['Prior CSV', 'prior.csv'], ['Current CSV', 'current.csv'], ['Window receipts JSON', 'windows.json']] as const) {
      const data = await readFile(resolve(import.meta.dirname, '..', '..', 'tests', 'fixtures', 'gsc', filename), 'utf8')
      await page.getByLabel(label).setInputFiles({ name: filename, mimeType: filename.endsWith('.json') ? 'application/json' : 'text/csv',
        buffer: Buffer.from(data.replaceAll('example.test', 'example.org')) })
    }
    await button('Analyze & save').click()
    await page.getByRole('heading', { name: 'Observed traffic' }).waitFor()
    assert.match(await page.locator('table').innerText(), /-30/)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})

test('the browser can pause, resume and cancel a Full crawl and inspect the completed Atlas inventory', async t => {
  const { origin, store } = await local(t)
  const browser = await chromium.launch({ channel: process.env.SITEFOLD_BROWSER === 'msedge' ? 'msedge' : 'chrome', chromiumSandbox: true })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(15_000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      errors.push('Unexpected external request')
      return route.abort()
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    await page.goto(origin)
    await createAndStart(page, 'atlas-owner', atlasUrl)
    await page.getByLabel('Page limit').selectOption('5000')
    assert.equal(await page.getByLabel('Page limit').inputValue(), '5000')
    assert.equal(await page.getByLabel(/Follow sitemap indexes/).isChecked(), true)
    await startAudit(page)
    await button('Pause audit').click()
    await button('Resume audit').waitFor()
    const checkpoint = store.dashboard(1, 1).runs[0]!.crawl!.counts
    assert.ok(checkpoint.checked > 0 && checkpoint.queued > 0)
    assert.ok(await button('Resume audit').isDisabled())
    await page.getByLabel(/I still have permission/).check()
    await button('Resume audit').click()
    await page.getByText(/1201 of 1201 discovered URLs recorded/).waitFor({ timeout: 60_000 })
    const audit = store.report(1, 1)
    assert.equal(audit.coverage?.resumed, true)
    assert.equal(new Set(audit.pages.map(p => p.url)).size, 1201)
    await page.getByRole('button', { name: /^Pages/ }).click()
    assert.equal(await page.locator('.page-details').count(), 40)
    await page.locator('.depth-chart').getByRole('button', { name: /2 hops/ }).click()
    await page.getByText(/1188 of 1201 records/).waitFor()
    await button('Next').press('Enter')
    await page.getByText('41 to 80 of 1188').waitFor()
    await page.getByLabel('Filter URL, title or HTTP status').fill('region-3/trail-12')
    assert.equal(await page.locator('.page-details').count(), 1)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
    await button('Run again').click()
    await startAudit(page)
    await button('Cancel audit').click()
    await button('Confirm cancellation').click()
    await page.getByText(/Cancelled. No report generated/).waitFor()
    assert.equal(store.dashboard(1, 1).runs[0]!.state, 'cancelled')
    assert.equal(store.reportHistory(1, 1).length, 1)
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test('specialists, question follow-ups, local patch review and monitoring exports work in the built UI', async t => {
  const { origin, store } = await local(t)
  const root = await mkdtemp(resolve(tmpdir(), 'sitefold-source-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  await mkdir(resolve(root, 'about'))
  await writeFile(resolve(root, 'about', 'index.html'), aboutSource.replace('<body>', '<body><!--browser-only-->'))
  await writeFile(resolve(root, 'package.json'), '{"scripts":{"test":"browser-only"}}')
  const password = randomUUID()
  await store.authenticate(true, 'specialist', password)
  for (const limit of [1, 5]) {
    const job = store.reserve(1, exampleUrl, limit, false)
    store.complete(job.id, await fixtureAudit(exampleUrl, limit))
  }
  store.fail(store.reserve(1, exampleUrl, 5, false).id, 'Synthetic check stopped')
  store.complete(store.reserve(1, peerUrl, 5, false).id, await fixtureAudit(peerUrl))
  const searchId = store.save(1, 1, await exampleEvidence('search'), 'Local import')
  store.save(1, 1, await exampleEvidence('citations'), 'Local import')
  const browser = await chromium.launch({ channel: process.env.SITEFOLD_BROWSER === 'msedge' ? 'msedge' : 'chrome', chromiumSandbox: true })
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 820 } })
    page.setDefaultTimeout(12_000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => {
      const request = route.request()
      if (request.postData()?.includes('browser-only')) errors.push('Local content sent to server')
      if (new URL(request.url()).origin === origin) return route.continue()
      errors.push('Unexpected external request')
      return route.abort()
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const download = async (label: string) => {
      const event = page.waitForEvent('download')
      await button(label).click()
      return readFile(await (await event).path(), 'utf8')
    }
    const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()!.width)
    await page.goto(origin)
    await button('Sign in').click()
    await page.getByLabel('Username').fill('specialist')
    await page.getByLabel('Password').fill(password)
    await page.getByRole('dialog').getByRole('button', { name: 'Sign in' }).click()
    await button('New audit').waitFor()
    await page.goto(`${origin}/#1/review/1/experts`)
    await page.getByLabel('Other website and audit').selectOption('4')
    await page.getByText(/Compare with harbor\.example\.org/).waitFor()
    await page.getByLabel('Target topics (one per line)').fill('Guides\nHarbor walks')
    await page.getByText('Overlap candidate').waitFor()
    await page.getByText(/Other site: 1/).waitFor()
    await page.getByText(/Matched changes: -25 clicks/).waitFor()
    assert.match(await download('Download editorial plan'), /Harbor walks - Potential gap/)
    await fits()
    await button('UX & marketing').press('Enter')
    await page.getByLabel('Landing page').selectOption(exampleUrl + 'about')
    await page.getByText('0/1', { exact: true }).waitFor()
    await button('Performance').click()
    await page.getByRole('heading', { name: 'Loading bottlenecks' }).waitFor()
    await button('AI visibility').click()
    await page.getByText(/3 cited of 4 assessed/).waitFor()
    let release!: () => void
    const delay = new Promise<void>(resolve => { release = resolve })
    await page.route(`${origin}/api/workspaces/1/evidence/${searchId}`, async route => {
      await delay
      await route.continue()
    }, { times: 1 })
    await button('Ask Sitefold').click()
    await page.getByLabel('Question', { exact: true }).fill('Show search traffic')
    assert.ok(await button('Ask').isDisabled())
    assert.ok(await button('What changed?').isDisabled())
    release()
    await button('Ask').click()
    await page.getByText(/-30 clicks change in exported rows/).waitFor()
    await page.getByLabel('Question', { exact: true }).fill('Explain the title browser-only')
    await button('Ask').click()
    await button('Generate the code for this fix').click()
    await page.locator('article .code-preview').waitFor()
    await page.locator('article').first().getByRole('button', { name: 'Source review' }).click()
    await page.getByText(/No source selected/).waitFor()
    assert.equal(await page.getByLabel('Proposed title').count(), 0)
    assert.equal(await page.locator('input[type=file]').count(), 0)
    await fits()
    await page.getByLabel(/I am authorized to review/).check()
    // Chrome on Linux does not dispatch input for an automated folder upload at a 320 px viewport.
    await page.setViewportSize({ width: 400, height: 820 })
    await page.getByLabel('Project folder').setInputFiles(root)
    await page.getByText(/package.json: test/).waitFor()
    await page.setViewportSize({ width: 320, height: 820 })
    await button('Inspect source').click()
    await page.getByLabel('Proposed title').fill('About browser-only & Co')
    await button('Build and test patch').click()
    await page.getByText(/Missing or empty page title: 1 before, 0 after/).first().waitFor()
    await page.getByText('Compare all 9 checks').press('Enter')
    await page.getByText(/HTML reparse passed/).waitFor()
    const table = page.getByRole('table', { name: 'Offline repair checks' })
    const unchanged = table.getByRole('row').filter({ hasText: 'Restricted zoom' })
    assert.deepEqual(await unchanged.getByRole('cell').allTextContents(), ['1', '1'])
    await fits()
    assert.equal(await button('Download patch').count(), 0)
    assert.equal(await button('Download check report').count(), 0)
    assert.equal(await button('Download corrected HTML').count(), 0)
    await page.getByLabel(/I checked the route/).check()
    assert.match(await download('Download corrected HTML'), /<title>About browser-only &amp; Co<\/title>/)
    assert.match(await download('Download patch'), /--- a\/about\/index.html[\s\S]*\+.*<title>About browser-only &amp; Co/)
    assert.match(await download('Rollback patch'), /-.*<title>About browser-only &amp; Co/)
    const proof = await download('Download check report')
    assert.match(proof, /Missing or empty page title: 1 -> 0/)
    assert.match(proof, /Restricted zoom: 1 -> 1/)
    assert.doesNotMatch(proof, /browser-only|index\.html|<title>|example\.org/)
    await page.getByLabel('Proposed title').fill('Changed after approval')
    assert.equal(await button('Download patch').count(), 0)
    assert.equal(await button('Download corrected HTML').count(), 0)
    assert.equal(await table.count(), 0)
    assert.equal(await button('Download check report').count(), 0)
    await fits()
    await button('Disconnect source').click()
    const consent = page.getByLabel(/I am authorized to review/)
    await consent.check()
    await page.evaluate(() => {
      const read = File.prototype.arrayBuffer
      File.prototype.arrayBuffer = async function () {
        File.prototype.arrayBuffer = read
        const bytes = read.call(this)
        await new Promise<void>(done => document.addEventListener('finish-read', () => done(), { once: true }))
        return bytes
      }
    })
    await page.setViewportSize({ width: 400, height: 820 })
    await page.getByLabel('Project folder').setInputFiles(root)
    await page.getByText('Reading project signals...').waitFor()
    await consent.uncheck()
    await consent.check()
    await page.evaluate(() => document.dispatchEvent(new Event('finish-read')))
    await page.getByLabel('Or select files').setInputFiles({ name: 'about.tsx', mimeType: 'text/plain', buffer: Buffer.from('export const metadata = {}') })
    await button('Inspect source').click()
    assert.equal(await page.getByText(/package.json: test/).count(), 0)
    await page.getByText(/Head and metadata: lines 1/).waitFor()
    assert.equal(await button('Build and test patch').count(), 0)
    await page.setViewportSize({ width: 1280, height: 820 })
    await page.getByRole('link', { name: /Monitoring/ }).click()
    await page.getByText(/Audit failed: Synthetic check stopped/).waitFor()
    await button('Website trends').first().click()
    await button('Mark reviewed').click()
    await button('Open (0)').waitFor()
    await button('Reviewed').click()
    await page.getByText(/Audit failed: Synthetic check stopped/).waitFor()
    assert.equal(await page.locator('.trend.pages rect').count(), 2)
    assert.equal((await download('Export trends CSV')).split('\r\n').length, 3)
    await button('weekly').click()
    await page.getByLabel('Schedule limit').selectOption('1000')
    await page.getByLabel(/I authorize weekly checks/).check()
    await button('Save schedule').click()
    await page.getByText(/weekly \/ Next:/).waitFor()
    assert.equal(store.site(1, 1).limitPages, 1000)
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test('client reports escape page and branding text and include approved comparison and plan evidence', async () => {
  const audit = await fixtureAudit()
  const peer = await fixtureAudit(peerUrl)
  audit.pages[0]!.findings[0]!.evidence = '<img src="https://outside.test/">'
  const standard = printable(audit, '<Sample & Co>')
  assert.doesNotMatch(standard, /harbor\.example\.org|<img|<Sample/)
  assert.match(standard, /&lt;Sample &amp; Co&gt;/)
  assert.match(standard, /&lt;img src=&quot;/)
  const compared = printable(audit, '', peer)
  assert.match(compared, /Competitor comparison/)
  assert.match(compared, /1\/4 \(25%\)/)
  assert.match(compared, /Action plan/)
  assert.match(compared, /Rollback:/)
  assert.match(compared, /With Product markup: 1/)
  assert.match(compared, /Technical appendix/)
  const large = structuredClone(audit)
  large.pages = Array.from({ length: 5000 }, (_, i) => ({ ...audit.pages[0]!, url: `${exampleUrl}path-${i}` }))
  const bounded = printable(large, '')
  assert.match(bounded, /First 50 of 5000 records in collection order, first 50 of 5000 listed findings/)
  assert.doesNotMatch(bounded, /path-50\b|path-4999/)
})

test('site review connects each website to its own evidence, local drafts, tasks and later retests', async t => {
  const { origin, store } = await local(t)
  const password = randomUUID()
  await store.authenticate(true, 'review-team', password)
  for (const url of [exampleUrl, peerUrl]) {
    const job = store.reserve(1, url, 5, false)
    store.complete(job.id, await fixtureAudit(url))
  }
  store.save(1, 1, await exampleEvidence('search'), 'Local import')
  store.save(1, 1, await exampleEvidence('inventory'), 'Local import')
  store.save(1, 1, await exampleEvidence('citations'), 'Local import')
  const browser = await chromium.launch({ channel: process.env.SITEFOLD_BROWSER === 'msedge' ? 'msedge' : 'chrome', chromiumSandbox: true })
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 800 } })
    page.setDefaultTimeout(10_000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      errors.push('Unexpected external request')
      return route.abort()
    })
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()!.width)
    const main = page.getByRole('main')
    await page.goto(origin)
    await button('Sign in').click()
    await page.getByLabel('Username').fill('review-team')
    await page.getByLabel('Password').fill(password)
    await page.getByRole('dialog').getByRole('button', { name: 'Sign in' }).click()
    await page.locator('.site-card').filter({ hasText: 'example.org' }).filter({ hasNotText: 'harbor' }).getByRole('link', { name: 'Site review' }).click()
    await page.getByText('100 to 70 observed clicks').waitFor()
    await page.getByText(/3 matched \/ 2 mismatched/).waitFor()
    await page.getByText(/3\/4 cited, 1 excluded/).waitFor()
    await fits()
    await button('Review fix').click()
    await page.getByText('Proposed change:', { exact: true }).first().waitFor()
    await button('Track fix').first().waitFor()
    const download = page.waitForEvent('download')
    await button('Download repair brief').click()
    assert.match(await readFile(await (await download).path(), 'utf8'), /Rollback:/)
    await fits()
    await button('Growth lab').click()
    await page.getByLabel('Eligible sessions').fill('100')
    await page.getByLabel('Sessions started').fill('20')
    await page.getByLabel('Sessions completed').fill('21')
    await page.getByText(/completions cannot exceed starts/).waitFor()
    await page.getByLabel('Sessions completed').fill('5')
    assert.match(await page.locator('.funnel-results').innerText(), /25%/)
    await page.getByRole('button', { name: /Online sales/ }).click()
    assert.equal(await page.getByLabel('Eligible sessions').inputValue(), '')
    await page.getByText(/With a non-empty offers object: 1/).waitFor()
    await page.getByRole('button', { name: /Readership/ }).press('Enter')
    await fits()
    await button('/guides').click()
    await page.getByLabel('Meta description').fill('Guide "><img src="https://other.test/">&')
    const code = await page.locator('.code-preview').textContent()
    assert.match(code!, /&quot;&gt;&lt;img/)
    assert.equal(await main.locator('img').count(), 0)
    await fits()
    await page.locator('.map-link').filter({ hasText: '/map' }).click()
    assert.equal(await page.getByLabel('Page in this audit').inputValue(), exampleUrl + 'map')
    await page.setViewportSize({ width: 1280, height: 820 })
    await page.goto(`${origin}/#1/review/1`)
    await page.getByText('100 to 70 observed clicks').waitFor()
    await main.getByRole('link', { name: 'Add Search Console evidence' }).click()
    assert.equal(await page.getByRole('combobox', { name: 'Website', exact: true }).inputValue(), '1')
    await page.goBack()
    await page.getByLabel('Review website').selectOption('2')
    await page.getByText(/No Search Console evidence attached/).waitFor()
    assert.doesNotMatch(await main.innerText(), /100 to 70/)
    await page.getByLabel('Review website').selectOption('1')
    await page.getByText('100 to 70 observed clicks').waitFor()
    await button('Fix queue').click()
    const task = page.locator('.fix').filter({ hasText: 'Provide one descriptive page title' })
    await task.locator('summary').click()
    await task.getByLabel('Task stage').selectOption('Ready for retest')
    await task.getByRole('button', { name: 'Track fix' }).click()
    await task.locator('summary').getByText(/Waiting for an audit after #1/).waitFor()
    await page.reload()
    await page.getByLabel('Show tasks').selectOption('Tracked')
    assert.equal(await page.locator('.fix').count(), 1)
    await button('Run again').click()
    await page.getByLabel('Page limit').selectOption('1')
    await startAudit(page)
    await page.waitForURL('**/report/3')
    await main.getByRole('link', { name: 'Site review' }).click()
    await page.getByText(/Shared HTML pages checked: 1/).waitFor()
    await button('Fix queue').click()
    await task.locator('summary').getByText(/0 seen again \/ 0 not seen \/ 1 unverified/).waitFor()
    await fits()
    assert.equal(store.usage(1), 3)
    await page.route(`${origin}/api/workspaces/1`, route => {
      const legacy = store.dashboard(1, 1)
      for (const site of legacy.sites) delete site.tracked
      return route.fulfill({ json: legacy })
    })
    await page.reload()
    await page.getByText(/Restart the updated Sitefold server/).waitFor()
    await button('Download repair brief').waitFor()
    assert.equal(await page.getByLabel('Task stage').count(), 0)
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
})

test('dashboard runs a private replay, adds a reviewed AI draft, compares saved sites and prints a client report', async t => {
  let drafts = 0
  let checks = 0
  const { origin, store } = await local(t, { SITEFOLD_OLLAMA_MODEL: 'fixture' }, async url => {
    if (String(url) === 'http://127.0.0.1:11434/api/tags') {
      checks++
      return Response.json({ models: [{ name: 'fixture' }] })
    }
    assert.equal(String(url), 'http://127.0.0.1:11434/api/generate')
    drafts++
    const suggestions = [{ code: 'title', action: 'Replace the title placeholder.', verify: 'Check the published title.' }]
    return Response.json({ done: true, response: JSON.stringify({ suggestions }) })
  })
  const browser = await chromium.launch({ channel: process.env.SITEFOLD_BROWSER === 'msedge' ? 'msedge' : 'chrome', chromiumSandbox: true })
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 780 } })
    page.setDefaultTimeout(15_000)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    const button = (name: string) => page.getByRole('button', { name, exact: true })
    const fits = async () => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), page.viewportSize()!.width)
      assert.equal(await page.locator('.tabs, .comparison-table').evaluateAll(nodes =>
        nodes.every(el => el.scrollWidth <= el.clientWidth + 1)), true)
    }
    await page.goto(origin)
    await page.getByRole('link', { name: 'Connection guide' }).click()
    await page.getByText(origin + '/api/google/callback', { exact: true }).waitFor()
    assert.equal(await page.locator('main input').count(), 0)
    assert.equal(await button('Check local model').count(), 0)
    const refresh = page.waitForResponse(origin + '/api/session')
    await button('Recheck settings').click()
    assert.equal((await refresh).status(), 200)
    await page.getByText(/Settings refreshed/).waitFor()
    const setup = page.waitForEvent('download')
    await button('Download setup checklist').click()
    const checklist = await readFile(await (await setup).path(), 'utf8')
    assert.ok(checklist.includes(origin + '/api/google/callback'))
    assert.match(checklist, /Local AI drafts \| Settings found/)
    assert.match(checklist, /Search Console \| Not configured/)
    assert.doesNotMatch(checklist, /fixture/)
    assert.equal(checks, 0)
    await fits()
    await page.goBack()
    await createAndStart(page, 'replay-owner', exampleUrl)
    await page.getByLabel(/Run offline Lighthouse/).check()
    await page.getByLabel(/Follow sitemap indexes/).check()
    await startAudit(page)
    await button('View Lighthouse and rendered HTML').waitFor({ timeout: 65_000 })
    await button('View Lighthouse and rendered HTML').click()
    await page.getByRole('heading', { name: 'Offline Lighthouse' }).waitFor()
    assert.match(await page.locator('.comparison-table').first().innerText(), /Discover a coastal city/)
    assert.equal(store.report(1, 1).browser?.html.missingAlt, 0)
    await fits()
    await button('Action plan').click()
    assert.equal(drafts, 0)
    await button('Draft with local AI').click()
    await page.getByText('Replace the title placeholder.').waitFor()
    assert.equal(drafts, 1)
    assert.equal(checks, 1)
    await fits()
    assert.doesNotMatch(JSON.stringify(store.report(1, 1)), /title placeholder/)
    await page.getByRole('main').getByRole('link', { name: 'Site review' }).click()
    await button('Specialists').click()
    await button('UX & marketing').click()
    assert.equal(await page.locator('.wireframe').count(), 3)
    await fits()
    await button('Ask Sitefold').click()
    await page.getByLabel('Follow-up finding').selectOption('title')
    await button('Generate the code for this fix').click()
    await button('Add local AI perspective').click()
    await page.getByText('Replace the title placeholder.').waitFor()
    assert.equal(drafts, 2)
    await page.setViewportSize({ width: 1280, height: 820 })
    await page.getByRole('link', { name: 'Team & plan' }).click()
    await page.getByRole('link', { name: 'Setup guide' }).click()
    await button('Check local model').click()
    await page.getByText(/Model listed/).waitFor()
    assert.doesNotMatch(await page.locator('main').innerText(), /fixture/)
    assert.equal(checks, 3)
    assert.equal(drafts, 2)
    await page.getByRole('link', { name: 'Team & plan' }).click()
    await page.getByRole('button', { name: /^Studio/ }).click()
    await page.getByLabel('White-label PDF name').fill('Sample & Co')
    await button('Save settings').click()
    await page.getByText('Workspace settings saved.').waitFor()
    await page.getByRole('link', { name: 'Websites', exact: true }).click()
    await button('New audit').click()
    await page.getByLabel('Website URL', { exact: true }).fill(peerUrl)
    await page.getByLabel('Page limit').selectOption('100')
    assert.equal(await page.getByLabel(/Run offline Lighthouse/).isChecked(), false)
    await startAudit(page)
    await page.waitForURL('**/report/2')
    await button('Compare').click()
    await page.getByLabel('Other website and audit').selectOption('1')
    await page.getByText('example.org', { exact: true }).waitFor()
    assert.equal(store.report(1, 2).limitPages, 100)
    assert.equal(store.report(1, 2).browser, undefined)
    assert.match(await page.locator('.comparison-table').innerText(), /1\/4 \(25%\)/)
    await fits()
    const event = page.waitForEvent('download')
    await button('Export comparison PDF').click()
    const download = await event
    const bytes = await readFile(await download.path())
    assert.equal(download.suggestedFilename(), 'website-comparison.pdf')
    assert.match(bytes.toString('latin1'), /\/Type\s*\/Pages\b/)
    assert.match(bytes.subarray(-10).toString(), /%%EOF/)
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
