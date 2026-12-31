import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { createApp } from '../src/api.ts'
import { auditWebsite } from '../src/audit.ts'
import { exampleUrl, fixtureAudit, peerUrl } from '../src/preflightFixtures.ts'
import { CrawlInterrupted } from '../src/crawl.ts'
import { dataForSeoBindings, windowsDataForSeo } from '../src/dataforseo.ts'
import { firebaseBindings } from '../src/firebase.ts'
import { windowsProfile } from '../src/googleSettings.ts'
import { dashboard, settings } from '../src/runtime.ts'
import { Store } from '../src/store.ts'

test('release configuration fails closed on insecure origins, public storage and incomplete provider settings', () => {
  const production = { NODE_ENV: 'production' }
  assert.throws(() => settings(production), /HTTPS/)
  for (const origin of ['http://audit.test', 'https://audit.test/path', 'https://user@audit.test', 'https://audit.test?x']) {
    assert.throws(() => settings({ ...production, SITEFOLD_ORIGIN: origin }), /HTTPS/)
  }
  assert.throws(() => settings({ SITEFOLD_DATA_DIR: join(dashboard, 'data') }), /private/)
  assert.throws(() => settings({ SITEFOLD_GOOGLE_CLIENT_ID: 'fixture' }), /both/)
  assert.throws(() => settings({ SITEFOLD_BING_CLIENT_SECRET: 'fixture' }), /both/)
  assert.throws(() => firebaseBindings({ SITEFOLD_FIREBASE_CONFIG: join(dashboard, 'config.json') }), /outside/)
  assert.throws(() => dataForSeoBindings({ SITEFOLD_DATAFORSEO_CONFIG: join(dashboard, 'config.json') }), /outside/)
  assert.throws(() => settings({ SITEFOLD_OLLAMA_MODEL: 'model:cloud' }), /offline/)
  assert.throws(() => settings({ SITEFOLD_ORIGIN: 'https://audit.test', SITEFOLD_OLLAMA_MODEL: 'local' }), /local mode/)
})

test('DataForSEO refuses incomplete credentials, invalid ceilings, duplicate bindings and custom hosts', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sitefold-seo-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, 'binding.json')
  const binding = { instance: 'ab'.repeat(12), workspace: 1, login: 'test', password: 'synthetic-only', maxCostUsd: 0.03 }
  for (const invalid of [[binding, binding], ...[
    { login: 'test:other' }, { password: '' }, { workspace: 0 }, { instance: '' }, { maxCostUsd: 0 },
    { maxCostUsd: undefined }, { url: 'https://another.example.org' },
  ].map(change => [{ ...binding, ...change }])]) {
    await writeFile(file, JSON.stringify(invalid), { mode: 0o600 })
    assert.throws(() => dataForSeoBindings({ SITEFOLD_DATAFORSEO_CONFIG: file }), /DataForSEO/)
  }
})

test('Firebase configuration refuses arbitrary endpoints, extra paths and ambiguous bindings', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sitefold-binding-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const file = join(root, 'binding.json')
  const binding = {
    instance: 'ab'.repeat(12), workspace: 1, site: 1, url: 'https://report.example.org/', project: 'demo-reports',
    series: 'summary', engine: 'realtime', databaseHost: 'demo-reports.firebaseio.com', keyFile: join(root, 'reader.json'),
  }
  for (const invalid of [[binding, binding], ...[
    { databaseHost: 'another.example.org' }, { databaseHost: 'demo-reports.firebaseio.com.extra.test' }, { series: '../raw' },
    { url: 'https://example.test/' }, { url: 'https://report.example.org' }, { keyFile: 'relative.json' }, { path: 'orders' },
  ].map(change => [{ ...binding, ...change }])]) {
    await writeFile(file, JSON.stringify(invalid), { mode: 0o600 })
    assert.throws(() => firebaseBindings({ SITEFOLD_FIREBASE_CONFIG: file }), /Firebase/)
  }
})

