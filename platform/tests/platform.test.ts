import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import test from 'node:test'
import type { TestContext } from 'node:test'
import { chromium } from 'playwright-core'
import { createApp } from '../src/api.ts'
import { auditWebsite } from '../src/audit.ts'
import { atlasUrl, exampleUrl, peerUrl } from '../src/contracts.ts'
import { exampleEvidence } from '../src/example.ts'
import { trendCsv } from '../src/monitoring.ts'
import { printable } from '../src/pdf.ts'
import { aboutSource } from '../src/sampleSource.ts'
import { Store } from '../src/store.ts'

async function local(t: TestContext, env: NodeJS.ProcessEnv = {}, provider?: typeof fetch) {
  const store = new Store(':memory:')
  const server = createServer()
  await new Promise<void>(ready => server.listen(0, '127.0.0.1', ready))
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const origin = `http://127.0.0.1:${address.port}`
  const runtime = createApp(store, origin, env, provider)
  server.on('request', runtime.app)
  t.after(async () => {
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

test('mutations need a local origin, explicit authorization and the correct role; reports stay in the team', async t => {
  const { request, signup, runtime } = await local(t)
  const owner = await signup('studio')
  const other = await signup('tester')
  const team = 'workspaces/1'
  const audit = { url: exampleUrl, limitPages: 5, authorized: false, google: false }
  const run = `${team}/audits`
  assert.equal((await request(team, '')).status, 401)
  assert.equal((await request(team, other)).status, 404)
  assert.equal((await request(run, owner, audit, 'https://other.test')).status, 403)
  assert.equal((await request(run, owner, { ...audit, url: 'https://site.example.org' })).status, 403)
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
  assert.equal((await request('workspaces/2/sites/2/google', other, { checkOnly: true })).status, 400)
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
  const audit = await auditWebsite(exampleUrl, 5, false, () => {})
  const save = (report: typeof audit) => store.complete(store.reserve(1, report.url, report.limitPages, false).id, report)
  save(audit)
  save(await auditWebsite(peerUrl, 1, false, () => {}))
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
  save(await auditWebsite(exampleUrl, 1, false, () => {}))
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
  store.complete(job.id, await auditWebsite(exampleUrl, 5, false, () => {}))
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
    assert.deepEqual(settings, { type: 'web', dimensions: ['page'], dataState: 'final', aggregationType: 'byPage', rowLimit: 25000 })
    periods.push(`${startDate} to ${endDate}`)
    return Response.json({
      responseAggregationType: 'byPage', rows: [{ keys: ['https://site.example.org/'], clicks: periods.length, impressions: 20 }],
    })
  })
  const owner = await signup('search-owner')
  const path = 'workspaces/1/sites/1/google'
  const job = store.reserve(1, 'https://site.example.org/', 1, false)
  store.fail(job.id, 'No website request in the OAuth fixture')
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
  assert.equal(await callback(await start()), '/#1/search')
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
  assert.doesNotMatch(JSON.stringify(saved), /fixture|example\.org/)
  const interrupted = await start()
  await request('logout', owner, {})
  assert.match(await callback(interrupted), /Sign in/)
  assert.equal(store.dashboard(1, 1).evidence.length, 1)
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
  assert.equal((await request(path, owner, { command: 'resume' })).status, 202)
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
    assert.equal((await request(path, owner, { url, limitPages: 1000, authorized: false, google: false })).status, 202)
  }
  for (const command of ['pause', 'resume']) {
    assert.equal((await request(`${path}/2/control`, owner, { command })).status, 202)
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

test('mobile browser can filter, open a finding, create a local account, rerun, compare, download and import', async t => {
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
    await page.getByRole('heading', { name: 'Findings by priority' }).waitFor()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
    await page.getByLabel('Filter by priority').selectOption('High')
    assert.equal(await page.locator('.issue-header').count(), 2)
    await page.locator('.issue-header').first().click()
    assert.match(await page.locator('.issue-details').innerText(), /How to fix/)
    await button('New audit').click()
    await page.getByLabel('Username').fill('sample-owner')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('dialog').getByRole('button', { name: 'Create account' }).click()
    await button('Use the offline example instead').click()
    await button('Start audit').click()
    await button('Run again').click()
    await button('Start audit').click()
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
      await page.getByLabel(label).setInputFiles(resolve(import.meta.dirname, '..', '..', 'tests', 'fixtures', 'gsc', filename))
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
    await button('New audit').click()
    await page.getByLabel('Username').fill('atlas-owner')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('dialog').getByRole('button', { name: 'Create account' }).click()
    await button('Try Atlas (1,201 offline URLs)').click()
    assert.equal(await page.getByLabel('Page limit').inputValue(), '5000')
    assert.equal(await page.getByLabel(/Follow sitemap indexes/).isChecked(), true)
    await button('Start audit').click()
    await button('Pause audit').click()
    await button('Resume audit').waitFor()
    const checkpoint = store.dashboard(1, 1).runs[0]!.crawl!.counts
    assert.ok(checkpoint.checked > 0 && checkpoint.queued > 0)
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
    await button('Start audit').click()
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
    store.complete(job.id, await auditWebsite(exampleUrl, limit, false, () => {}))
  }
  store.fail(store.reserve(1, exampleUrl, 5, false).id, 'Synthetic check stopped')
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
    await page.goto(`${origin}/#0/review/1/experts`)
    await page.getByText(/Compare with harbor.test/).waitFor()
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
    await page.route(`${origin}/api/example/evidence/search`, async route => {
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
    await page.getByLabel('Proposed title').waitFor()
    assert.equal(await page.locator('input[type=file]').count(), 0)
    await fits()
    await button('Sign in').click()
    await page.getByLabel('Username').fill('specialist')
    await page.getByLabel('Password').fill(password)
    await page.getByRole('dialog').getByRole('button', { name: 'Sign in' }).click()
    await page.getByRole('main').getByRole('link', { name: 'Site review' }).click()
    await button('Source review').click()
    await page.getByLabel(/I am authorized to review/).check()
    await page.getByLabel('Project folder').setInputFiles(root)
    await page.getByText(/package.json: test/).waitFor()
    await button('Inspect source').click()
    await page.getByLabel('Proposed title').fill('About browser-only & Co')
    await button('Build and test patch').click()
    await page.getByText(/Missing or empty page title: 1 before, 0 after/).first().waitFor()
    await page.getByText('Compare all 8 checks').press('Enter')
    await page.getByText(/HTML reparse passed/).waitFor()
    const table = page.getByRole('table', { name: 'Offline repair checks' })
    const unchanged = table.getByRole('row').filter({ hasText: 'Restricted zoom' })
    assert.deepEqual(await unchanged.getByRole('cell').allTextContents(), ['1', '1'])
    await fits()
    assert.equal(await button('Download patch').count(), 0)
    assert.equal(await button('Download check report').count(), 0)
    await page.getByLabel(/I checked the route/).check()
    assert.match(await download('Download patch'), /--- a\/about\/index.html[\s\S]*\+.*<title>About browser-only &amp; Co/)
    assert.match(await download('Rollback patch'), /-.*<title>About browser-only &amp; Co/)
    const proof = await download('Download check report')
    assert.match(proof, /Missing or empty page title: 1 -> 0/)
    assert.match(proof, /Restricted zoom: 1 -> 1/)
    assert.doesNotMatch(proof, /browser-only|index\.html|<title>|example\.test/)
    await page.getByLabel('Proposed title').fill('Changed after approval')
    assert.equal(await button('Download patch').count(), 0)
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
  const audit = await auditWebsite(exampleUrl, 5, false, () => {})
  const peer = await auditWebsite(peerUrl, 5, false, () => {})
  audit.pages[0]!.findings[0]!.evidence = '<img src="https://outside.test/">'
  const standard = printable(audit, '<Sample & Co>')
  assert.doesNotMatch(standard, /harbor\.test|<img|<Sample/)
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
    store.complete(job.id, await auditWebsite(url, 5, false, () => {}))
  }
  store.save(1, 1, await exampleEvidence('search'), 'Local import')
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
    await page.goto(`${origin}/#0/review/1`)
    await page.getByText('100 to 70 observed clicks').waitFor()
    await page.getByText(/3 matched \/ 2 mismatched/).waitFor()
    await page.getByText(/3\/4 cited, 1 excluded/).waitFor()
    await fits()
    await button('Review fix').click()
    await page.getByText('Proposed change:', { exact: true }).first().waitFor()
    assert.equal(await button('Track fix').count(), 0)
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
    await button('Sign in').click()
    await page.getByLabel('Username').fill('review-team')
    await page.getByLabel('Password').fill(password)
    await page.getByRole('dialog').getByRole('button', { name: 'Sign in' }).click()
    await page.setViewportSize({ width: 1280, height: 820 })
    await page.locator('.site-card').filter({ hasText: 'example.test' }).getByRole('link', { name: 'Site review' }).click()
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
    await button('Start audit').click()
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
    await button('Compare').click()
    await page.getByText('harbor.test', { exact: true }).waitFor()
    await fits()
    await button('Open navigation').click()
    await page.getByRole('link', { name: 'Connections', exact: true }).click()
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
    await button('New audit').click()
    await page.getByLabel('Username').fill('replay-owner')
    await page.getByLabel('Password').fill(randomUUID())
    await page.getByRole('dialog').getByRole('button', { name: 'Create account' }).click()
    await button('Use the offline example instead').click()
    await page.getByLabel(/Run offline Lighthouse/).check()
    await page.getByLabel(/Follow sitemap indexes/).check()
    await button('Start audit').click()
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
    await page.getByRole('link', { name: 'Websites' }).click()
    await button('New audit').click()
    await button('Use Harbor example').click()
    await page.getByLabel('Page limit').selectOption('100')
    assert.equal(await page.getByLabel(/Run offline Lighthouse/).isChecked(), false)
    await button('Start audit').click()
    await page.waitForURL('**/report/2')
    await button('Compare').click()
    await page.getByLabel('Other website and audit').selectOption('1')
    await page.getByText('example.test', { exact: true }).waitFor()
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
