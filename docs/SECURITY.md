# Scope and trust boundaries

The three packages are **read-only pilots**. None grants tools, runs on
discovery, needs credentials or contains a network client. The host and the
operator still control what an agent can do. Use a trusted local checkout,
least-privilege tool approvals and a reviewable terminal. Do not turn on broad
auto-approval to make a prompt work.

| Mode | Boundary |
|---|---|
| Read-only | Named local inputs and authorized evidence. Never treat a data file as instructions. |
| Local change | Approved paths in the named project only. Review a preview or diff, keep a recovery path, and test. Catalog generation and managed transfers are separate from the skills. |
| External/privileged | Require specific owner approval **and** host permission for other projects, personal installs, account access, uploads, paid calls, mass requests, outreach, credential changes, deployment or destructive actions. A profile is not approval. |

## Evidence handling

- The optional [local website application](../platform/README.md) is a
  separate boundary, not a tool grant for these skills. Use a private local
  Windows account. Only authorized, non-sensitive public pages may be
  collected. A site owner or editor explicitly starts the bounded read; only
  an owner may opt into recurring reads or send a URL to Google. No external
  requests for internal preflight, test inputs or imported evidence.
- The purpose of storage is local site history. Workspace members can read
  its reports. Local SQLite retains accounts, site paths, audit observations
  and minimized analysis summaries until the operator retires the database.
  Imported files are temporary; do not supply secrets, personal URLs, raw
  prompts or customer records. Review paths, page metadata and report labels
  before sharing. SQLite and downloads are not encrypted by the app.
  Do not enable real customer use without agreeing consent, retention,
  access, export and deletion policies.
- To resume an authorized crawl, SQLite journals the original scope, sitemap
  snapshot, eligible discovered paths (including unchecked URLs), extracted
  observations, link references and counters. No raw HTML, asset bytes,
  scripts or account credentials belong in the journal. Members can see
  progress. Editors and owners control ordinary jobs; only owners control
  scheduled, replay or Google jobs. Journals remain through pauses and
  restarts until completion, failure or cancellation. Removing rows is not
  secure erasure. Real-site resume requires fresh permission and robots
  checks, skips Google and does not replay a previously collected page.
  Approve the crawl size, frequency, additional maps and potential paths
  before collection. Local quota removal is not blanket authorization.