test('Windows setup protects a private profile, replaces it only on confirmation and disconnects', {
  skip: process.platform !== 'win32',
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'sitefold-settings-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const instance = 'ab'.repeat(12)
  const env = { LOCALAPPDATA: root, SystemRoot: process.env.SystemRoot }
  const read = windowsProfile(4177, env)!
  const script = join(import.meta.dirname, '..', 'scripts', 'connect.ps1')
  await assert.rejects(promisify(execFile)('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-File', script, '-Port', '4177', '-Workspace', '3', '-Instance', instance,
  ], { env: { ...process.env, ...env }, timeout: 15_000 }), /interactive Windows terminal/)
  const client = join(root, 'test client.json')
  const web = {
    client_id: 'synthetic.apps.googleusercontent.com', client_secret: 'synthetic-test-only',
    redirect_uris: ['http://127.0.0.1:4177/api/google/callback'],
  }
  await writeFile(client, JSON.stringify({ web }))
  const setup = (action: string, seo = false, ceiling = '0.03') => promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference = 'Stop'
    $env:LOCALAPPDATA = $env:TEST_ROOT
    function Read-TestValue([string] $Prompt, [switch] $AsSecureString) {
      if ($AsSecureString) {
        if ($Prompt -like 'DataForSEO API *') { return ConvertTo-SecureString ('synthetic-' + $Prompt.Split(' ')[-1]) -AsPlainText -Force }
        if ($Prompt -like '*pageSpeed*') { return ConvertTo-SecureString 'synthetic-lab-only' -AsPlainText -Force }
        return [Security.SecureString]::new()
      }
      if ($Prompt -like 'Path*') { return $env:TEST_CLIENT }
      if ($Prompt -like 'Maximum*') { return $env:TEST_CEILING }
      return $env:TEST_ACTION
    }
    Set-Alias Read-SetupValue Read-TestValue
    & $env:TEST_SCRIPT -Port 4177 -Workspace 3 -Instance ${instance} -Disconnect:($env:TEST_ACTION -eq 'REMOVE') -DataForSEO:($env:TEST_SEO -eq 'true')
  `], { env: { ...process.env, TEST_ROOT: root, TEST_CLIENT: client, TEST_ACTION: action,
    TEST_SCRIPT: script, TEST_SEO: String(seo), TEST_CEILING: ceiling }, timeout: 15_000 })
  assert.equal(await read(3, instance), null)
  const saved = await setup('SAVE')
  const file = join(root, 'Sitefold', `google-4177-3-${instance}.dat`)
  const encrypted = await readFile(file, 'ascii')
  assert.doesNotMatch(encrypted + saved.stdout + saved.stderr, /synthetic/i)
  assert.deepEqual(await read(3, instance), {
    clientId: web.client_id, clientSecret: web.client_secret, pageSpeedKey: 'synthetic-lab-only',
  })
  assert.equal(await read(2, instance), null)
  assert.equal(await read(3, 'cd'.repeat(12)), null)
  assert.equal(await windowsProfile(4178, env)!(3, instance), null)
  const seo = windowsDataForSeo(4177, env)!
  assert.equal(await seo(3, instance), null)
  const paid = await setup('SAVE', true)
  const encryptedSeo = await readFile(join(root, 'Sitefold', `dataforseo-4177-3-${instance}.dat`), 'ascii')
  assert.doesNotMatch(encryptedSeo + paid.stdout + paid.stderr, /synthetic/i)
  await assert.rejects(setup('SAVE', true, '0'), /positive amount/)
  await assert.rejects(setup('CANCEL', true, '0.101'), /Cancelled/)
  assert.deepEqual(await seo(3, instance), { login: 'synthetic-login', password: 'synthetic-password', maxCostUsd: .03 })
  assert.equal(await seo(2, instance), null)
  await setup('REMOVE', true)
  assert.equal(await seo(3, instance), null)
  assert.equal(await readFile(file, 'ascii'), encrypted)
  const other = join(root, 'Sitefold', `google-4177-2-${instance}.dat`)
  await writeFile(other, encrypted)
  await assert.rejects(read(2, instance), /Profile does not match/)
  await writeFile(other, 'malformed-profile')
  await assert.rejects(read(2, instance), { message: 'Cannot load this Windows profile. Use the same Windows account and run the setup command again.' })
  await assert.rejects(setup('CANCEL'), /Cancelled/)
  assert.equal(await readFile(file, 'ascii'), encrypted)
  await writeFile(client, JSON.stringify({ web: { ...web, redirect_uris: [] } }))
  await assert.rejects(setup('SAVE'), /redirect URI/)
  await writeFile(client, JSON.stringify({ web: { ...web, client_secret: 'synthetic-replacement' } }))
  await setup('SAVE')
  assert.equal((await read(3, instance))?.clientSecret, 'synthetic-replacement')
  await setup('REMOVE')
  assert.equal(await read(3, instance), null)
  assert.equal(await readFile(other, 'ascii'), 'malformed-profile')
})

test('the private HTTPS profile enforces proxy headers, closed registration, secure sessions and no replay', async t => {
  const store = new Store(':memory:')
  const password = randomUUID()
  await store.authenticate(true, 'operator', password)
  const origin = 'https://audit.test'
  const { app } = createApp(store, origin, {}, fetch, async () => { throw new Error('Unexpected Windows profile read') })
  const server = createServer(app)
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  t.after(async () => {
    await new Promise<void>(done => server.close(() => done()))
    store.db.close()
  })
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const port = address.port
  function call(path: string, body?: object, proto = 'https', cookie = '') {
    return new Promise<{ status: number; cookie: string; data: string }>((resolve, reject) => {
      const req = request({
        hostname: '127.0.0.1', port, path: '/api/' + path, method: body ? 'POST' : 'GET',
        headers: { host: 'audit.test', origin, cookie, 'x-forwarded-proto': proto, 'content-type': 'application/json' },
      }, res => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', chunk => { data += chunk })
        res.on('end', () => resolve({ status: res.statusCode!, cookie: res.headers['set-cookie']?.[0] ?? '', data }))
      })
      req.on('error', reject)
      req.end(body ? JSON.stringify(body) : undefined)
    })
  }
  assert.equal((await call('health', undefined, 'http')).status, 403)
  assert.deepEqual(JSON.parse((await call('health')).data), { status: 'ready' })
  assert.equal(JSON.parse((await call('session')).data).registration, false)
  assert.equal((await call('session', { create: true, name: 'other', password })).status, 403)
  const result = await call('session', { create: false, name: 'operator', password })
  assert.equal(result.status, 200)
  assert.match(result.cookie, /^__Host-sitefold=.*Path=\/;.*HttpOnly; Secure; SameSite=Lax/)
  const replay = await call('workspaces/1/audits', {
    url: exampleUrl, authorized: true, google: false, browser: true, limitPages: 1,
  }, 'https', result.cookie.split(';')[0])
  assert.equal(replay.status, 403)
  assert.equal((await call('workspaces/1/audits', {
    url: exampleUrl, authorized: true, google: false, limitPages: 6,
  }, 'https', result.cookie.split(';')[0])).status, 400)
  const model = await call('workspaces/1/connections/model', {}, 'https', result.cookie.split(';')[0])
  assert.equal(model.status, 403)
  assert.equal((await call('workspaces/1/connections/windows', {}, 'https', result.cookie.split(';')[0])).status, 409)
  assert.equal(store.usage(1), 0)
})

test('the extended crawl profile lifts private crawl quotas without enabling local-only tools', async t => {
  assert.throws(() => settings({ SITEFOLD_CRAWL_PROFILE: 'unlimited' }), /extended/)
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  await store.authenticate(true, 'operator', randomUUID())
  createApp(store, 'https://audit.test', { SITEFOLD_CRAWL_PROFILE: 'extended' }, fetch,
    async () => { throw new Error('Unexpected Windows profile read') })
  const team = store.dashboard(1, 1)
  assert.equal(team.localAudits, true)
  assert.equal(team.localTools, false)
  for (let i = 0; i < 25; i++) store.fail(store.reserve(1, `https://site${i}.test/`, 5_000, false).id, 'Offline reservation only')
  assert.throws(() => store.reserve(1, 'https://over.test/', 5_001, false), /page limit/)
  const replay = store.reserve(1, 'https://replay.test/', 1, false, undefined, { browser: true, expand: false })
  store.interrupt()
  assert.throws(() => store.control(1, 'owner', replay.id, { command: 'resume', authorized: true }), /Browser replay/)
})

