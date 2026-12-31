import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { allFindings, fullLimit, googleSource, indexStates, plans } from './contracts.ts'
import type {
  Audit, AuditAlert, Evidence, IndexCapture, IndexReading, IndexSample, InspectionResult,
  Membership, Plan, Role, Run, Schedule, Site, Workspace,
} from './contracts.ts'
import { CrawlInterrupted, initialCounts } from './crawl.ts'
import type { Journal, Step } from './crawl.ts'
import { UserError } from './errors.ts'
import { indexVerdict } from './indexHistory.ts'
import { actionPlan, fixStages, retest } from './insights.ts'
import type { TrackedFix } from './insights.ts'
import { alertMessage, auditChange } from './monitoring.ts'

const id = z.int().positive()
const role = z.enum(['owner', 'editor', 'viewer'])
const plan = z.enum(['Starter', 'Studio'])
const member = z.object({ name: z.string(), role })
const membership = member.extend({ id })
const workspace = membership.extend({ plan, brand: z.string() })
const site = z.object({
  id, url: z.string(), limitPages: id, schedule: z.enum(['off', 'daily', 'weekly']),
  nextRun: z.string().nullable(), scheduleError: z.string().nullable(), archived: z.int().transform(Boolean),
})
const run = z.object({
  id, siteId: id, created: z.string(), source: z.enum(['schedule', 'manual']),
  state: z.enum(['queued', 'running', 'pausing', 'paused', 'cancelling', 'cancelled', 'complete', 'partial', 'failed']),
  progress: z.string(), pages: z.int().nullable(), high: z.int().nullable(), findings: z.int().nullable(),
})
const alert = z.object({
  id, siteId: id, runId: id.nullable(), created: z.string(), message: z.string(), reviewed: z.string().nullable(),
})
const reportColumns = 'r.id,r.siteId,r.created,r.source,r.state,r.progress,r.pages,r.findings,r.high,m.delta'
function summary(row: Record<string, unknown>): Run {
  const result: Run = run.parse(row)
  if (row.delta) result.change = JSON.parse(String(row.delta))
  return result
}
const job = z.object({
  id, url: z.string(), limitPages: id, google: z.int().transform(Boolean), browser: z.int().transform(Boolean),
  expand: z.int().transform(Boolean), counts: z.string(), seed: z.string().nullable(),
})
export const crawlControl = z.strictObject({
  command: z.enum(['pause', 'resume', 'cancel']), authorized: z.boolean().default(false),
})
const item = z.object({
  id, siteId: id, created: z.string(), source: z.string(),
  kind: z.enum(['search', 'inventory', 'citations', 'vitals', 'analytics', 'inspection', 'traffic', 'seo']),
})
const capture = z.object({
  id, siteId: id, property: z.string(), runId: id.nullable(), evidenceId: id.nullable(),
  created: z.string(), finished: z.string().nullable(), stopped: z.string().nullable(),
})
const reading = z.object({
  reportId: id, record: id, url: z.string(), state: z.enum(indexStates), observed: z.string().nullable(),
  issue: z.string().nullable(), result: z.string().nullable(),
})
function indexReading(row: Record<string, unknown>): IndexReading {
  const data = reading.parse(row)
  return { ...data, result: data.result ? JSON.parse(data.result) : null }
}
const fix = z.object({ code: z.string().min(1).max(100), stage: z.enum(fixStages), baselineId: id, afterId: id, revision: id })
export const fixChange = z.strictObject({
  runId: id, code: fix.shape.code, stage: fix.shape.stage.nullable(), revision: z.int().nonnegative(),
})

export const accountName = z.string().trim().regex(/^[a-zA-Z0-9_-]{3,32}$/)
export const sessionSeconds = 7 * 24 * 60 * 60
const stamp = () => new Date().toISOString()
const keyFor = (token: string) => createHash('sha256').update(token).digest('hex')
const nextRun = (schedule: Schedule, now: Date) => schedule === 'off' ? null :
  new Date(now.getTime() + (schedule === 'weekly' ? 7 : 1) * 86_400_000).toISOString()

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (error, bytes) => error ? reject(error) : resolve(bytes)))
}

export type Job = { id: number; url: string; limitPages: number; google: boolean }