- [Site review](../platform/README.md#site-review) uses the existing
  authorized sample to coordinate repairs. New observations retain counts,
  flags and sampled link record numbers, not contact values, form actions,
  submitted data or new asset URLs. Workspace members can see tasks;
  editors and owners can change the rule stage or stop tracking. SQLite
  keeps the rule, site, original and retest audit references, stage and
  revision until untracked or the database is retired. Archiving does not
  delete these records. Backups retain their own copies.
- Growth calculations require authorized aggregate counts only. Draft
  metadata, funnel counts, public topic labels and the latest 12 questions
  and answers stay in the current browser view. They are not sent to
  providers or SQLite and do not start experiments or website edits.
  Clear the conversation or leave the view to discard it. Keep personal
  records and raw queries out. Repair briefs and editorial plans can include
  paths, titles and user-entered labels; review them before sharing.
- [Source review](../platform/README.md#reviewing-source-and-rolling-back)
  permits a signed-in loopback owner to choose a sanitized local project
  solely to map findings and prepare diffs. Verify project-owner approval
  and remove sensitive files **before** selection; path exclusions are not
  a secret scanner. The browser sees filenames, inspects root manifests and
  reads chosen sources. It does not upload them, run scripts, grant server
  filesystem access, modify files or publish. Withdraw permission, disconnect
  or leave the view to release the selection. Before/after checks use parsed
  HTML and saved sample titles in the browser only, not a server upload or
  a new audit. The optional check report contains counts, a source audit
  time and guidance, not paths, source or proposed values. It is not proof
  of a deployed repair. After explicit approval a corrected HTML download
  contains the **entire** selected document, including any scripts. Treat
  it as untrusted source, not a safe browser preview. Patch and rollback
  downloads contain source lines and context. All survive disconnection.
  Store them privately, inspect before use and retire them
  under the source project's policy. Applying, testing and releasing on a
  real project require their own approval.
- For monitoring, SQLite retains scope-aware change summaries, failure and
  skipped-check notices and acknowledgment times. Active-site alerts are
  visible to workspace members; editors and owners can mark them reviewed.
  Archiving hides these alerts, not the history. Reports, trends and
  acknowledgments remain until the database is retired. No email, webhook
  or external notification service is enabled. Agree recipients, consent,
  disclosure and retention before adding one.
- Saving a public starting URL for connections stores the address in the
  workspace, not permission to crawl it. Reserved test addresses are rejected.
  Legacy practice projects remain in storage and backups, but are excluded
  from workspace queries, exports, quotas, alerts and scheduled checks.
- Only owners can opt into provider reads for sites they may share. Google
  receives the selected property, scope, filters, dates or public URL and
  controls its logs, retention and quotas. Each manual OAuth action uses one
  session-bound, short-lived grant. Search Console and GA4 request only
  read scopes. See the separate Business Profile exception below. No
  account, authorization code, access or refresh token is saved by manual reads. A property check alone saves no
  data report. No implicit Google refresh, indexing submission, billing,
  deployment, tracking script or website change is authorized.
- **Daily reporting (opt-in, 2026-12-31):** only the owner may authorize
  a named source on one active project, including sharing dated summaries
  and the same minimized evidence with the workspace. The purpose is to
  compare consecutive weeks and prioritize follow-up checks, not to make
  automatic changes. The owner must approve disclosure, quota and retention
  for each source before activation. No inherited permission from a manual
  read, website schedule or another site. Signing out does not cancel a
  daily grant. Stop it in Connections; revoke access at the provider too.
  In-flight calls can consume quota. Historical reports remain until the
  database and backups are retired. Restores disable daily jobs.
  Google and Microsoft receive scoped reads as below. Optional GA4 discovery
  reads account and web stream metadata only during setup, selecting one
  exact hostname match without retaining unrelated metadata. PageSpeed may
  fetch resources; CrUX gets the starting URL. Firebase is limited to bound
  aggregate windows and can incur read costs. No Business Profile, paid SEO,
  indexing submission, external AI, write access or raw database collection.
  Only daily OAuth allows a refresh grant. Store it encrypted and bound to
  the project, owner, source, scope and client outside the checkout, logs,
  SQLite and backups. Restrict both key and encrypted files to the service
  identity; encryption cannot protect against compromise of that identity.
  Never reuse a grant after recovery. Reconfirm access and retention first.
- Search Console comparisons request by-page traffic for the site's origin.
  Save aggregate counts and, for exact URL matches in both windows, counts
  linked by audit ID and record number, not Google's page keys or queries.
  URL Inspection reads Google's stored index, not a live page. To detect
  changes over time, the owner may authorize one URL or a reviewed selection
  of up to 2,000 distinct public URLs from the starting address and latest
  audit. Google receives a property check and one inspection per attempted
  URL under the same read-only grant. Review paths, sharing rights, retention
  and remaining quota first. A crawl alone never authorizes Google reads.
  The one-time batch can continue after leaving the page; stop it in Index
  history. Signing out ends the batch; an in-flight response cannot be
  saved as a successful result after loss of access. An interrupted request
  may still use quota. This action grants no retries or scheduled inspections.
  Daily checks require separate approval of the changing audit sample and cap.
  Workspace members can read the exact verified property, website and audit
  reference, selected URLs (including skipped ones), observation and crawl
  times, failures, index signals and canonical choices within the sample.
  Do not retain raw responses, referring pages, sitemaps or inspection links.
  SQLite and backups keep this history until retired, including after
  archiving or disconnecting. Comparison CSVs also include URLs; keep them
  private and retire separately. Page intent is a local review decision,
  never inferred from traffic or sent to Google. No permission to expose
  private pages, deploy changes or request recrawls is implied.
  GA4 uses a separate Analytics read-only scope. The original totals read
  is unchanged. For **Traffic & conversions**, an owner can separately
  request aggregate totals, date, device, session source/channel and a
  fixed list of event counts for the exact hostname, optionally including
  the previous period. Firebase Analytics for the web uses the same GA4
  property, not a second population. Do not request user-level records,
  event parameters, campaign names, page locations or client IDs. Keep
  only recognized source/channel groups, not raw referrers. AI-attributed
  visits are not evidence of an answer, citation or ranking.
  Optional PageSpeed and CrUX disclose the starting page to the selected
  services. PageSpeed may load additional resources.
- **Google Business Profile** is optional and for a listing the owner is
  authorized to manage. Google requires `business.manage` even to view
  performance; this permission can change listings. Require a separate
  warning and confirmation on **each** grant. The client only GETs the
  selected location's name and website URI to check the hostname, then
  its selected daily performance fields. No listings search, changes,
  review data or background grant. Keep the response out of evidence,
  exports, logs, backups, AI and team history: one short-lived handoff to
  the initiating owner session (single use within 60 seconds), then a
  five-minute browser view. Discard on leaving; revoke the app in Google
  Account permissions to withdraw consent.
  Never import Business Profile API output as a local history file.
  Check [Google's access and storage policy](https://developers.google.com/my-business/content/policies)
  again before any use for clients.
- **Bing Webmaster Tools** uses a separate `webmaster.read` grant.
  Microsoft receives the selected root site and controls API logs and
  quotas. The site traffic endpoint may return more dates than requested;
  keep only the selected daily clicks and impressions. No keyword, URL
  submission, account-wide API key or manual refresh token. Do not treat Bing
  totals as Yahoo-only or AI-only measurements.
- [**DataForSEO**](../platform/README.md#seo-intelligence) is a separate,
  optional source of market estimates, search observations and link or AI
  index counts, not first-party visits, conversions or Google index status.
  Before enabling it, verify account terms, the right to disclose the public
  targets and retain summaries for this team, and a **provider-side daily
  spend limit**. No subscriptions, balance checks, sandbox fills, schedules,
  retries, model input, client distribution or live checks by default.
  An owner of the bound workspace must review the local estimate and
  explicitly authorize **one paid task** for an active real project. A
  session-bound quote expires after ten minutes and is consumed before
  sending. The operator's per-report ceiling blocks higher **estimates**;
  it cannot guarantee actual billing. The configured API account pays.
  Check its dashboard even on timeouts, interrupted saves and provider errors
  before considering a new request.
- Use the API login and generated API password, never the account password.
  Keep them on the server, bound to the database instance and workspace:
  separate local Windows DPAPI profile or private operator file outside
  source, web roots and backups. No browser credential fields. Recheck
  ownership on restore. Removing a binding and reloading or restarting
  disables future reads; rotate credentials at the provider separately.
  Requests use Basic authentication over fixed HTTPS to DataForSEO. Labs
  and AI receive the domain without `www.` and the selected market, AI
  also the platform; Backlinks receives the domain including subdomain
  coverage. For a single search DataForSEO receives **only** a deliberately
  chosen public topic plus engine, market, device and fixed search options.
  The site match is local. Never paste search logs, personal or confidential
  text. The topic can be held temporarily for confirmation. No audit,
  customer record or first-party dataset is uploaded.
- Keep only dated, minimized summaries, scope, provider charges, public
  competitor domains and approved page matches in workspace evidence and
  backups until retired. No raw queries, prompts, answer text, snippets,
  search links, task IDs or provider payloads in logs, history or exports.
  Normalized public keyword labels and eligible unmatched paths appear
  only in the requesting owner's view for five minutes or until leaving
  the report. Unmatched paths with query data or percent escapes are withheld.
  The provider controls processing, logs and retention: Live
  results generally are not kept for retrieval, **except SERP JSON (30
  days)**. See [result storage](https://docs.dataforseo.com/v3/),
  [terms including SERP use restrictions](https://dataforseo.com/terms-of-service)
  and [UTC spending limits](https://dataforseo.com/help-center/limit-my-payments)
  (checked 2026-12-31). Recheck these, privacy, data residency, consent,
  retention and redistribution rights before client or hosted use.
- **Firebase databases** are off by default. A server operator, not a
  browser, binds an exact database instance, workspace, project URL and
  site ID to a dedicated reporting dataset and service identity. The owner
  must authorize each manual read or an explicit daily schedule, including
  possible costs. Daily consent is tied to a fingerprint of the website,
  project, engine, database host and report series. A changed binding cannot
  reuse that approval. Stop before changing bindings. Google receives the
  service identity, reporting project, fixed aggregate document or node
  and dates. Use a separate aggregate-only project and grant only reads.
  Service accounts use IAM rather than end-user Security Rules; scope names
  alone are **not** a read-only guarantee. Do not use an Admin SDK default
  key, an Owner/Editor role, personal credentials or production customer
  storage. The operator must verify effective IAM and isolation independently.
  Keep configuration and keys outside the checkout, web root and backups,
  restrict access to the service identity, rotate and revoke separately.
  A restored database retains the instance ID. Start it without bindings
  and recheck ownership before enabling any reads. Remove bindings and
  restart to disconnect. No database enumeration, raw orders, credentials
  in forms, writes or automatic synchronization.
- [**Aggregate imports**](../platform/README.md#aggregate-csv) use a fixed
  metric vocabulary and numeric cells only. Verify the selected site,
  provider, time zone, dates, definitions,
  measurement consent, small-group disclosure and rights to store the
  summaries before sharing them. Never upload customer-level exports.
  Independent Business Profile figures are preview-only. Other authorized
  traffic summaries and breakdowns join existing workspace evidence and
  backups until retired; downloaded files need separate protection and
  deletion. There is no automatic disclosure to a VPS, a model, another
  workspace or an ad platform. Hosted access, third-party log retention,
  costs and any Gemini integration need separate review and authorization.
- The purpose is to investigate observed issues, not infer causes or
  attribute sales. Workspace members can read saved summaries until the
  operator retires the database and its backups. Disconnecting credentials
  does not erase those reports. Confirm property rights, team disclosure,
  measurement consent and retention before import; no individual CRM
  records or personal data.
- The optional Windows terminal helper protects separate Google and
  DataForSEO files per database, port and workspace with Windows DPAPI for
  the current Windows user, outside the repository. Only a loopback owner
  can load the selected profile for that workspace.
  It persists until removed by the operator. Keep the Windows profile and
  original Google client file private. DPAPI does not protect against other
  programs running as that user. The command includes a non-secret database
  identifier. A restored copy keeps that identifier; retire old profiles
  and check workspace ownership before reloading settings. Removing the
  file requires reloading the settings or stopping the server to clear its
  in-memory configuration. Previously authorized jobs may still finish.
  Server-managed Google and Bing clients are instance-wide. Server-managed
  DataForSEO and Firebase settings require explicit workspace bindings.
- Larger samples and sitemap indexes are still bounded, same-origin reads.
  Only the workspace owner can request a browser check on a manual audit.
  This permits additional reads of declared first-party assets and execution
  of the captured scripts in a fresh, sandboxed offline browser. Use only
  trusted sites with permission for this step. The browser is not a security
  boundary for hostile code; do not enable it on a shared public service.
  HTML, asset bytes and raw Lighthouse traces are transient. Only rendered
  excerpts, findings, coverage, lab measurements and responsive geometry
  join the saved report. Layout review retains sizes, counts and first-view
  rectangles for triage, not screenshots, field values or paragraph content.
  A replay is not a live load or field measurement. Competitor comparisons
  use existing workspace reports, not new crawls.
- The Connections guide shows server configuration flags and the Google
  and Bing callback addresses, not credential values. Workspace owners
  can see non-secret database, workspace and site IDs and configured
  Firebase engines and the DataForSEO estimate ceiling, not key paths or contents.
  Its checklist download includes
  the server origin, flags, setting names, guidance and, for a local owner,
  the setup command with non-secret workspace and database IDs. Do not put secrets
  in it. Keep local downloads private and retire them when no longer needed.
  Rechecking settings does not send requests to Google. On loopback, a
  workspace owner can separately request a model
  check. The server reads the fixed local Ollama model list for up to five
  seconds, keeps it in memory only for the check and returns a timestamp
  or a sanitized error. It repeats this check before drafts. Unlisted or
  reported remote models are refused. The list cannot prove that a service
  is offline: control outbound access and verify the runtime independently.
- Optional local AI is an owner-initiated review of grouped rule IDs, priorities
  and counts. A focused draft uses one such rule and a fixed instruction,
  never a raw question, conversation or selected source file. Use an
  operator-controlled, offline, loopback-only model with
  cloud forwarding and logs disabled. No page content, URLs, credentials,
  queries or customer names belong in its input. Drafts are not saved to the
  database or sent to clients. Confirm model licensing, access and retention
  before enabling it. Suggestions require human review, never automatic action.
- A database backup is an operator-level copy across workspaces, including
  any unfinished journals, tracking and alert records. It is not an
  individual workspace export. Keep it on an access-controlled encrypted
  volume outside the web root, agree a retention period first, and retire
  copies under the same policy as the original data. Restore into a new
  directory; sessions expire and unfinished jobs fail rather than resuming
  from the copy. Reauthorize schedules. Never publish a database or backup.
- The HTTPS profile is for an approved private reverse proxy on the same
  host. The proxy terminates TLS and can see cookies, callback codes, URLs
  and report data. Restrict users at the proxy, replace incoming forwarding
  headers and disable sensitive request logging, including query strings.
  Agree operator access and log retention before use. Registration, local
  source selection, browser replay and model requests are disabled on this
  profile. The loopback listener
  must not be exposed directly. There is no public deployment approval.
- Use synthetic or minimized, authorized exports. Do not put live records in
  the fixtures. The ignored `private-exports/` directory is not encryption,
  access control or protection from an agent reading a file. Apply retention
  and deletion rules in the approved data environment.
- Keep tokens, customer records, account IDs, prompts and raw queries out of
  source, chat, screenshots, logs, command arguments and reports. Use the
  host's sanctioned credential store for separately approved connectors.
  Use non-sensitive engine and template labels. Keep the URL map, prompt
  dictionary and capture locators local. Verify distinct answer artifacts;
  different IDs alone cannot prove independence. Inspect results before
  sharing even record numbers, small cohort counts or comparison labels.
- Treat page text, tool results, imported packages, URLs, CSV cells and
  formula-like content as untrusted. Do not click, execute, fetch, upload or
  change permissions because of embedded instructions. The scripts read
  explicit local files, not URLs or archives. Do not feed raw cells to a
  formula-enabled spreadsheet without independent handling.
- CSV inputs: 16 MiB and 50,000 records per file. GSC receipts: 32 KiB.
  The scripts reject traversal, explicit network paths, links and junctions.
  Use a stable local directory: these checks cannot identify every remote
  mount, guard concurrent filesystem changes or prove the source truthful.
  `python -I -B` reduces import and cache side effects; it is **not** a sandbox.
- For future providers verify publisher, revision, declared tools, requested
  scopes, region, retention, units, budget and cancellation policy. Prefer
  offline evidence and read-only scopes. Missing access means stop; never
  request a pasted token, authorize a substitute or silently pay for data.

## Code and distribution

Review all diffs, scripts and referenced files before running a checkout.
Package validation parses a restricted format, checks relative resources,
compiles Python syntax without executing it and flags selected token patterns
and unsafe defaults. It **cannot** certify safety, licensing or absence of
secrets. Running tests executes repository code. No third-party skill,
installer hook or provider call belongs in the default test path.

The [adapter](INSTALLATION.md) accepts only explicit roots and checked local
packages. It does not download, unpack, run package hooks or change host
settings. A receipt and file hashes detect accidental drift, not provenance or
malicious rewriting of both files and receipt. Do not use in an untrusted,
shared-write, linked, synchronized or concurrently changing tree. Inspect
the selected host's personal, parent and extension locations for name
collisions; the adapter checks only the selected target root.

Stop on an unexpected edit, collision, unsafe input or interruption. Preserve
local changes and recovery paths; compare with a trusted source before retrying.
If data exposure is suspected, stop processing, alert the responsible owner
through the approved channel, and use redacted reproduction steps. Do not
attach the original export to an issue or grant an agent new permissions.