test('a restarted worker resumes the exact frontier, refreshes robots and never saves source HTML', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sitefold-resume-'))
  const file = join(root, 'sitefold.sqlite')
  let store = new Store(file)
  t.after(async () => {
    store.db.close()
    await rm(root, { recursive: true, force: true })
  })
  await store.authenticate(true, 'owner', randomUUID())
  const url = 'https://site.example.org/'
  const { id } = store.reserve(1, url, 1000, false)
  const task = store.claim(id)!
  const calls: string[] = []
  const collect = (worker: typeof task) => auditWebsite(url, worker.limitPages, false, () => {}, async target => {
    const path = target.pathname
    calls.push(path)
    const text = (body: string) => ({ status: 200, body, headers: { 'content-type': 'text/plain' }, ttfbMs: 1 })
    if (path === '/robots.txt') return text(calls.length === 1 ? 'User-agent: *\nAllow: /' : 'User-agent: *\nDisallow: /later')
    if (path === '/sitemap.xml') return text(`<urlset><url><loc>${url}map</loc></url></urlset>`)
    if (path === '/') return { ...text('<p>unsaved-body</p><a href="/hop">Move</a><a href="/later">Later</a>'),
      headers: { 'content-type': 'text/html' } }
    if (path === '/hop') {
      store.control(1, 'owner', id, { command: 'pause', authorized: false })
      return { ...text(''), status: 301, headers: { location: '/target' } }
    }
    return { ...text(''), status: 410 }
  }, worker)
  await assert.rejects(collect(task), CrawlInterrupted)
  assert.equal(store.dashboard(1, 1).runs[0]?.crawl?.counts.checked, 2)
  assert.doesNotMatch(JSON.stringify(store.db.prepare('SELECT data FROM crawl_steps').all()), /unsaved-body/)
  store.db.close()
  store = new Store(file)
  store.interrupt()
  assert.equal(store.dashboard(1, 1).runs[0]?.state, 'paused')
  assert.throws(() => store.control(1, 'owner', id, { command: 'resume', authorized: false }), /permission/)
  store.control(1, 'owner', id, { command: 'resume', authorized: true })
  const audit = await collect(store.claim(id)!)
  store.complete(id, audit)
  assert.deepEqual(calls, ['/robots.txt', '/sitemap.xml', '/', '/hop', '/robots.txt', '/target', '/map'])
  assert.equal(audit.coverage?.blocked, 1)
  assert.equal(audit.coverage?.resumed, true)
  assert.deepEqual(audit.pages[3]?.inlinkRecords, [1])
  assert.equal(store.db.prepare('SELECT 1 FROM crawl_steps').get(), undefined)
})

