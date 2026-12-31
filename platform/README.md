# Sitefold: local website audits

This is a local application for authorized, non-sensitive sites. It is not a
hosted service. Node serves the React build on IPv4 loopback, runs one local
audit queue and stores workspaces in SQLite. This avoids PHP, Docker, Redis
and a database server for local testing. The existing [specialists](../.github/skills)
remain independent, read-only Python commands. No skill installation, Copilot,
cloud subscription or GitHub account is needed.

## Install, start and stop on Windows

Keep this folder in the repository. The commands need Node.js 24.14 or later,
Python 3.11 or later and Google Chrome for replay, PDFs and browser tests. For an
Edge-only machine set `$env:SITEFOLD_BROWSER = 'msedge'` in the same terminal.
The app uses the repository virtual environment when present, otherwise
`python` on Windows. To override, set `SITEFOLD_PYTHON` to the full path
of a trusted Python executable. No Python packages are needed.

From the **repository root**:

```powershell
Set-Location .\platform
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run build
npm.cmd test
npm.cmd run preflight
npm.cmd start
```

On subsequent starts only `npm.cmd start` is needed from this directory.
Rebuild after UI changes. The server serves only the generated `dist\client-v2`
directory and API. Open **http://127.0.0.1:4173** using the exact
host shown, not `localhost`. Stop with **Ctrl+C** in the server terminal.
Set `$env:SITEFOLD_PORT` before startup to change ports. Use one
server per database. Node 24 can print an experimental SQLite warning.
Vite may warn that it drops client-only directives in the icon package;
the entire dashboard is client-rendered. The `.env` file is optional.

For a **separate local preview**, choose an unused port and new directory.
For example, from `platform`:

```powershell
$env:SITEFOLD_PORT = '4176'
$env:SITEFOLD_DATA_DIR = Join-Path $PWD 'var\intelligence'
npm.cmd start
```

Open `http://127.0.0.1:4176`. If already running, open it rather than
starting it twice. Reuse both settings to restart this instance with its
own accounts and reports. Changing just the port does **not** isolate a
database. Use a fresh terminal to return to the defaults.

## Local walkthrough

1. The first view is a computed, synthetic audit of `https://example.test/`.
   The address is reserved inside the app, not sent to a DNS server or Google.
   Expect five URL records, including a redirect to a noindex target. Expand a
   finding to see the evidence, action and retest. Try the priority and category
   filters, **Pages** (CSV), **Indexability**, **Performance**, **Action plan**
   and **Export PDF**. **Compare** also runs the two-page `https://harbor.test/`
   fixture locally. Both examples are cached in memory for this process.
2. **New audit** opens account creation. Use a new local username (not an
   email) and a unique password of at least 12 characters. Use **Use the
   offline example instead**, enable **Run offline Lighthouse and JavaScript**
   and choose **Start audit**. In **Performance**, the example heading changes
   from "Discover a new city" to "Discover a coastal city" and missing image
   alternatives go from 1 to 0. This does not resolve the source finding.
   **Run again** on the same
   site and open **Compare**. It compares observed HTTP changes and issue codes
   on shared, successfully source-checked HTML pages. Missing pages do not
   count as fixes. To try a competitor, run **Use Harbor example** as a
   separate audit, then choose the other report under **Compare**. Use
   **Export comparison PDF** to include it; ordinary exports omit other sites.
3. To try the large crawler locally, choose **New audit > Try Atlas (1,201
   offline URLs) > Start audit**. This selects **Full website**. Pause after
   several records, resume, and open **Pages**. Expect 1,201 unique records:
   the start, 12 regions and 1,188 trails at two hops. Select **2 hops**,
   page through the results or filter for `region-3/trail-12`. Cancelling a
   second run must leave the first report in **Audit history**.
4. For a real project, choose **Websites > New audit**, enter a permitted
   address and confirm authorization. Bare names default to HTTPS. Start
   with **Starting URL only**. Each exact starting address is a project; use
   the final hostname and scheme if a site moves between origins. Archiving
   stops monitoring without deleting reports. Auditing the same URL restores it.
