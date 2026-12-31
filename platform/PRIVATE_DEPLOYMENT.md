# Sitefold private deployment plan

**Decision: stay on loopback until approved.** This plan targets a small,
trusted team on an existing private Windows host. It does not provision
infrastructure, publish a service, migrate a local database or authorize
spending. Public SaaS, payments and high availability are out of scope.

## Target and approvals

```text
Approved users on the private network or VPN
  -> HTTPS reverse proxy with access controls, on the same host
  -> 127.0.0.1:<port>  (one supervised Sitefold process)
  -> private local SQLite volume, Python helpers and offline browser for PDFs
```

One process owns the queue, schedules and exclusively locked database. Do not
use replicas, shared storage or a second writer. If the team needs independent
tenant isolation or automatic failover, defer release and review a different
architecture. For one operator, the [loopback application](README.md) avoids
the proxy and certificate entirely.

Before scheduling a change, record decisions for:

| Owner | Required decision |
|---|---|
| Service owner | Host, private DNS name, network allowlist, named operators, workspace owners, account recovery, maintenance window and any cost approval. |
| Data owner | Permitted sites, crawl scope and recurrence, people allowed to see reports and alerts, retention and retirement of journals, downloads, logs and backups. Archiving is not deletion. |
| Operator | TLS certificate and renewal, encrypted storage and access controls, monitoring, incident contact, maximum acceptable data loss and recovery time. |

Leave Google credentials unset unless separately approved. Authorization to
check a website does not authorize sending its address or property to Google.
Review [data flows](../docs/SECURITY.md) before enabling any optional service.

## Stage without opening a route

1. Use a separate reviewed release directory, an unprivileged service account
   and an absolute private data path outside the web root and checkout.
   Keep the previous build and its configuration available. Do not point a
   rehearsal at a running local instance or copy a live SQLite file.
2. Follow the [Windows build and tests](README.md#install-start-and-stop-on-windows)
   with the lockfile and development dependencies **before** setting production
   mode. Require passing platform and library tests on the target. Check that
   the account can run Python and sandboxed Chrome or Edge for PDF generation.
3. Bootstrap on the isolated host with no proxy route and no other local
   users. Set `SITEFOLD_PORT` to an unused port and `SITEFOLD_DATA_DIR` to
   the approved fresh directory. Leave `NODE_ENV`, `SITEFOLD_ORIGIN` and
   provider settings unset, including in any environment file. Start locally,
   provision only approved accounts, assign roles and sign out. Each new
   account also owns its own workspace. Stop with Ctrl+C and wait for shutdown.
4. Take a [verified snapshot](README.md#storage-backups-and-recovery) while
   stopped. Rehearse restore to a **new** directory, verify history, expired
   sessions and disabled schedules. Restored unfinished jobs must be failed,
   not resumed; their checkpoints are discarded. Measure recovery time. Protect copies of
   all workspaces as carefully as the source. An existing-data transition
   needs separate approval; never merge the local databases automatically.

The private HTTPS profile retains **Starter** (3 active sites, 5 URL records
per run, 20 runs per UTC month, 1 seat) and **Studio** (20 sites, 100 records,
200 runs, 5 seats) limits. Local quota-free crawling, Deep and Full website
are not private-server features. Before changing profiles, turn off schedules
and finish or explicitly cancel pending local work, including replay jobs.
Check active sites, saved limits, usage and seats against the target plan.
Changing the origin does not resize existing work or authorize a migration.

## Configure the private service

- Retain the chosen port and data path. Set `NODE_ENV=production` and
  `SITEFOLD_ORIGIN` to the exact HTTPS origin, with no path or trailing slash.
  `https://audit.example.test` is illustrative only. Unset `SITEFOLD_OLLAMA_MODEL`.
- Bind the TLS proxy to the private network only. Authenticate and rate-limit
  approved users. Preserve the configured `Host`, replace rather than append
  `X-Forwarded-Proto: https`, and never expose the upstream port. Exclude
  cookies, authorization headers, bodies and query strings from logs.
- Restrict outbound access to approved destinations. Keep schedules off
  until owners authorize recurring reads. If OAuth is later approved, register
  the **HTTPS** callback shown under **Connections**, not a local address.
- With the database stopped, run `npm.cmd run preflight` from `platform`
  under the service identity. This checks provisioned accounts and runs a
  synthetic offline browser test even though interactive replay is disabled.
  On success, start one supervised `npm.cmd start` process. Allow graceful
  shutdown to pause eligible crawls, finish reports and close SQLite before
  starting a replacement. On a normal restart, review paused jobs and
  confirm scope before resuming. Google checks are skipped on resume.

## Acceptance and rollback

Initially allow only the operator through the proxy. **Do not admit the team
until all checks pass**:

- The private hostname has a trusted certificate. Through the proxy,
  `GET /api/health` returns HTTP 200 and `{"status":"ready"}`. The Node
  listener remains on loopback. Unapproved clients cannot reach the service.
- Sign-in and sign-out work. Cookies are Secure, HttpOnly and SameSite=Lax.
  Confirm HTTPS enforcement and HSTS. Registration, local project selection,
  local AI and browser replay are unavailable. A test viewer cannot modify
  the owner's workspace or acknowledge alerts.
- Run the offline example: five URL records, four HTML pages, two high
  priority actions. Rehearse the [site review and retest](README.md#tracking-and-verifying-a-fix),
  verify a viewer cannot change tasks, compare with the Harbor fixture and
  reopen the comparison PDF. Repeat with one URL: expect a coverage notice,
  not automatic repair credit. Check the alert center, trend export and
  report history. No customer data or live site is needed.
- Confirm alerts for failed health checks, low disk, stalled work, backup
  age and certificate expiry. Agree a stopped-service backup schedule and
  repeat restore drills within the approved recovery targets. Sitefold's
  in-app audit alerts do not replace operator infrastructure monitoring.

On failure, withdraw the proxy route, block new work and gracefully stop the
process. Preserve the failed copy. Restore the previous trusted release and
its compatible data directory, or restore the verified snapshot into a new
directory. Changes since that snapshot are not replayed. Repeat acceptance
before reopening. Reauthorize schedules individually. For a first release
with no prior service, leave the route closed and continue on loopback.

Plan based on the [server](src/server.ts), [runtime checks](src/runtime.ts),
[API](src/api.ts), [recovery commands](src/operations.ts) and
[release tests](tests/release.test.ts), reviewed 2026-12-30. Local tests are
not proof of the target host's TLS, network isolation or operational readiness.