test('restarting stops inspection work, retains dated results and distinguishes an interrupted attempt from an omission', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sitefold-index-'))
  const file = join(root, 'sitefold.sqlite')
  let store = new Store(file)
  t.after(async () => {
    store.db.close()
    await rm(root, { recursive: true, force: true })
  })
  await store.authenticate(true, 'indexing', randomUUID())
  const url = 'https://site.example.org/'
  const siteId = store.addSite(1, url)
  const { reportId } = store.beginIndex(1, siteId, url, null, [url, url + 'next', url + 'last'])
  const result = {
    url, verdict: 'PASS', coverage: 'Submitted and indexed', lastCrawl: null, robots: null,
    indexing: null, fetchState: 'SUCCESSFUL', googleCanonical: url, userCanonical: null,
  }
  store.recordIndex(reportId, 1, result)
  store.attemptIndex(reportId, 2)
  assert.throws(() => store.recordIndex(reportId, 2, result), /does not match/)
  store.db.close()
  store = new Store(file)
  store.interrupt()
  const [summary] = store.indexReports(1, siteId)
  assert.match(summary!.stopped!, /interrupted/)
  const { rows } = store.indexSample(1, siteId, reportId)
  assert.deepEqual(rows.map(row => row.state), ['indexed', 'failed', 'skipped'])
  assert.deepEqual(rows[0]?.result, result)
  assert.ok(rows[0]?.observed && rows[1]?.observed)
  assert.equal(rows[2]?.observed, null)
  assert.throws(() => store.attemptIndex(reportId, 3), /stopped/)
})

