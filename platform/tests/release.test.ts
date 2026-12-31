import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { createApp } from '../src/api.ts'
import { auditWebsite } from '../src/audit.ts'
import { exampleUrl, peerUrl } from '../src/contracts.ts'
import { CrawlInterrupted } from '../src/crawl.ts'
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
  assert.throws(() => settings({ SITEFOLD_OLLAMA_MODEL: 'model:cloud' }), /offline/)
  assert.throws(() => settings({ SITEFOLD_ORIGIN: 'https://audit.test', SITEFOLD_OLLAMA_MODEL: 'local' }), /local mode/)
})

test('the private HTTPS profile enforces proxy headers, closed registration, secure sessions and no replay', async t => {
  const store = new Store(':memory:')
  const password = randomUUID()
  await store.authenticate(true, 'operator', password)
  const origin = 'https://audit.test'
  const { app } = createApp(store, origin, {})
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
    url: exampleUrl, authorized: false, google: false, browser: true, limitPages: 1,
  }, 'https', result.cookie.split(';')[0])
  assert.equal(replay.status, 403)
  assert.equal((await call('workspaces/1/audits', {
    url: exampleUrl, authorized: false, google: false, limitPages: 6,
  }, 'https', result.cookie.split(';')[0])).status, 400)
  const model = await call('workspaces/1/connections/model', {}, 'https', result.cookie.split(';')[0])
  assert.equal(model.status, 403)
  assert.equal(store.usage(1), 0)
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
  const password = randomUUID()
  let token: string
  try {
    token = await store.authenticate(true, 'owner', password)
    const job = store.reserve(1, exampleUrl, 5, false)
    store.complete(job.id, await auditWebsite(exampleUrl, 5, false, () => {}))
    store.reviewAlert(1, store.alerts(1)[0]!.id)
    store.changeFix(1, 1, { runId: job.id, code: 'title', stage: 'In progress', revision: 0 })
    store.schedule(1, 1, 'weekly')
    store.reserve(1, peerUrl, 5, false)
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
    assert.equal(restored.session(token), null)
    assert.equal(restored.site(1, 1).schedule, 'off')
    assert.equal(restored.site(1, 1).nextRun, null)
    assert.equal(restored.dashboard(1, 1).runs[0]?.state, 'failed')
    assert.equal(restored.report(1, 1).pages.length, 5)
    assert.ok(restored.alerts(1)[0]?.reviewed)
    assert.equal(restored.db.prepare('SELECT 1 FROM crawl_jobs').get(), undefined)
    assert.equal(restored.fixes(1, 1, 1)[0]?.stage, 'In progress')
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
