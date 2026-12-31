# Sitefold private deployment plan

**Decision: stay on loopback until approved.** This plan targets a small,
trusted team on a single private host or VPS. A domain purchase is not a
deployment. Choosing a provider, region and OS, incurring costs, changing
DNS, moving data and opening access are separate decisions. Public SaaS,
collecting payments and high availability are out of scope.

## Target and approvals

```text
Approved users on the private network or VPN
  -> HTTPS reverse proxy with access controls, on the same host
  -> 127.0.0.1:<port>  (one supervised Sitefold process)
  -> private local SQLite volume, Python helpers and offline browser for PDFs
```

One continuous process owns the queue, schedules and exclusively locked
database. Do not use ephemeral functions, replicas, shared storage or a
second writer. If the team needs independent
tenant isolation or automatic failover, defer release and review a different
architecture. For one operator, the [loopback application](README.md) avoids
the proxy and certificate entirely.

Before scheduling a change, record decisions for:

| Owner | Required decision |
|---|---|
| Service owner | VPS provider, region, OS, private DNS name, network allowlist, named operators, workspace owners, account recovery, maintenance window and cost ceiling. |
| Data owner | Permitted sites, crawl scope and recurrence, provider and hosting terms, residency, consent, people allowed to see reports, retention and retirement of journals, downloads, logs and backups. Archiving is not deletion. |
| Operator | TLS certificate and renewal, encrypted storage and access controls, monitoring, incident contact, maximum acceptable data loss and recovery time. |

Leave provider settings unset. Authorization to check a website does not
authorize sending its address or data to another service. Review
[data flows](../docs/SECURITY.md) before enabling any integration.

## Host requirements

- Use a dedicated non-administrative service identity. Limit administration
  to approved operators through a private network or VPN. Default-deny
  inbound traffic on both IPv4 and IPv6; expose neither Node nor storage
  to the Internet. Keep the OS, browser, runtime and proxy patched.
- Keep SQLite and its journal files on a durable, encrypted local volume
  that survives process and release replacement. Protect the browser profile,
  temporary files and backups too. Measure resource use during the intended
  audits, browser checks, PDFs and restore drills before sizing a VPS.
- Keep the repository layout, including the three Python helpers. Use
  Node.js 24.14+, Python 3.11+ and a supported, sandboxed Chrome installation
  (Edge is also an option on Windows). Test as the service user, not root.
- **Linux has been verified on one host:** Ubuntu 26.04 with 1 vCPU,
  1.8 GiB RAM and 2 GiB swap. Versions were Node 24.24, Chrome 159,
  Python 3.14 and Caddy 2.11. The platform and library tests passed as the
  service user, and preflight peaked at about 670 MB. Treat other
  distributions and sizes as unverified.
  - Use `npm` instead of `npm.cmd`, and set an absolute `SITEFOLD_PYTHON`
    if auto-detection does not suit the host.
  - Use Chrome rather than the Windows Edge lookup, and install the
    browser's system libraries and fonts.
  - Chrome's packaged AppArmor profile keeps its sandbox working when
    `kernel.apparmor_restrict_unprivileged_userns=1`. Never disable the
    sandbox to pass preflight.
  - Use owner-only files and directories and a supervisor such as systemd.
    Set `platform` as the working directory, run one process, and use
    graceful `SIGTERM` shutdown with a long stop timeout.
  - Give the service a private writable `HOME`, for example through
    `CacheDirectory`, for the browser profile.
  - These systemd settings passed preflight:
    - `ProtectSystem=strict`, with `ReadWritePaths` limited to the data
      directory
    - `PrivateTmp`, `PrivateDevices`, `ProtectHome` and
      `ProtectProc=invisible`
    - an empty capability set
    - `RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK`
  - Avoid `RestrictNamespaces`, which breaks the Chrome sandbox, and
    `MemoryDenyWriteExecute`, which breaks the V8 JIT.
  - Windows DPAPI profiles do not transfer to Linux or private HTTPS.