test('SQLite backup and recovery preserve history, reject overwrites and leave sessions and schedules inactive', async t => {
  const root = await mkdtemp(join(tmpdir(), 'sitefold-recovery-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const original = join(root, 'sitefold.sqlite')
  const recovered = join(root, 'recovered')
  const exec = promisify(execFile)
  const cli = (...args: string[]) => exec(process.execPath, [join(import.meta.dirname, '..', 'src', 'operations.ts'), ...args], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, SITEFOLD_DATA_DIR: root },
  })
  const store = new Store(original)
  const instance = store.windowsInstance()
  const password = randomUUID()
  let token: string
  try {
    token = await store.authenticate(true, 'owner', password)
    const job = store.reserve(1, exampleUrl, 5, false)
    store.complete(job.id, await fixtureAudit())
    store.reviewAlert(1, store.alerts(1)[0]!.id)
    store.changeFix(1, 1, { runId: job.id, code: 'title', stage: 'In progress', revision: 0 })
    store.schedule(1, 1, 'weekly')
    store.db.prepare(`INSERT INTO daily_sources(siteId,ownerId,source,grantId,inspections,nextRun)
      VALUES(1,1,'crux',?,0,?)`).run(randomUUID(), new Date().toISOString())
    store.reserve(1, peerUrl, 5, false)
    const url = 'https://site.example.org/'
    const history = store.beginIndex(1, store.addSite(1, url), url, null, [url, url + 'next'])
    store.recordIndex(history.reportId, 1, {
      url, verdict: 'NEUTRAL', coverage: 'Excluded', lastCrawl: null, robots: null,
      indexing: 'BLOCKED_BY_META_TAG', fetchState: 'SUCCESSFUL', googleCanonical: null, userCanonical: url,
    })
    await assert.rejects(cli('backup'), /stop the server/)
  } finally { store.db.close() }
  await cli('backup')
  const folder = (await readdir(root)).find(name => name.startsWith('backup-'))
  assert.ok(folder)
  const copy = join(root, folder, 'sitefold.sqlite')
  await cli('verify', copy)
  await assert.rejects(cli('restore', copy, root), /EEXIST/)
  await cli('restore', copy, recovered)
  await assert.rejects(cli('restore', copy, recovered), /EEXIST/)
  const restored = new Store(join(recovered, 'sitefold.sqlite'))
  const source = new Store(original)
  try {
    assert.equal(restored.windowsInstance(), instance)
    assert.equal(source.windowsInstance(), instance)
    assert.equal(restored.session(token), null)
    assert.equal(restored.site(1, 1).schedule, 'off')
    assert.equal(restored.site(1, 1).nextRun, null)
    assert.equal(restored.db.prepare('SELECT 1 FROM daily_sources WHERE nextRun IS NOT NULL OR grantId IS NOT NULL').get(), undefined)
    assert.ok(source.db.prepare('SELECT 1 FROM daily_sources WHERE nextRun IS NOT NULL AND grantId IS NOT NULL').get())
    assert.equal(restored.dashboard(1, 1).runs[0]?.state, 'failed')
    assert.equal(restored.report(1, 1).pages.length, 5)
    assert.ok(restored.alerts(1)[0]?.reviewed)
    assert.equal(restored.db.prepare('SELECT 1 FROM crawl_jobs').get(), undefined)
    assert.equal(restored.fixes(1, 1, 1)[0]?.stage, 'In progress')
    restored.interrupt()
    assert.deepEqual(restored.indexSample(1, 3, 1).rows.map(r => r.state), ['excluded', 'skipped'])
    assert.equal(source.indexReports(1, 3)[0]?.finished, null)
    assert.ok(await restored.authenticate(false, 'owner', password))
    assert.ok(source.session(token))
    assert.equal(source.site(1, 1).schedule, 'weekly')
    assert.equal(source.dashboard(1, 1).runs[0]?.state, 'queued')
  } finally {
    restored.db.close()
    source.db.close()
  }
  const invalid = join(root, 'invalid.sqlite')
  await writeFile(invalid, 'This is not SQLite.')
  await assert.rejects(cli('verify', invalid))
})