export class Store {
  db: DatabaseSync
  localAudits = true
  localTools = true

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA locking_mode = EXCLUSIVE;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS accounts (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, salt TEXT NOT NULL, password BLOB NOT NULL
      );
      CREATE TABLE IF NOT EXISTS sessions (
        key TEXT PRIMARY KEY, userId INTEGER NOT NULL REFERENCES accounts, expires INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workspaces (
        id INTEGER PRIMARY KEY, name TEXT NOT NULL, plan TEXT NOT NULL DEFAULT 'Starter', brand TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS members (
        userId INTEGER NOT NULL REFERENCES accounts, teamId INTEGER NOT NULL REFERENCES workspaces,
        role TEXT NOT NULL, PRIMARY KEY(userId, teamId)
      );
      CREATE TABLE IF NOT EXISTS sites (
        id INTEGER PRIMARY KEY, teamId INTEGER NOT NULL REFERENCES workspaces, url TEXT NOT NULL, limitPages INTEGER NOT NULL,
        schedule TEXT NOT NULL DEFAULT 'off', nextRun TEXT, scheduleError TEXT, archived INTEGER NOT NULL DEFAULT 0,
        UNIQUE (teamId, url)
      );
      -- Keep legacy practice projects intact but out of reports, quotas and scheduling.
      CREATE TEMP VIEW workspace_sites AS SELECT * FROM sites
        WHERE url NOT IN ('https://example.test/', 'https://harbor.test/', 'https://atlas.test/');
      CREATE TABLE IF NOT EXISTS daily_sources (
        siteId INTEGER NOT NULL REFERENCES sites, source TEXT NOT NULL, ownerId INTEGER NOT NULL REFERENCES accounts,
        grantId TEXT UNIQUE, target TEXT, inspections INTEGER NOT NULL, cursor INTEGER NOT NULL DEFAULT 0,
        nextRun TEXT, lastRun TEXT, error TEXT, summary TEXT, evidenceId INTEGER, indexId INTEGER,
        PRIMARY KEY(siteId,source)
      );
      CREATE TABLE IF NOT EXISTS runs (
        id INTEGER PRIMARY KEY, siteId INTEGER NOT NULL REFERENCES sites, created TEXT NOT NULL, source TEXT NOT NULL,
        state TEXT NOT NULL, progress TEXT NOT NULL, pages INTEGER, findings INTEGER, high INTEGER, report TEXT
      );
      CREATE INDEX IF NOT EXISTS site_runs ON runs(siteId, created);
      CREATE UNIQUE INDEX IF NOT EXISTS one_unfinished ON runs(siteId)
        WHERE state IN ('queued','running','pausing','paused','cancelling');
      CREATE TABLE IF NOT EXISTS crawl_jobs (
        runId INTEGER PRIMARY KEY REFERENCES runs, limitPages INTEGER NOT NULL, google INTEGER NOT NULL,
        browser INTEGER NOT NULL, expand INTEGER NOT NULL, counts TEXT NOT NULL, seed TEXT,
        finishing INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS crawl_steps (
        runId INTEGER NOT NULL REFERENCES crawl_jobs ON DELETE CASCADE, record INTEGER NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY(runId,record)
      );
      CREATE TABLE IF NOT EXISTS evidence (
        id INTEGER PRIMARY KEY, siteId INTEGER NOT NULL REFERENCES sites, created TEXT NOT NULL, kind TEXT NOT NULL,
        source TEXT NOT NULL, result TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS index_reports (
        id INTEGER PRIMARY KEY, siteId INTEGER NOT NULL REFERENCES sites, property TEXT NOT NULL,
        runId INTEGER REFERENCES runs, evidenceId INTEGER UNIQUE REFERENCES evidence,
        created TEXT NOT NULL, finished TEXT, stopped TEXT
      );
      CREATE INDEX IF NOT EXISTS site_index_reports ON index_reports(siteId,property,id);
      CREATE TABLE IF NOT EXISTS index_readings (
        reportId INTEGER NOT NULL REFERENCES index_reports, record INTEGER NOT NULL, url TEXT NOT NULL,
        observed TEXT, state TEXT NOT NULL DEFAULT 'pending', issue TEXT, result TEXT,
        PRIMARY KEY(reportId,record), UNIQUE(reportId,url)
      );
      CREATE INDEX IF NOT EXISTS url_readings ON index_readings(url,reportId);
      CREATE TABLE IF NOT EXISTS fixes (
        siteId INTEGER NOT NULL REFERENCES sites, code TEXT NOT NULL, stage TEXT NOT NULL,
        baselineId INTEGER NOT NULL REFERENCES runs, afterId INTEGER NOT NULL REFERENCES runs,
        revision INTEGER PRIMARY KEY AUTOINCREMENT, UNIQUE(siteId,code)
      );
      CREATE TABLE IF NOT EXISTS monitor_events (
        id INTEGER PRIMARY KEY, siteId INTEGER NOT NULL REFERENCES sites, runId INTEGER UNIQUE REFERENCES runs,
        created TEXT NOT NULL, message TEXT NOT NULL, delta TEXT, reviewed TEXT
      );
      CREATE INDEX IF NOT EXISTS open_alerts ON monitor_events(siteId) WHERE reviewed IS NULL AND message!='';
    `)
  }

  windowsInstance() {
    // A new database can reuse both the old port and numeric workspace IDs.
    this.db.exec(`CREATE TABLE IF NOT EXISTS windows_setup (
      id INTEGER PRIMARY KEY CHECK(id=1), instance TEXT NOT NULL
    );
    INSERT OR IGNORE INTO windows_setup VALUES(1,lower(hex(randomblob(12))));`)
    return z.string().regex(/^[a-f0-9]{24}$/).parse(this.db.prepare('SELECT instance FROM windows_setup WHERE id=1').get()?.instance)
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  async authenticate(create: boolean, name: string, password: string) {
    const existing = this.db.prepare('SELECT id,salt,password FROM accounts WHERE name=?').get(name)
    const salt = existing ? String(existing.salt) : randomBytes(16).toString('hex')
    const derived = await derive(password, salt)
    const token = randomBytes(32).toString('hex')
    this.transaction(() => {
      let userId: number
      if (create) {
        const user = this.db.prepare('INSERT OR IGNORE INTO accounts(name,salt,password) VALUES(?,?,?)').run(name, salt, derived)
        if (!user.changes) throw new UserError('This local username is already in use.', 409)
        userId = Number(user.lastInsertRowid)
        const team = this.db.prepare('INSERT INTO workspaces(name) VALUES(?)').run(`${name}'s workspace`)
        this.db.prepare("INSERT INTO members(userId,teamId,role) VALUES(?,?,'owner')").run(userId, team.lastInsertRowid)
      } else {
        if (!(existing?.password instanceof Uint8Array) || !timingSafeEqual(derived, existing.password)) {
          throw new UserError('Invalid username or password.', 401)
        }
        userId = id.parse(existing.id)
      }
      this.db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now())
      this.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(keyFor(token), userId, Date.now() + sessionSeconds * 1000)
    })
    return token
  }

  session(token: string) {
    const key = keyFor(token)
    const user = this.db.prepare(`SELECT id,name FROM sessions JOIN accounts ON accounts.id=sessions.userId
      WHERE key=? AND expires>?`).get(key, Date.now())
    return user ? { id: id.parse(user.id), name: String(user.name), key } : null
  }

  logout(key: string) {
    this.db.prepare('DELETE FROM sessions WHERE key=?').run(key)
  }

  memberships(userId: number): Membership[] {
    return z.array(membership).parse(this.db.prepare(`SELECT w.id,w.name,m.role FROM members m
      JOIN workspaces w ON m.teamId=w.id WHERE m.userId=? ORDER BY m.role='owner' DESC,w.id`).all(userId))
  }

  access(userId: number, teamId: number, level: Role = 'viewer') {
    const row = this.db.prepare(`SELECT w.*,m.role FROM workspaces w JOIN members m ON m.teamId=w.id
      WHERE w.id=? AND m.userId=?`).get(teamId, userId)
    if (!row) throw new UserError('Workspace not found.', 404)
    const team = workspace.parse(row)
    if (team.role !== 'owner' && (level === 'owner' || (level === 'editor' && team.role === 'viewer'))) {
      throw new UserError('Your workspace role cannot perform this action.', 403)
    }
    return team
  }

  usage(teamId: number, now = new Date()) {
    const month = now.toISOString().slice(0, 7)
    return Number(this.db.prepare(`SELECT COUNT(*) AS count FROM runs r JOIN workspace_sites s ON r.siteId=s.id
      WHERE teamId=? AND substr(created,1,7)=?`).get(teamId, month)?.count)
  }

  dashboard(userId: number, teamId: number): Workspace {
    const team = this.access(userId, teamId)
    return {
      ...team, used: this.usage(teamId), localAudits: this.localAudits, localTools: this.localTools,
      members: z.array(member).parse(this.db.prepare(`SELECT a.name,m.role FROM accounts a JOIN members m ON a.id=m.userId
        WHERE teamId=? ORDER BY m.role='owner' DESC,a.name`).all(teamId)),
      sites: z.array(site.extend({
        tracked: z.int().nonnegative(), openAlerts: z.int().nonnegative(), indexReports: z.int().nonnegative(),
      })).parse(this.db.prepare(`SELECT s.*,
        (SELECT COUNT(*) FROM fixes f WHERE f.siteId=s.id) AS tracked,
        (SELECT COUNT(*) FROM index_reports i WHERE i.siteId=s.id) AS indexReports,
        (SELECT COUNT(*) FROM monitor_events m WHERE m.siteId=s.id AND reviewed IS NULL AND message!='') AS openAlerts
        FROM workspace_sites s WHERE s.teamId=? ORDER BY s.id DESC`).all(teamId)),
      runs: this.db.prepare(`SELECT ${reportColumns},
          j.counts,j.limitPages,j.google,j.browser,j.finishing FROM runs r JOIN workspace_sites s ON s.id=r.siteId
          LEFT JOIN monitor_events m ON m.runId=r.id
          LEFT JOIN crawl_jobs j ON j.runId=r.id WHERE s.teamId=? ORDER BY r.id DESC`).all(teamId).map(row => {
        const result = summary(row)
        if (row.counts) result.crawl = {
          limitPages: id.parse(row.limitPages), counts: JSON.parse(String(row.counts)), finishing: !!row.finishing,
          ownerOnly: !!row.google || !!row.browser || result.source === 'schedule',
        }
        return result
      }),
      evidence: z.array(item).parse(this.db.prepare(`SELECT e.id,e.siteId,e.created,e.kind,e.source
        FROM evidence e JOIN workspace_sites s ON s.id=e.siteId WHERE s.teamId=? ORDER BY e.id DESC`).all(teamId)),
    }
  }

  alerts(teamId: number): AuditAlert[] {
    return z.array(alert).parse(this.db.prepare(`SELECT m.id,m.siteId,m.runId,m.created,m.message,m.reviewed
      FROM monitor_events m JOIN workspace_sites s ON m.siteId=s.id
      WHERE s.teamId=? AND s.archived=0 AND m.message!='' ORDER BY m.id DESC`).all(teamId))
  }

  reviewAlert(teamId: number, alertId: number) {
    const row = this.db.prepare(`UPDATE monitor_events SET reviewed=? WHERE id=? AND message!='' AND reviewed IS NULL
      AND siteId IN (SELECT id FROM workspace_sites WHERE teamId=? AND archived=0)`).run(stamp(), alertId, teamId)
    if (!row.changes) throw new UserError('Open alert not found. Refresh the workspace.', 404)
  }

  reportHistory(teamId: number, runId: number) {
    return this.db.prepare(`SELECT ${reportColumns} FROM runs r JOIN workspace_sites s ON r.siteId=s.id
      LEFT JOIN monitor_events m ON m.runId=r.id WHERE s.teamId=? AND r.siteId=(SELECT siteId FROM runs WHERE id=?)
      AND r.id<=? AND r.report IS NOT NULL ORDER BY r.id DESC LIMIT 6`).all(teamId, runId, runId).map(summary).reverse()
  }

  settings(teamId: number, name: string, selected: Plan, brand: string) {
    const caps = plans[selected]
    const sites = this.db.prepare('SELECT COUNT(*) AS n, MAX(limitPages) AS pages FROM workspace_sites WHERE teamId=? AND archived=0').get(teamId)
    const seats = this.db.prepare('SELECT COUNT(*) AS n FROM members WHERE teamId=?').get(teamId)
    if (Number(seats?.n) > caps.seats || (!this.localAudits && (Number(sites?.n) > caps.sites || Number(sites?.pages) > caps.pages))) {
      throw new UserError('Reduce active sites, page limits and team size to fit this plan first.', 409)
    }
    if (brand && selected !== 'Studio') throw new UserError('White-label PDF titles require Studio.', 403)
    this.db.prepare('UPDATE workspaces SET name=?,plan=?,brand=? WHERE id=?').run(name, selected, brand, teamId)
  }

  setMember(teamId: number, selected: Plan, name: string, change: 'editor' | 'viewer' | 'remove') {
    const user = this.db.prepare('SELECT id FROM accounts WHERE name=?').get(name)
    if (!user) throw new UserError('Create the other local account first.', 404)
    const userId = id.parse(user.id)
    const current = this.db.prepare('SELECT role FROM members WHERE teamId=? AND userId=?').get(teamId, userId)
    if (current?.role === 'owner') throw new UserError('The owner cannot be removed or reassigned.')
    if (change === 'remove') {
      if (!current) throw new UserError('Member not found.', 404)
      this.db.prepare('DELETE FROM members WHERE userId=? AND teamId=?').run(userId, teamId)
      return
    }
    const seats = this.db.prepare('SELECT COUNT(*) AS n FROM members WHERE teamId=?').get(teamId)
    if (!current && Number(seats?.n) >= plans[selected].seats) throw new UserError('Team seat limit reached.', 409)
    this.db.prepare(`INSERT INTO members(userId,teamId,role) VALUES(?,?,?)
      ON CONFLICT(userId,teamId) DO UPDATE SET role=excluded.role`).run(userId, teamId, change)
  }

  site(teamId: number, siteId: number): Site {
    const row = this.db.prepare('SELECT * FROM workspace_sites WHERE id=? AND teamId=? AND archived=0').get(siteId, teamId)
    if (!row) throw new UserError('Active website not found.', 404)
    return site.parse(row)
  }

  schedule(teamId: number, siteId: number, schedule: Schedule, limitPages?: number) {
    const current = this.site(teamId, siteId)
    const budget = schedule === 'off' ? current.limitPages : limitPages ?? current.limitPages
    if (schedule !== 'off') this.checkLimit(teamId, budget)
    this.db.prepare('UPDATE sites SET schedule=?, limitPages=?, nextRun=?, scheduleError=NULL WHERE teamId=? AND id=?')
      .run(schedule, budget, nextRun(schedule, new Date()), teamId, siteId)
  }

  busy(siteId: number) {
    return !!this.db.prepare(`SELECT 1 FROM runs WHERE siteId=? AND state IN ('queued','running','pausing','paused','cancelling')`).get(siteId)
  }

  archive(teamId: number, siteId: number) {
    this.site(teamId, siteId)
    if (this.busy(siteId)) throw new UserError('Wait for the active run before archiving.', 409)
    this.transaction(() => {
      this.db.prepare('DELETE FROM daily_sources WHERE siteId=?').run(siteId)
      this.db.prepare("UPDATE sites SET archived=1,schedule='off',nextRun=NULL,scheduleError=NULL WHERE teamId=? AND id=?")
        .run(teamId, siteId)
    })
  }

  private checkLimit(teamId: number, limitPages: number) {
    const selected = plan.parse(this.db.prepare('SELECT plan FROM workspaces WHERE id=?').get(teamId)?.plan)
    const limits = plans[selected]
    const max = this.localAudits ? fullLimit : limits.pages
    if (!Number.isInteger(limitPages) || limitPages > max || limitPages < 1) {
      throw new UserError(`Use a page limit from 1 to ${max}.`)
    }
    return limits
  }

  private prepareSite(teamId: number, url: string, maxSites: number, limitPages?: number) {
    const existing = this.db.prepare('SELECT id,archived FROM sites WHERE teamId=? AND url=?').get(teamId, url)
    if (existing && !existing.archived && limitPages === undefined) return id.parse(existing.id)
    if (!this.localAudits && (!existing || existing.archived)) {
      const active = this.db.prepare('SELECT COUNT(*) AS n FROM workspace_sites WHERE teamId=? AND archived=0').get(teamId)
      if (Number(active?.n) >= maxSites) throw new UserError('Active website limit reached. Archive a site or change plan.', 409)
    }
    if (existing && this.busy(id.parse(existing.id))) throw new UserError('An audit is already in progress for this website.', 409)
    const saved = this.db.prepare(`INSERT INTO sites(teamId,url,limitPages) VALUES(?,?,?)
      ON CONFLICT(teamId,url) DO UPDATE SET archived=0,
      limitPages=CASE WHEN schedule='off' THEN excluded.limitPages ELSE sites.limitPages END RETURNING id`)
      .get(teamId, url, limitPages ?? 5)
    return id.parse(saved?.id)
  }

  addSite(teamId: number, url: string) {
    return this.transaction(() => this.prepareSite(teamId, url, this.checkLimit(teamId, 5).sites))
  }

  reserve(teamId: number, url: string, limitPages: number, google: boolean, scheduledAt?: Date,
    extras: { browser: boolean; expand: boolean } = { browser: false, expand: false }): Job {
    return this.transaction(() => {
      const limits = this.checkLimit(teamId, limitPages)
      const now = scheduledAt ?? new Date()
      if (!this.localAudits && this.usage(teamId, now) >= limits.runs) throw new UserError('Monthly audit limit reached. Resets next UTC month.', 409)
      const siteId = this.prepareSite(teamId, url, limits.sites, limitPages)
      const booked = this.db.prepare(`INSERT INTO runs(siteId,created,source,state,progress)
        VALUES(?,?,?,'queued','Waiting for the local worker')`).run(siteId, now.toISOString(), scheduledAt ? 'schedule' : 'manual')
      this.db.prepare(`INSERT INTO crawl_jobs(runId,limitPages,google,browser,expand,counts) VALUES (?,?,?,?,?,?)`)
        .run(booked.lastInsertRowid, limitPages, Number(google), Number(extras.browser),
          Number(extras.expand || limitPages === fullLimit), JSON.stringify(initialCounts()))
      return { id: Number(booked.lastInsertRowid), url, limitPages, google }
    })
  }

  due(now = new Date()) {
    const jobs: Job[] = []
    const rows = this.db.prepare('SELECT * FROM workspace_sites WHERE archived=0 AND nextRun<=?').all(now.toISOString())
    for (const row of rows) {
      const source = site.parse(row)
      let failure: string | null = null
      try {
        jobs.push(this.reserve(id.parse(row.teamId), source.url, source.limitPages, false, now))
      } catch (error) {
        if (!(error instanceof UserError)) throw error
        failure = error.message
      }
      this.transaction(() => {
        this.db.prepare('UPDATE sites SET nextRun=?,scheduleError=? WHERE id=?')
          .run(nextRun(source.schedule, now), failure, source.id)
        if (failure) this.db.prepare('INSERT INTO monitor_events(siteId,created,message) VALUES(?,?,?)')
          .run(source.id, now.toISOString(), `Scheduled check skipped: ${failure}`)
      })
    }
    return jobs
  }

  interrupt() {
    for (const row of this.db.prepare('SELECT id FROM index_reports WHERE finished IS NULL').all()) {
      this.finishIndex(id.parse(row.id), 'Server interrupted. Check remaining quota and authorize a new selection.')
    }
    this.transaction(() => {
      this.db.exec(`UPDATE runs SET state='cancelled', progress='Cancelled before the server stopped.' WHERE state='cancelling';
        DELETE FROM crawl_jobs WHERE runId IN (SELECT id FROM runs WHERE state='cancelled');
        UPDATE runs SET state='paused', progress='Server stopped. Confirm permission to resume from the last checkpoint.'
          WHERE state IN ('running','queued','pausing') AND id IN (SELECT runId FROM crawl_jobs);
        UPDATE runs SET state='failed', progress='Old run has no checkpoint. Start a new audit.'
          WHERE state IN ('running','queued','pausing');
        UPDATE crawl_jobs SET finishing=0;`)
    })
  }

  pauseForShutdown() {
    this.db.exec(`UPDATE runs SET state='paused',progress='Server stopped before collection.' WHERE state='queued';
      UPDATE runs SET state='pausing' WHERE state='running' AND id IN (SELECT runId FROM crawl_jobs WHERE finishing=0);`)
  }

  control(teamId: number, actor: Role, runId: number, data: z.infer<typeof crawlControl>) {
    const row = this.db.prepare(`SELECT r.state,r.source,j.* FROM runs r JOIN workspace_sites s ON r.siteId=s.id
      JOIN crawl_jobs j ON j.runId=r.id WHERE r.id=? AND s.teamId=? AND s.archived=0`).get(runId, teamId)
    if (!row) throw new UserError('Active audit not found.', 404)
    if (actor === 'viewer' || (actor !== 'owner' && (row.source === 'schedule' || row.google || row.browser))) {
      throw new UserError('Your role cannot control this audit.', 403)
    }
    const { command, authorized } = data
    const update = this.db.prepare('UPDATE runs SET state=?,progress=? WHERE id=?')
    if (command === 'resume' && row.state === 'paused') {
      if (!authorized) throw new UserError('Confirm permission to resume this crawl.', 403)
      this.checkLimit(teamId, id.parse(row.limitPages))
      if (row.browser && !this.localTools) throw new UserError('Browser replay is not available on this server.', 403)
      update.run('queued', 'Waiting to resume; robots.txt will be checked again', runId)
    } else if (command === 'pause' && row.state === 'queued') {
      update.run('paused', 'Paused before collection', runId)
    } else if (command === 'pause' && row.state === 'running' && !row.finishing) {
      update.run('pausing', 'Pausing at the next checkpoint', runId)
    } else if (command === 'cancel' && (row.state === 'running' || row.state === 'pausing')) {
      update.run('cancelling', 'Cancelling after the current operation', runId)
    } else if (command === 'cancel' && (row.state === 'queued' || row.state === 'paused')) {
      this.closeJob(runId, 'cancelled', 'Cancelled. No report generated.')
    } else throw new UserError('This audit changed state. Refresh before trying again.', 409)
  }

  claim(runId: number) {
    const row = this.db.prepare(`SELECT r.id,s.url,j.* FROM runs r JOIN workspace_sites s ON s.id=r.siteId
      JOIN crawl_jobs j ON j.runId=r.id WHERE r.id=? AND r.state='queued'`).get(runId)
    if (!row) return null
    const task = job.parse(row)
    this.progress(runId, 'Starting collection')
    const state = this.db.prepare('SELECT state FROM runs WHERE id=?')
    const steps = this.db.prepare('SELECT data FROM crawl_steps WHERE runId=? ORDER BY record')
    const insert = this.db.prepare('INSERT INTO crawl_steps(runId,record,data) VALUES(?,?,?)')
    const counts = this.db.prepare('UPDATE crawl_jobs SET counts=? WHERE runId=?')
    const journal: Journal = {
      seed: task.seed ? JSON.parse(task.seed) : null,
      elapsedMs: JSON.parse(task.counts).elapsedMs,
      steps: (function* () {
        for (const saved of steps.iterate(runId)) yield JSON.parse(String(saved.data)) as Step
      })(),
      check: () => {
        if (state.get(runId)?.state !== 'running') throw new CrawlInterrupted()
      },
      begin: (seed, initial) => {
        this.db.prepare('UPDATE crawl_jobs SET seed=?,counts=? WHERE runId=?').run(JSON.stringify(seed), JSON.stringify(initial), runId)
      },
      append: (record, data, current) => this.transaction(() => {
        insert.run(runId, record, data)
        counts.run(JSON.stringify(current), runId)
      }),
      finish: () => { this.db.prepare('UPDATE crawl_jobs SET finishing=1 WHERE runId=?').run(runId) },
    }
    return { ...task, journal }
  }

  stopped(runId: number) {
    const state = this.db.prepare('SELECT state FROM runs WHERE id=?').get(runId)?.state
    if (state === 'pausing') {
      this.db.prepare("UPDATE runs SET state='paused', progress='Paused at a checkpoint' WHERE id=?").run(runId)
    } else if (state === 'cancelling') this.closeJob(runId, 'cancelled', 'Cancelled. No report generated.')
    else throw new Error('Unexpected crawl interruption')
  }

  progress(runId: number, message: string) {
    this.db.prepare("UPDATE runs SET state='running', progress=? WHERE id=? AND state IN ('queued','running')").run(message, runId)
  }

  private closeJob(runId: number, state: 'cancelled' | 'failed', message: string) {
    this.transaction(() => {
      this.db.prepare('UPDATE runs SET state=?, progress=? WHERE id=?').run(state, message, runId)
      if (state === 'failed') this.db.prepare(`INSERT INTO monitor_events(siteId,runId,created,message)
        SELECT siteId,id,?,? FROM runs WHERE id=?`).run(stamp(), `Audit failed: ${message}`, runId)
      this.db.prepare('DELETE FROM crawl_jobs WHERE runId=?').run(runId)
    })
  }

  fail(runId: number, message: string) {
    if (this.db.prepare('SELECT state FROM runs WHERE id=?').get(runId)?.state === 'cancelling') {
      this.closeJob(runId, 'cancelled', 'Cancelled. The current operation failed before completion.')
      return
    }
    this.closeJob(runId, 'failed', message)
  }

  complete(runId: number, audit: Audit) {
    const findings = allFindings(audit)
    const high = findings.filter(f => f.severity === 'High').length
    const partial = audit.notes.length > 0 || audit.vitals.notes.length > 0 ||
      audit.pages.some(p => p.status === null || (p.html && !p.html.accessibilityChecked))
    const siteId = id.parse(this.db.prepare('SELECT siteId FROM runs WHERE id=?').get(runId)?.siteId)
    const prior = this.db.prepare(`SELECT id,report FROM runs WHERE siteId=? AND id<? AND report IS NOT NULL
      ORDER BY id DESC LIMIT 1`).get(siteId, runId)
    const change = prior ? auditChange(id.parse(prior.id), JSON.parse(String(prior.report)), audit) : null
    const message = alertMessage(audit.pages.length, high, partial, change)
    this.transaction(() => {
      this.db.prepare('UPDATE runs SET state=?,progress=?,pages=?,findings=?,high=?,report=? WHERE id=?')
        .run(partial ? 'partial' : 'complete', partial ? 'Some evidence is unavailable' : 'Report ready',
          audit.pages.length, findings.length, high, JSON.stringify(audit), runId)
      this.db.prepare('INSERT INTO monitor_events(siteId,runId,created,message,delta) VALUES(?,?,?,?,?)')
        .run(siteId, runId, stamp(), message, change ? JSON.stringify(change) : null)
      this.db.prepare('DELETE FROM crawl_jobs WHERE runId=?').run(runId)
    })
  }

  report(teamId: number, runId: number): Audit {
    const row = this.db.prepare(`SELECT report FROM runs r JOIN workspace_sites s ON r.siteId=s.id WHERE s.teamId=? AND r.id=?`)
      .get(teamId, runId)
    if (!row?.report) throw new UserError('Audit report not found or not ready.', 404)
    return JSON.parse(String(row.report))
  }

  private latestAuditId(teamId: number, siteId: number) {
    this.site(teamId, siteId)
    const last = this.db.prepare('SELECT id FROM runs WHERE siteId=? AND report IS NOT NULL ORDER BY id DESC LIMIT 1').get(siteId)
    return last ? id.parse(last.id) : null
  }

  latestUrls(teamId: number, siteId: number) {
    const runId = this.latestAuditId(teamId, siteId)
    if (!runId) return null
    return { runId, urls: this.report(teamId, runId).pages.map(page => page.url) }
  }

  beginIndex(teamId: number, siteId: number, property: string, runId: number | null,
    selection: string[] | InspectionResult) {
    if (runId !== this.latestAuditId(teamId, siteId)) throw new UserError('The latest audit changed. Review the selection again.', 409)
    return this.transaction(() => {
      const single = !Array.isArray(selection)
      const evidenceId = single ? this.save(teamId, siteId, { kind: 'inspection', result: selection }, googleSource) : null
      const created = stamp()
      const saved = this.db.prepare('INSERT INTO index_reports(siteId,property,runId,evidenceId,created,finished) VALUES(?,?,?,?,?,?)')
        .run(siteId, property, runId, evidenceId, created, single ? created : null)
      const reportId = Number(saved.lastInsertRowid)
      const insert = this.db.prepare('INSERT INTO index_readings(reportId,record,url) VALUES(?,?,?)')
      const urls = single ? [selection.url] : selection
      urls.forEach((url, i) => insert.run(reportId, i + 1, url))
      if (single) this.recordIndex(reportId, 1, selection, created)
      return { reportId, evidenceId }
    })
  }

  attemptIndex(reportId: number, record: number) {
    const updated = this.db.prepare(`UPDATE index_readings SET observed=?
      WHERE reportId=? AND record=? AND state='pending' AND observed IS NULL`).run(stamp(), reportId, record)
    if (!updated.changes) throw new UserError('This inspection was already attempted or stopped.', 409)
  }

  recordIndex(reportId: number, record: number, result: InspectionResult | string, observed = stamp()) {
    const failed = typeof result === 'string'
    const updated = this.db.prepare(`UPDATE index_readings SET observed=?,state=?,issue=?,result=?
      WHERE reportId=? AND record=? AND state='pending' AND url=coalesce(?,url)`)
      .run(observed, failed ? 'failed' : indexVerdict(result), failed ? result : null,
        failed ? null : JSON.stringify(result), reportId, record, failed ? null : result.url)
    if (!updated.changes) throw new UserError('The inspection does not match a pending URL.', 409)
  }

  finishIndex(reportId: number, reason: string | null) {
    this.transaction(() => {
      this.db.prepare(`UPDATE index_readings SET state='failed',issue='Interrupted during inspection. This request may have consumed quota.'
        WHERE reportId=? AND state='pending' AND observed IS NOT NULL`).run(reportId)
      this.db.prepare("UPDATE index_readings SET state='skipped' WHERE reportId=? AND state='pending'").run(reportId)
      this.db.prepare('UPDATE index_reports SET finished=?,stopped=? WHERE id=? AND finished IS NULL').run(stamp(), reason, reportId)
    })
  }

  indexReports(teamId: number, siteId: number): IndexCapture[] {
    this.site(teamId, siteId)
    const reports = new Map<number, IndexCapture>()
    const rows = this.db.prepare(`SELECT r.*,o.state,count(*) AS n FROM index_reports r
      JOIN index_readings o ON o.reportId=r.id WHERE r.siteId=? GROUP BY r.id,o.state ORDER BY r.id DESC`)
    for (const row of rows.iterate(siteId)) {
      const reportId = id.parse(row.id)
      const report = reports.get(reportId) ?? {
        ...capture.parse(row), total: 0, counts: { indexed: 0, excluded: 0, error: 0, unknown: 0, failed: 0, skipped: 0, pending: 0 },
      }
      const state = reading.shape.state.parse(row.state)
      report.counts[state] = id.parse(row.n)
      report.total += report.counts[state]
      reports.set(reportId, report)
    }
    return [...reports.values()]
  }

  private indexReport(teamId: number, siteId: number, reportId: number) {
    this.site(teamId, siteId)
    const row = this.db.prepare('SELECT * FROM index_reports WHERE id=? AND siteId=?').get(reportId, siteId)
    if (!row) throw new UserError('Index report not found for this website.', 404)
    if (!row.finished) throw new UserError('Wait for this index report to finish.', 409)
    return capture.parse(row)
  }

  indexSample(teamId: number, siteId: number, reportId: number): IndexSample {
    const { property } = this.indexReport(teamId, siteId, reportId)
    const rows = this.db.prepare(`SELECT o.*,p.seenBefore,p.wasIndexed FROM index_readings o LEFT JOIN (
      SELECT prev.url,1 AS seenBefore,max(prev.state='indexed') AS wasIndexed
      FROM index_reports r JOIN index_readings prev ON prev.reportId=r.id
      WHERE r.siteId=? AND r.property=? AND r.id<? AND r.finished IS NOT NULL AND prev.state IN ('indexed','excluded','error')
      GROUP BY prev.url
    ) p ON p.url=o.url WHERE o.reportId=? ORDER BY o.record`).all(siteId, property, reportId, reportId)
    const overlaps = this.db.prepare(`SELECT r.id,count(*) AS shared FROM index_reports r
      JOIN index_readings prev ON prev.reportId=r.id JOIN index_readings o ON o.reportId=? AND o.url=prev.url
      WHERE r.siteId=? AND r.property=? AND r.id<? AND r.finished IS NOT NULL
      GROUP BY r.id ORDER BY shared DESC,r.id DESC`).all(reportId, siteId, property, reportId)
    return {
      id: reportId, siteId, property, overlaps: z.array(z.object({ id, shared: id })).parse(overlaps),
      rows: rows.map(row => ({ ...indexReading(row), seenBefore: !!row.seenBefore, wasIndexed: !!row.wasIndexed })),
    }
  }

  indexTimeline(teamId: number, siteId: number, reportId: number, record: number): IndexReading[] {
    const { property } = this.indexReport(teamId, siteId, reportId)
    const rows = this.db.prepare(`SELECT o.* FROM index_reports r JOIN index_readings o ON o.reportId=r.id
      WHERE r.siteId=? AND r.property=? AND r.finished IS NOT NULL AND o.url=(
        SELECT url FROM index_readings WHERE reportId=? AND record=?
      ) ORDER BY r.id`).all(siteId, property, reportId, record)
    if (!rows.length) throw new UserError('URL record not found in this index report.', 404)
    return rows.map(indexReading)
  }

  private checkLatest(teamId: number, siteId: number, runId: number) {
    if (this.latestAuditId(teamId, siteId) !== runId) throw new UserError('Use the latest available audit of this website. Refresh the site review.', 409)
  }

  fixes(teamId: number, siteId: number, runId: number): TrackedFix[] {
    this.checkLatest(teamId, siteId, runId)
    const rows = z.array(fix).parse(this.db.prepare('SELECT * FROM fixes WHERE siteId=? ORDER BY baselineId,code').all(siteId))
    if (!rows.length) return []
    const latest = this.report(teamId, runId)
    const results: TrackedFix[] = []
    for (const baselineId of new Set(rows.map(row => row.baselineId))) {
      const baseline = baselineId === runId ? latest : this.report(teamId, baselineId)
      const plan = actionPlan(baseline)
      for (const { code, stage, afterId, revision } of rows.filter(row => row.baselineId === baselineId)) {
        const item = plan.find(action => action.code === code)
        if (!item) throw new UserError('A tracked rule is missing from its baseline report.', 409)
        results.push({ baselineId, afterId, revision, stage, item, retest: runId > afterId ? retest(item, baseline, latest) : null })
      }
    }
    return results
  }

  changeFix(teamId: number, siteId: number, change: z.infer<typeof fixChange>) {
    const { code, stage, runId, revision } = change
    this.checkLatest(teamId, siteId, runId)
    if (this.busy(siteId)) throw new UserError('Wait for the active audit to finish before changing tasks.', 409)
    const row = this.db.prepare('SELECT * FROM fixes WHERE siteId=? AND code=?').get(siteId, code)
    const previous = row && fix.parse(row)
    if ((previous?.revision ?? 0) !== revision) throw new UserError('This task changed. Refresh the site review before editing.', 409)
    if (!previous && (!stage || !actionPlan(this.report(teamId, runId)).some(item => item.code === code))) {
      throw new UserError('Choose a finding from this website audit.')
    }
    if (stage === null) {
      this.db.prepare('DELETE FROM fixes WHERE siteId=? AND code=?').run(siteId, code)
      return
    }
    const afterId = stage === 'Ready for retest' ? runId : previous?.afterId ?? runId
    // Use SQLite's fresh revision on every write, even after a task was removed and re-created.
    this.db.prepare(`INSERT INTO fixes(siteId,code,stage,baselineId,afterId) VALUES (?,?,?,?,?)
      ON CONFLICT(siteId,code) DO UPDATE SET stage=excluded.stage,afterId=excluded.afterId,revision=excluded.revision`)
      .run(siteId, code, stage, runId, afterId)
  }

  save(teamId: number, siteId: number, data: Evidence, source: string) {
    this.site(teamId, siteId)
    const result = this.db.prepare('INSERT INTO evidence(siteId,created,kind,source,result) VALUES (?,?,?,?,?)')
      .run(siteId, stamp(), data.kind, source, JSON.stringify(data))
    return Number(result.lastInsertRowid)
  }

  evidence(teamId: number, evidenceId: number): Evidence {
    const row = this.db.prepare(`SELECT result FROM evidence e JOIN workspace_sites s ON e.siteId=s.id WHERE teamId=? AND e.id=?`)
      .get(teamId, evidenceId)
    if (!row) throw new UserError('Evidence not found.', 404)
    return JSON.parse(String(row.result))
  }
}
