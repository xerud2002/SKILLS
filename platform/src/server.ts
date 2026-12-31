import { existsSync, mkdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { createApp } from './api.ts'
import { windowsDataForSeo } from './dataforseo.ts'
import { windowsProfile } from './googleSettings.ts'
import { dashboard, settings } from './runtime.ts'
import { Store } from './store.ts'

process.umask(0o077)
if (!existsSync(join(dashboard, 'index.html'))) {
  throw new Error('Build the dashboard with npm run build before starting Sitefold.')
}
const { port, origin, directory, database } = settings()
if (origin.startsWith('https:') && !existsSync(database)) {
  throw new Error('Provision local accounts and run preflight before switching to the HTTPS proxy.')
}
const server = createServer({ headersTimeout: 15_000, requestTimeout: 60_000 })
server.listen(port, '127.0.0.1', () => {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const store = new Store(database)
  store.interrupt()
  const runtime = createApp(store, origin, process.env, fetch, windowsProfile(port), windowsDataForSeo(port))
  server.on('request', runtime.app)
  runtime.tick()
  const monitor = setInterval(runtime.tick, 60_000).unref()
  function stop() {
    if (!server.listening) return
    clearInterval(monitor)
    console.log('Sitefold is pausing crawls and finishing reports before closing the database.')
    store.pauseForShutdown()
    runtime.stopInspections()
    server.close(async () => {
      await runtime.idle()
      store.db.close()
      console.log('Sitefold stopped.')
    })
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  console.log(`Sitefold is ready at ${origin} (listening on 127.0.0.1:${port}). Press Ctrl+C to stop.`)
})