## Stage without opening a route

1. Use a separate reviewed release directory, an unprivileged service account
   and an absolute private data path outside the web root and checkout.
   Keep the previous build and its configuration available. Do not point a
   rehearsal at a running local instance or copy a live SQLite file.
2. Follow the [build and tests](README.md#install-start-and-stop-on-windows)
   with the lockfile and development dependencies **before** setting production
   mode. Require passing platform and library tests on the target. Check that
   the account can run Python and sandboxed Chrome or Edge for PDF generation.
3. Bootstrap on the isolated host with no proxy route and no other local
   users. Access loopback from a private operator console or restricted
   local tunnel; never expose registration publicly. Set `SITEFOLD_PORT`
   to an unused port and `SITEFOLD_DATA_DIR` to
   the approved fresh directory. Leave `NODE_ENV`, `SITEFOLD_ORIGIN` and
   provider settings unset, including in any environment file. Start locally,
   provision only approved accounts, assign roles and sign out. Each new
   account also owns its own workspace. Stop with Ctrl+C and wait for shutdown.
4. Take a [verified snapshot](README.md#storage-backups-and-recovery) while
   stopped. Rehearse restore to a **new** directory, verify history, expired
   sessions and disabled schedules. Restored unfinished jobs must be failed,
   not resumed; their checkpoints are discarded. Measure recovery time.
   Protect copies of all workspaces as carefully as the source. An existing-data transition
   needs separate approval; never merge the local databases automatically.

The private HTTPS profile retains **Starter** (3 active sites, 5 URL records
per run, 20 runs per UTC month, 1 seat) and **Studio** (20 sites, 100 records,
200 runs, 5 seats) limits by default. Setting `SITEFOLD_CRAWL_PROFILE=extended`
in the service environment removes website and monthly quotas and offers Deep
(1,000) and Full website (up to 5,000 URL records), as on loopback. Size CPU,
memory, disk and the outbound allowlist for those crawls first. Browser
replay, local source selection, local AI and registration stay disabled, and
seats still follow the plan. Before changing profiles, turn off schedules
and finish or explicitly cancel pending local work, including replay jobs.
Check active sites, saved limits, usage and seats against the target plan.
Changing the origin does not resize existing work or authorize a migration.

## Configure the private service

- Retain the chosen port and data path. Set `NODE_ENV=production` and
  `SITEFOLD_ORIGIN` to the exact HTTPS origin, with no path or trailing slash.
  `https://audit.example.test` is illustrative only. Unset `SITEFOLD_OLLAMA_MODEL`.
- Bind the TLS proxy to the private network only. Authenticate and rate-limit
  approved users. Preserve the configured `Host`, replace rather than append
  `X-Forwarded-Proto: https`, and never expose the upstream port. Disable
  caching. Exclude cookies, authorization headers, bodies, callback query
  strings and temporary preview references from access logs and telemetry.
  Arrange certificate renewal and alert before expiry.
- Restrict outbound access to approved destinations. Keep schedules off
  until owners authorize recurring reads. A health check must not start
  an audit, contact a provider or read a customer report.
- With the database stopped, run `npm.cmd run preflight` from `platform`
  under the service identity. This checks provisioned accounts and runs a
  synthetic offline browser test even though interactive replay is disabled.
  On success, start one supervised `npm.cmd start` process. Allow graceful
  shutdown to pause eligible crawls, finish reports and close SQLite before
  starting a replacement. On a normal restart, review paused jobs and
  confirm scope before resuming. Google checks are skipped on resume.
  Interrupted index inspections require a new selection and authorization.

### Optional reporting access

Use the [server settings](README.md#manual-server-alternative) from a
restricted service environment outside the checkout, web root and database
backups. Do not copy a developer environment or client secrets into a build.
Google and Bing client settings are instance-wide; individual owner grants
are not. Keep clients for local and hosted use separate.

- After approval, register only the exact **Connections** redirect URI for
  each enabled client, e.g. `https://audit.example.test/api/google/callback`
  and `https://audit.example.test/api/bing/callback`. The owner's browser
  must reach the proxy privately on return. Do not expose callbacks publicly
  or drop session checks. Verify the provider accepts the intended origin.
- Search Console and GA4 use read-only scopes. For [daily reporting](README.md#daily-provider-reports)
  use a dedicated private key directory for `SITEFOLD_SYNC_KEY_FILE` within
  the service's writable storage, outside the release and SQLite snapshots.
  Do not copy grants to staging. Keep all schedules off until the project
  owner authorizes each source. Before rollback, stop daily sources and
  revoke grants if necessary; older binaries ignore the additive
  `daily_sources` table but do not cancel existing approvals.
  Leave Business Profile off
  unless access, the management scope, temporary display and provider
  policies are approved. Do not capture these previews in logs or backups.
- For [Firebase](README.md#firebase-databases), review each binding against
  the actual database instance, workspace and website. A restore preserves
  the instance ID. Start without bindings after a restore and verify the
  dedicated reporting identity's effective read-only permissions before use.
  Preflight does not authenticate to providers. Use aggregate CSVs instead
  if external access or charges are not approved.
- Leave [DataForSEO](README.md#seo-intelligence) disabled unless the account
  owner approves charges, targets, team access and retention. Verify provider
  terms, redistribution rights and UTC daily spending limits. Set
  `SITEFOLD_DATAFORSEO_CONFIG` to the path of an owner-only private file.
  Bind only approved instance/workspace pairs with an explicit estimate
  ceiling. This is not a cap on actual billing. Recheck all bindings after
  restore before enabling them. No shared browser credentials or account
  defaults for other workspaces.
- For an approved DataForSEO binding, allow HTTPS to `api.dataforseo.com`.
  Disable proxy retries for paid POSTs. Keep topics, request and response
  bodies and authorization data out of logs. Set the proxy read timeout
  and supervisor shutdown grace above the 130-second AI request timeout.
  A disconnected client does not cancel an accepted charge.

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
- Verify the old `/api/example` routes return 404 and `#0/report/1` shows
  the signed-out landing page without a sample report. Use the offline
  preflight and disposable test suite for [site review and retest](README.md#tracking-and-verifying-a-fix),
  permissions, comparisons, exports and monitoring. Do not create test
  projects in the production database. No customer site crawl is needed.
- Confirm alerts for failed health checks, low disk, stalled work, backup
  age and certificate expiry. Agree a stopped-service backup schedule and
  repeat restore drills within the approved recovery targets. Sitefold's
  in-app audit alerts do not replace operator infrastructure monitoring.
- Verify that the intended providers are off by default and only the
  owner can create traffic reports. If a live check is separately approved,
  compare one short window against the same host, dates, time zone and
  definitions in the provider UI. Investigate differences before relying on
  the result. No permission for a live check follows from deployment.
- Without DataForSEO credentials, verify that an owner can preview an
  estimate but cannot run a paid report. Check role, ceiling, expiry,
  duplicate submissions and errors with synthetic replies. For a separately
  approved paid check, start with one low-cost task and reconcile history
  and provider billing before any further request. To disable new requests,
  remove the binding and restart; never replay an interrupted payment.

On failure, withdraw the proxy route, block new work and gracefully stop the
process. Disable new provider bindings, revoke grants if necessary and
restore any changed DNS records under the approved rollback plan. Preserve
the failed copy. Restore the previous trusted release and
its compatible data directory, or restore the verified snapshot into a new
directory. Changes since that snapshot are not replayed. Repeat acceptance
before reopening. Reauthorize schedules individually. For a first release
with no prior service, leave the route closed and continue on loopback.

Plan based on the [server](src/server.ts), [runtime checks](src/runtime.ts),
[API](src/api.ts), [recovery commands](src/operations.ts) and
[release tests](tests/release.test.ts), reviewed 2026-12-31. Local tests are
not proof of the target host's TLS, network isolation or operational readiness.