5. For team testing, create a second local account in a private browser window.
   The owner can add its exact username on Studio. Reload the second window
   and use the workspace selector. Viewers read and export reports. Editors
   can also run checks, track fixes, review alerts and import evidence. Owners
   control plans, branding, team access, archiving, schedules, local source
   selection, browser replay, local AI and optional Google requests.

## Choosing and controlling a crawl

In **New audit > Page limit**, choose a budget for the authorized site.
The initial five is a default, not a local plan restriction.

| Local choice | Maximum URL records | Active collection time |
|---|---:|---:|
| Starting URL only | 1 | 15 min |
| Quick | 5 | 15 min |
| Sample | 10, 20 or 50 | 15 min |
| Standard | 100 | 15 min |
| Deep | 1,000 | 120 min |
| Full website | 5,000 | 600 min |

A record may be HTML, a redirect hop, an error, a non-HTML response or a
robots exclusion. Blocked URLs are not requested. Robots, sitemap and
optional asset reads are separate. Full website includes expanded sitemap
discovery. It stops when eligible discoveries run out, the budget is used or
a [collection limit](#what-is-measured) intervenes. At one request per
second, 5,000 actual page reads alone take at least 83 minutes. Confirm the
site can handle the scope first; use a smaller sample when unsure.

- Open the active audit to see discovered, queued, checked, skipped, blocked
  and failed counts. The queue grows as links are found. **Pause audit**
  waits for a checkpoint; pausing is unavailable during finalization.
  **Cancel audit** discards this run's checkpoints, not earlier reports.
  Neither button retracts a request already in progress.
- Only one unfinished run per site is allowed. Owners control scheduled,
  browser and Google jobs; editors can also control ordinary manual runs.
  **Resume audit** needs renewed permission on real sites. It rechecks robots,
  retains any saved sitemap snapshot and completed records and continues the
  same budget. Google measurements are skipped on resume. Offline replay is
  skipped if the start was already saved because raw HTML is not retained.
  Start a fresh authorized run if the site changed or those checks matter.
- After a normal restart, open **Audit history** to resume or cancel paused
  jobs. Interrupted durable work is paused rather than restarted automatically.
  Pending cancellations close as cancelled; legacy work without a journal
  fails. Restoring a backup is [different](#storage-backups-and-recovery).
- Expand coverage on **Overview** or **Pages** for the stopping reason and
  unchecked count. **Pages > Website structure** filters the inventory by
  shortest observed link/redirect path. **No path** does not prove an orphan.
  Search by URL, HTTP status or title. The display pages through 40 records;
  **Download CSV** includes the full recorded inventory, not just this filter.

**Team & plan:** neither local plan limits active websites or monthly audits.
Starter has one seat; Studio has five seats and custom PDF branding. On a
private HTTPS server, Starter allows 3 active sites, 5 URLs per run and 20
runs per UTC month; Studio allows 20 sites, 100 URLs and 200 runs. Accepted
jobs, including failures, cancellations and scheduled runs, count once.
Resuming, rejected submissions and imports are not new runs. No payments.

## Site review

Choose **Site review** from the sidebar, a website card or an audit. Select
an active website, not just a hostname: two starting paths are different
projects. The review reads saved evidence without contacting a website,
Google or a model. Demo mode (`#0/review/1`) uses synthetic reports.

- **Overview** uses the latest available report, flags any newer failed or
  pending run, and compares the preceding available report on shared pages.
  Six disciplines show eligible counts, not a combined score. The four
  specialist cards show the most recently saved report of each kind for this
  project, not necessarily the most recent measurement period. Keep imported
  inventories, Search Console property totals, answer cohorts, field data
  and the current URL sample separate. A public page does not expose backend
  code, logs, database behavior, revenue or conversion rates.
- **Fix queue** orders current actions by severity and affected URLs. Expand
  an action for evidence, proposed owner, effort, confidence, implementation
  guidance, applicable HTML patterns, retest and rollback. A path opens
  **Page tools**. **Download repair brief** exports all current actions as
  plain text, excluding task states, prior-only tasks, imported evidence and
  model drafts. Confirm the stack, intent, change scope and unaffected control
  before adapting any proposal in a separate staging project.
- **Specialists** has four views. **Search & content** takes 1-20 non-sensitive
  topics (one per line, up to 80 characters). All words must appear in one
  title or H1, ignoring case and accents. Only sampled 200 HTML with no
  observed noindex or alternate canonical is considered a candidate. Compare
  another saved host, inspect links and download the editorial plan. Gaps
  and overlaps are hypotheses, not demand or proof of cannibalization.
  Search Console opportunities use matched keys, not all observed traffic:
  in the example, -25 matched clicks differs from -30 overall.
  **UX & marketing** shows landing-page signals and available layout
  measurements. **Performance** separates possible bottlenecks, lab estimates
  and real-user data. **AI visibility** separates source signals from saved
  citations, exclusions and the effects of unequal prompt repetition.
- **Growth lab** supports leads (quotes, bookings or calls), online sales
  and readership on every website. Select the applicable journey. Counts
  of eligible sessions, sessions starting that journey and sessions completing
  it must be nested, deduplicated, non-negative whole numbers for the same
  cohort. For example `100 / 25 / 5` gives **25%** started, **20%** completed
  among starters, **5%** overall. Zero denominator means unknown. The larger
  drop is by count, not by rate or financial value. Confirm event coverage
  before testing a hypothesis. No event collection or experiment is launched.
- **Page tools** shows the sampled incoming and outgoing link map, response
  state and findings for each record. For HTML pages, edit the title and
  description excerpts and optionally supply an approved HTTPS URL, image
  and type for a sharing draft. URLs are not fetched. The preview is an
  illustration, not a prediction of a search listing. The text download
  contains escaped HTML, not a patch. Replace existing tags only after review.
  Counts and drafts are browser-only; save a draft before changing views.
- **Ask Sitefold** answers from the selected audit and saved evidence using
  local rules, not a general-purpose model. Try **What should I fix first?**,
  select a **Follow-up finding**, then **Generate the code for this fix**.
  Where available, code is illustrative. Ask about coverage, traffic, leads,
  changes or a saved competitor. The latest 12 turns stay in this view only.
  **Clear conversation** or leave the view to discard them. A separate
  [local AI draft](#optional-local-ai) is optional.
- **Source review** maps a finding to a file you select and proposes a
  reviewable change where supported. Try the example `/about` title without
  connecting a real project.

### Reviewing source and rolling back

**Try it without a project:** in the demo, choose **Site review > Source
review**. On `/about` enter `About us | Northwind` and choose **Build and
test patch**. Open **Compare all 8 checks**. The missing title goes from
1 to 0, while restricted zoom stays at 1. That means the proposed copy
addresses the title, not the other problems. The saved audit never changes.

1. A signed-in **owner on loopback** selects the audited URL and finding,
   confirms permission and chooses a sanitized **Project folder** or individual
   files. Prefer the project root for correct diff paths; individual files use
   only their basenames. No upload, Git connection, repository write, build
   or script execution occurs. Disconnect or leave the tab to release files.
2. Choose at most 10,000 entries with 1-2,000 supported sources. Use UTF-8
   files up to 512 KiB and simple relative paths up to 240 characters. Omit
   dependencies, generated output, secrets and personal data before selection.
   Root `package.json` and `composer.json` are read for declarations and task
   names. Lockfile names, route suggestions and template line hints are clues,
   not proof of the framework or deployed revision. Choose **Inspect source**
   and verify the actual mapping.
3. **Build and test patch** supports literal HTML with a matching observation:
   missing or repeated titles, missing descriptions, device-width viewport,
   zoom restrictions, document language, image alternatives and dimensions.
   Enter accurate values, checking the image number where applicable. Compare
   before/after and the diff. Sitefold parses both copies locally, checks
   the proposed value and non-metadata element order, and rejects a draft
   if the selected count does not fall or another listed count rises.
   It does not build the project or run page scripts. For dynamic
   templates, ambiguous metadata or large diffs, use the hints and repair
   brief to review the actual route, shared component or CMS field manually.
4. Read the counts before approving. Missing titles, descriptions, document
   language, mobile width and restrictions on zoom each count at most once
   per page. A repeated title counts **other** pages with that title in
   the saved sample, not the whole website. Image counts cover all parsed
   images; changing one can leave
   others to review. The `alt` count is an attribute check, **not** a rerun
   of the accessibility validator. Hidden images can count here but be
   exempt from that rule. Review decorative images, text quality, intrinsic
   sizes and actual behavior separately.
5. Confirm the revision, context and privacy of the diff. Keep **Download
   patch** and **Rollback patch** together. **Download check report** saves
   the counts, source audit timestamp, limits and next test without including
   the URL, filename, proposed text or source. Editing the draft invalidates
   approval and the previous result. From a clean matching staging copy,
   check the forward patch without applying it:

   ```powershell
   git -c core.autocrlf=false apply --check sitefold.patch
   ```

   This setting is per command: automatic Windows line-ending conversion can
   otherwise change unrelated bytes. Only after separate approval, apply the
   reviewed patch with the same command minus `--check`. Run the project's
   own tests and build, inspect the diff and line endings, and check the
   target and an unchanged sibling. Check the reverse patch with
   `git -c core.autocrlf=false apply --check sitefold-rollback.patch` against
   that result. On regression, apply the reviewed reverse patch the same way
   or restore the clean staging copy. Stop if either patch does not match.
   Do not publish from this workflow.

### Tracking and verifying a fix

1. In a saved workspace, an editor or owner chooses **Track fix** on an
   observed rule. This records the original audit as the baseline. Viewers
   can read tasks, not change them. Available stages are **Planned**,
   **In progress**, **Ready for retest** and **Reviewed**. They are team
   decisions, not technical verification. **Stop tracking** removes that
   task, not its source report. Tracking again creates a new baseline.
2. After a separately approved change, choose **Ready for retest** and
   save. Only a later available audit counts; the stage change does not
   request a page. Use **Run again** with permission and equivalent coverage,
   or wait for an already authorized schedule. Busy or out-of-date edits
   are rejected, even if someone stopped tracking and re-created the task.
   Refresh the review before retrying.
3. In **Fix queue > Show tasks > Tracked**, read **seen again**, **not seen**
   and **unverified** for the original affected URLs. A rule can appear
   elsewhere in the new sample. Missing URLs, unavailable checks, unnamed
   reconciliation examples and insufficient destination evidence are not
   credited as repairs. For a link or sitemap conflict to count as **not
   seen**, the new sample needs fresh HTML or a confirmed 404/410 at the
   original destination, not a conditional response, access denial or outage.
   Rechecking a field metric requires the same device and a later,
   non-overlapping CrUX window. A changed signal does not prove
   the intended behavior, search indexing or an improvement in conversions.

**Offline acceptance:** run the five-URL example. Expect four HTML pages,
12 listed findings, two high-priority actions and one page per journey. The first
action traces `/old-map` to `/map` with `noindex`. Track the missing title
on `/about`, then run the same project with **Starting URL only**. The task
must show one unverified URL. Repeat with five URLs: the title issue recurs.
The sample is not changed by editing a draft.

## Monitoring and alerts

Select **Monitoring** and the website. Owners can choose **daily** or
**weekly**, set the local **Schedule limit**, confirm the scope and **Save
schedule**. A manual run does not silently change an active schedule. Full
website includes additional sitemaps; other scheduled runs use one map.
Scheduled checks never request browser replay, AI or Google. Select **off**
and save to stop future checks. The server checks every minute while on and
queues at most one missed interval per site on startup.

- **Alert center** covers active sites in the workspace. It records high
  priority baseline findings, new comparable findings, HTTP changes, new
  robots blocks or noindex, lost coverage, partial reports, failures and
  skipped schedules. Review the scope and dates first: a smaller budget may
  explain a smaller sample. **Mark reviewed** records an acknowledgment by
  an editor or owner, not a fix. Alerts are in-app only.
- **Website trends** shows the last 12, 30 or 90 available reports for one
  exact starting URL, including partial reports. Charts have independent
  scales. Inspect **Report values and dates**, tracked repairs, **Export
  trends CSV** or **Latest report PDF**. Missing, failed and cancelled runs
  are not zeroes. Comparable changes exclude unavailable checks, performance
  and sampled reconciliation groups. Use the fix queue for URL-level retests.

**Upgrade and rollback:** rebuild the client and restart the matching server.
Take a [stopped-server backup](#storage-backups-and-recovery) before updating
an existing workspace, or use a separate port and new private data directory
to test without changing it. If tracking is unavailable, current findings
and repair briefs remain read-only. Startup adds `fixes`, `crawl_jobs`,
`crawl_steps` and `monitor_events` tables if absent. Historical reports are
not rewritten or backfilled with new signals or alerts. Use a new authorized
audit to collect them. To roll back, stop the
new instance and use the previous build with the preserved data directory
or its verified recovery copy. Changes in separate copies are not merged.

## What is measured

- **Source collection:** HTTP(S) GET only, standard ports, public DNS names,
  no credentials, cookies, queries, private addresses or cross-origin
  expansion. Each connection checks resolved addresses before connecting.
  User agent `SitefoldBot/1.0`; the same-origin robots file is checked first.
  A 404/410 robots response permits collection; inaccessible rules stop it.
  Requests after policy discovery are spaced by at least one second, respecting
  crawl delays up to five seconds. The local runner declines larger delays.
  Responses have a 12-second timeout and a 2 MiB size limit. The collector
  stops expansion on HTTP 429 or a server error. Active collection budgets
  are 15, 120 or 600 minutes [depending on scope](#choosing-and-controlling-a-crawl).
  Finalizing a report can take additional time.
- **Inventory:** up to the selected number of URL records, including blocked
  URLs and redirect hops. Follows eligible internal links, same-origin
  redirects and one sitemap by default. **Follow sitemap indexes** (automatic
  in Full website) enables up to six files total, including one level of children,
  deduplicated to 5,000 eligible locations. Same-origin, robots, response
  and delay limits still apply. An unreadable or incomplete map leaves
  unobserved membership unknown. Queries, forms and script-generated links
  are not crawled. Inlinks describe only this sample. Crawler discovery
  never supplies owner intent or Google inspection. Discovery caps: 10,000
  distinct addresses and 200,000 link references. Collection stops at the
  checkpoint where journal entries reach 32 MiB or decoded HTML reaches
  512 MiB. These are per-run thresholds, not database size limits.
- **Source checks:** statuses, redirect/canonical paths, generic robots
  directives, titles, descriptions, heading order, links, images and six
  [html-validate accessibility rules](https://html-validate.org/rules/)
  plus language. This is not a rendered accessibility or conformance review.
  JSON-LD checks cover syntax, context, type, arrays, graphs and selected
  fields on Article, NewsArticle, BlogPosting, Product, Organization,
  LocalBusiness, WebSite and BreadcrumbList. They do not establish rich-result
  eligibility. Compare with [Google's structured data policies](https://developers.google.com/search/docs/appearance/structured-data/sd-policies).
- **Experience and journeys:** the [source inspector](src/page.ts) checks
  device-width declarations, explicit zoom restrictions, images without
  paired positive dimensions, potentially blocking classic head scripts
  and partial Open Graph sets (`title`, `type`, `url`, `image`). These are
  review signals, not measured layout shifts or verified social cards.
  It counts phone and mail links, forms containing email, phone or textarea
  controls without a disabled attribute, Product declarations with and
  without non-empty offer objects, and article markup with eligible onward
  links. Landing checks count paragraph words, English/Romanian action
  signals, generic links, required fields and forms without native submit
  controls. A newsletter can resemble a lead form; markup does not prove that
  a contact, purchase or reading journey works. Missing or script-generated
  content requires separate review. The [collector](src/audit.ts) attributes
  observed 404/410 links to referring records without extra requests. Link
  maps omit unsampled URLs, self-links, nofollow and unsupported links.
- **Performance:** local public request time to headers includes DNS and
  connection setup. It and decoded HTML size are not Core Web Vitals.
  Optional Lighthouse lab scores, LCP, CLS and total blocking time are
  separate from CrUX page-level p75 LCP, INP and CLS. Missing data is not
  zero. The sample has no real-user traffic. Only actual CrUX records can
  establish field measurements here; blocking time is **not** INP. Supported
  Lighthouse savings estimates may overlap. Do not add them or promise gains.
- **JavaScript and Lighthouse:** off by default. On an owner-requested manual
  audit of a trusted site, only an eligible HTML starting page is replayed.
  The collector can request up to ten declared same-origin JS, CSS and raster
  image files, retaining up to 8 MiB of assets. It checks extensions, MIME
  types and robots policy; no query URLs or asset redirects. A fresh sandboxed
  Chrome or Edge runs Lighthouse on the captured document and resources,
  offline with network requests intercepted and a restrictive content policy.
  There are no user cookies, third-party services, live API responses or form
  submissions. Rendered checks reuse the source rules on serialized HTML.
  Omitted assets, blocked requests, script errors, late changes and client-side
  routing can make the snapshot incomplete. Counts of blocked requests cover
  intercepted resources, not every policy refusal. Lab timing is **not**
  live network performance. Do not use this option for untrusted scripts.
- **Layout:** the offline starting-page replay measures 320 x 720, 390 x 844
  and 1280 x 800 CSS pixels. Wireframes show up to 80 first-view rectangles,
  not screenshots. The first 2,500 candidate elements are checked for visible
  controls smaller than 24 CSS pixels in either dimension and paragraphs
  below 14 CSS pixels. Verify overflow, spacing, focus and zoom on real
  devices. These thresholds are for triage, not a WCAG verdict.
- **Action plan:** groups listed findings by rule, ordered by priority then
  affected URL count, with sample evidence, suggested owner, indicative effort,
  action and retest. Reconciliation uses full group counts, not just example
  rows. This is a deterministic plan, not a ranking or traffic forecast.
- **Competitor comparison:** uses an existing report from a different host in
  this workspace, or the second synthetic report in demo mode. Both dates,
  sample sizes and eligible denominators matter. No eligible observations
  means unavailable. Noindex can be deliberate. Lab scores are not compared;
  CrUX requires matching device and field period. This is not permission to
  collect a competitor's website.
- **Reports:** URL findings include evidence, priority, action and verification.
  Overlapping rule findings are not a fabricated SEO score. The Python engine
  supplies up to three example rows per reconciliation group. Indexability
  shows group totals. Client PDFs include an executive summary, remediation
  plan with rollback guidance, site review counts, coverage notes, available
  measurements, optional comparison and a technical appendix. Saved report
  PDFs include up to six available reports ending at the selected audit.
  Totals cover the full sample; the PDF shows up to eight notes, 50 URL
  records in collection order and 50 findings by priority. Use the saved
  report and inventory CSV for details. PDFs use an isolated offline browser
  with JavaScript disabled and exclude AI drafts, search queries and answer logs.

## Connection setup

Open **Connections** in the workspace menu or **Team & plan > Setup guide**.
Choose by goal: **Search Console** for Google clicks, **PageSpeed Insights**
for a simulated phone test, **Chrome UX Report** for real visitor data or
**Local AI drafts** for a second opinion. Expand **Settings and test steps**
for each service. **Download setup checklist** saves the current server
address, exact OAuth redirect URI, available setting names and status,
how to test each service and alternatives that need no connection. It is
not a settings file. Keep it private and never enter secrets in it. On
private HTTPS servers the download omits local AI.

**Recheck settings** refreshes the local session's configuration flags.
It does not read a changed environment file, test
credentials, run a model, contact Google or consume an audit. Configured
means settings were supplied, not that the service works.

Set only the variables you need in the server environment. A private, ignored
`platform\.env` is an alternative for local use, but affects **all** instances
started from this folder. Prefer separate process environments for separate
instances. Never paste values into the dashboard or chat. Stop the intended
server, restart it with the same port and data directory, then recheck.
Remove the corresponding settings and restart to disable a provider.
Only workspace owners can initiate provider requests.

## Optional local AI

The plan and all core workflows work without a model. To add drafts, first
configure an offline Ollama-compatible service on `127.0.0.1:11434` with
an already installed local model that supports structured JSON output.
Disable cloud forwarding and logging; confirm licensing and local access.
Set `SITEFOLD_OLLAMA_MODEL` to its exact local `name[:tag]` and restart.
Sitefold does not install a runtime, pull a model or accept a remote endpoint.

As owner, choose **Connections > Check local model**. This reads the
[Ollama model list](https://docs.ollama.com/api/tags) on loopback, without a
prompt. Only a check time is returned on success, not the model names.
An omitted [tag defaults to `latest`](https://github.com/ollama/ollama/blob/main/docs/api.md#model-names).
Listing is not proof of offline operation, structured output or model quality.

**Compatibility:** the check and each draft now require `GET /api/tags`
before generation. A missing tag, a reported `remote_host` or `remote_model`,
an unreadable list, a response over 32 KiB or a 5-second timeout stops the
request before any findings are sent. A generate-only service is insufficient.
The model list is not cached. API references checked 2026-12-30.

An owner can then choose **Action plan > Draft with local AI** on a saved
report. Only up to eight allowlisted rule IDs, priorities and counts are
sent to the local model, not the URL, HTML, evidence text or account details.
In **Ask Sitefold > Add local AI perspective**, only one such finding is
sent with a fixed explain, implement, verify or prioritize instruction.
Question text and selected project files never go to the model.
One request at a time, 60 seconds, 32 KiB response limit, up to three drafts.
Unexpected rule references or malformed replies are rejected. Review drafts
against the evidence; they are never applied, persisted or put in a PDF.
Unset the model and restart to disable this integration.

## Analyze evidence without Google

The example workspace runs the existing synthetic controls. To attach
reports to a local account, first create the example project above. Choose
the project in the relevant evidence section. Imports accept UTF-8, 4 MiB
per file (12 MiB total JSON request, including escaping), and the original
helper limits. Use the linked files from the repository in the file picker.

| Section | Local inputs and verification |
|---|---|
| Index & migration | [Mapping CSV](../tests/fixtures/index/mapping.csv): 3 matched, 2 mismatched destinations. For your own site, edit the downloaded inventory using an independently approved map. Never derive intended targets from the observed redirects. [Contract](../.github/skills/seo-index-intent/references/inventory.md). |
| Search Console | [Prior](../tests/fixtures/gsc/prior.csv), [current](../tests/fixtures/gsc/current.csv), [receipts](../tests/fixtures/gsc/windows.json), group by country: 100 to 70 clicks. Use final comparable PT periods for a property covering the project. [Contract](../.github/skills/gsc-export-comparison/references/windows.md). |
| AI citations | [Ledger](../tests/fixtures/citations/repeats.csv), optionally compare `ExampleAI:GB:2026-12-01` with `ExampleAI:IE:2026-12-01`: 0 percentage-point matched difference. Or record sanitized answer labels and capture IDs manually. One answer can have multiple sources. No answer generation, scraping, raw prompts, or claim of independent verification. [Contract](../.github/skills/ai-citation-evidence/references/captures.md). |
| Web Vitals | Supply a saved Lighthouse JSON report, PageSpeed Insights JSON response or CrUX `queryRecord` URL response. The measured URL must match the exact starting page; an origin report is not a page observation. The saved result stays separate from past audits. |

## Optional Google connections

No Google access is needed for local testing. Follow the
[connection setup](#connection-setup) for the intended services only.

- **Search Console:** enable the Search Console API and configure a Google
  OAuth web application. Register exactly
  the redirect URI shown in **Connections**. For example, the preview on
  port 4174 uses `http://127.0.0.1:4174/api/google/callback`, not the
  default `http://127.0.0.1:4173/api/google/callback`.
  Set `SITEFOLD_GOOGLE_CLIENT_ID` and `SITEFOLD_GOOGLE_CLIENT_SECRET`.
  As owner, select a non-example project, **Search Console > Google OAuth**,
  and the exact verified URL prefix (including any trailing slash) or
  `sc-domain:` property. **Check property access** authorizes only a
  [property lookup](https://developers.google.com/webmaster-tools/v1/sites/get).
  It checks the site URL and read permission, displays a dated confirmation
  in this session and saves no comparison. This is not continuing access.
  To import data, check **Also compare traffic**, choose an end date at
  least three days ago (PT) and 7 or 28 days, then authorize again. Only
  initiate this if you may share the resulting summary with the team.
  The [web OAuth flow](https://developers.google.com/identity/protocols/oauth2/web-server)
  uses session-bound single-use state (10 minutes), PKCE and
  `webmasters.readonly`. Access to the exact property is checked before
  requesting any traffic. Denial, expiry or invalid data saves no comparison.
  No persistent access or refresh tokens. Two [Search Analytics queries](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)
  use consecutive final web windows, grouping by page, up to 25,000 observed
  rows per window. API omissions and privacy limits still apply.
- **PageSpeed / CrUX:** configure restricted `SITEFOLD_PAGESPEED_API_KEY`
  and/or `SITEFOLD_CRUX_API_KEY` for their respective APIs. Only an owner
  checking the box on an authorized manual audit sends the starting URL
  to the configured services. Google can fetch the public page and resources,
  log requests and consume quota. Only an eligible HTML start page is sent.
  [PageSpeed](https://developers.google.com/speed/docs/insights/v5/get-started)
  supplies mobile lab data; [CrUX](https://developer.chrome.com/docs/crux/api/)
  supplies phone field data if available. [Good p75 thresholds](https://web.dev/articles/vitals):
  LCP at most 2500 ms, INP at most 200 ms, CLS at most 0.1.

Provider references checked 2026-12-30. Live access, provider billing and
production deployment are not part of the local acceptance tests.

## Storage, backups and recovery

Use a trusted, private local machine. Workspaces isolate application access,
not other people with filesystem or administrative access. The ignored
`var` directory (or `SITEFOLD_DATA_DIR`) contains the local SQLite database:
salted password hashes,
hashed session tokens (seven-day lifetime), memberships, URLs, metadata,
summaries, tracked task references and stages, schedules, monitoring events,
review timestamps, usage and unfinished crawl journals. Journals retain
discovered paths, extracted observations and link references, not raw HTML.
They are removed on completion, failure or cancellation. No
at-rest encryption or automatic data retirement. Imports are passed to the
unchanged helpers in temporary files,
removed after processing. Review data and exports before sharing; see the
[privacy boundary](../docs/SECURITY.md).

**Stop the server first** with Ctrl+C. Wait for active crawls to pause,
reports to finish and the database to close before continuing.
The database uses exclusive locking. Snapshots are private operator copies
of **all workspaces**, including password hashes and session records.
Use an access-controlled encrypted location and agree a retention period.
Never share these as client exports. From `platform`, using the same data
directory setting as the stopped server:

```powershell
npm.cmd run backup
# Use the exact file path printed by backup. The recovery directory must not exist.
$copy = Read-Host 'Path of the verified Sitefold backup file'
$recovery = Join-Path $PWD 'var\recovered'
npm.cmd run verify -- "$copy"
if ($LASTEXITCODE -eq 0) { npm.cmd run restore -- "$copy" "$recovery" }
```

The native SQLite backup API writes a new timestamped subdirectory under
the data directory, not a copy of just the running database file. Verification
checks expected tables, SQLite integrity and foreign keys. Only restore a
trusted snapshot. Restore refuses an existing destination and never edits the
source. The recovered database expires sessions, switches off schedules,
marks unfinished jobs failed and removes their checkpoints. This differs
from restarting the original database. **Do not serve the backup directory directly.**
After a successful restore:

```powershell
$env:SITEFOLD_DATA_DIR = $recovery
npm.cmd start
```

Sign in again, verify history and team access, then reauthorize monitoring
only if appropriate. Roll back by stopping, pointing `SITEFOLD_DATA_DIR`
back to the original directory and starting the previous trusted build.
Keep the original directory intact until recovery is accepted. Changes made
in a different copy are not merged. Never run two servers on one database.

## Single-host release

`npm.cmd run deploy:local` runs the build, tests, preflight and server in
sequence, stopping on failure. Run it from `platform` after dependency
installation, with the old server stopped or on a separate port and data
directory. It starts a foreground process, not a Windows service or a
cloud deployment. `GET /api/health` returns `{"status":"ready"}` when
the application can access its database. The build type-checks the project.
Tests use disposable databases, synthetic websites and provider replies.
Preflight checks the dashboard assets, SQLite, the three Python helpers,
real offline browser replay, Lighthouse and PDF generation. It does not
test real websites, live provider grants or model quality.

For a separately approved HTTPS host, follow the
[private deployment plan](PRIVATE_DEPLOYMENT.md). It covers account bootstrap,
proxy configuration, acceptance checks, backups and rollback. Keep the
default loopback application or use the independent offline skills until
those gates are met. No public hosting, billing or live customer use is implied.
