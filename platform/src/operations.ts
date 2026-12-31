import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { backup, DatabaseSync } from 'node:sqlite'
import { syncKey } from './dailyAccess.ts'
import { dataForSeoBindings } from './dataforseo.ts'
import { UserError } from './errors.ts'
import { firebaseBindings } from './firebase.ts'
import { dashboard, privateDirectory, settings } from './runtime.ts'

function verify(db: DatabaseSync) {
  db.exec('PRAGMA trusted_schema = OFF')
  const tables = db.prepare(`SELECT count(*) AS n FROM sqlite_schema WHERE type='table'
    AND name IN ('accounts','sessions','members','workspaces','sites','runs','evidence')`).get()
  if (tables?.n !== 7 || db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger' LIMIT 1").get()) {
    throw new UserError('Not a supported Sitefold database.')
  }
  if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get()) {
    throw new UserError('SQLite integrity or foreign key verification failed.')
  }
}

function openVerified(file: string) {
  privateDirectory(dirname(file))
  if (!existsSync(file) || !lstatSync(file).isFile()) throw new UserError('Select a regular Sitefold SQLite file.')
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    verify(db)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

async function snapshot(source: string, destination: string, restore: boolean) {
  const directory = privateDirectory(destination)
  const db = openVerified(source)
  try {
    // A new private directory prevents SQLite's backup API overwriting an existing file.
    mkdirSync(directory, { mode: 0o700 })
    const temporary = join(directory, 'pending.sqlite')
    writeFileSync(temporary, '', { flag: 'wx', mode: 0o600 })
    await backup(db, temporary)
    const copy = new DatabaseSync(temporary)
    try {
      copy.exec('PRAGMA trusted_schema = OFF; PRAGMA journal_mode = DELETE; PRAGMA foreign_keys = ON')
      if (restore) {
        copy.exec(`BEGIN IMMEDIATE;
          UPDATE sessions SET expires=0 WHERE expires>0;
          UPDATE sites SET schedule='off', nextRun=NULL, scheduleError=NULL WHERE schedule!='off' OR nextRun IS NOT NULL;
          ${copy.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='daily_sources'").get() ?
            'UPDATE daily_sources SET nextRun=NULL,grantId=NULL WHERE nextRun IS NOT NULL;' : ''}
          UPDATE runs SET state='failed', progress='Interrupted before recovery. Start a new run.'
            WHERE state IN ('running','queued','pausing','paused','cancelling');
          ${copy.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='crawl_jobs'").get() ?
            "DELETE FROM crawl_jobs WHERE runId IN (SELECT id FROM runs WHERE state='failed');" : ''}
          COMMIT;`)
      }
      verify(copy)
    } finally { copy.close() }
    const file = join(directory, 'sitefold.sqlite')
    renameSync(temporary, file)
    console.log(`${restore ? 'Recovered' : 'Backed up'} and verified: ${file}`)
  } finally { db.close() }
}

async function preflight() {
  const config = settings()
  syncKey(process.env)
  firebaseBindings(process.env)
  dataForSeoBindings(process.env)
  const [{ exampleEvidence, exampleUrl, fixtureAudit }, { pdf }, { Store }] = await Promise.all([
    import('./preflightFixtures.ts'), import('./pdf.ts'), import('./store.ts'),
  ])
  const html = readFileSync(join(dashboard, 'index.html'), 'utf8')
  const assets = Array.from(html.matchAll(/(?:src|href)="\/(assets\/[^"]+|mark\.svg)"/g), match => match[1]!)
  if (!assets.some(name => name.endsWith('.js')) || !assets.every(name => existsSync(join(dashboard, name)))) {
    throw new UserError('Dashboard build incomplete. Run npm run build.')
  }
  if (config.origin.startsWith('https:')) {
    const db = openVerified(config.database)
    try {
      if (!db.prepare('SELECT 1 FROM accounts LIMIT 1').get()) throw new UserError('Create the local operator account before enabling the HTTPS proxy.')
    } finally { db.close() }
  }
  const store = new Store(':memory:')
  try { verify(store.db) } finally { store.db.close() }
  const audit = await fixtureAudit(exampleUrl, 5, true)
  if (!audit.index || !audit.browser?.lab || audit.browser.html.missingAlt !== 0 || audit.notes.length) {
    throw new UserError(`Synthetic audit, browser or Lighthouse check failed. ${audit.notes.join(' ')}`)
  }
  await exampleEvidence('search')
  await exampleEvidence('citations')
  const document = await pdf(audit, 'Preflight')
  if (!document.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new UserError('PDF verification failed.')
  console.log(`Ready for single-host startup: ${config.origin}. Dashboard, SQLite, Python helpers, Chromium, Lighthouse and PDF passed.`)
}

async function run() {
  const [command, ...args] = process.argv.slice(2)
  if (command === 'preflight' && !args.length) return preflight()
  if (command === 'backup' && !args.length) {
    const { directory, database } = settings()
    const destination = join(directory, 'backup-' + new Date().toISOString().replaceAll(':', '-'))
    return snapshot(database, destination, false)
  }
  if (command === 'verify' && args.length === 1) {
    openVerified(resolve(args[0]!)).close()
    console.log('Sitefold SQLite integrity and foreign keys verified.')
    return
  }
  if (command === 'restore' && args.length === 2) return snapshot(resolve(args[0]!), resolve(args[1]!), true)
  throw new UserError('Use preflight, backup, verify <file>, or restore <file> <new directory>.')
}

process.umask(0o077)
try {
  await run()
} catch (error) {
  const code = error instanceof Error && 'code' in error ? error.code : 'failed'
  console.error(error instanceof UserError ? error.message : `Sitefold operation failed (${code}). Check the build, stop the server, and use a new private destination.`)
  process.exitCode = 1
}
