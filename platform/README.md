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
Rebuild after UI changes. The server serves only the generated `dist\client-v7`
directory and API. Open **http://127.0.0.1:4173** using the exact
host shown, not `localhost`. Stop with **Ctrl+C** in the server terminal.
Set `$env:SITEFOLD_PORT` before startup to change ports. Use one
server per database. Node 24 can print an experimental SQLite warning.
Vite may warn that it drops client-only directives in the icon package;
the entire dashboard is client-rendered. The `.env` file is optional.

For a **separate local preview**, choose an unused port and new directory.
For example, from `platform`:

```powershell
$env:SITEFOLD_PORT = '4180'
$env:SITEFOLD_DATA_DIR = Join-Path $PWD 'var\seo'
npm.cmd run preflight
npm.cmd start
```

Open `http://127.0.0.1:4180`. If already running, open it rather than
starting it twice. Reuse both settings to restart this instance with its
own accounts and reports. A new database does not inherit existing accounts,
reports or Windows profiles. Changing just the port does **not** isolate
a database. Use a fresh terminal to return to the defaults.

## Local walkthrough

1. **Create account** or **Sign in**. Use a new local username (not an
   email) and a unique password of at least 12 characters. The workspace
   starts empty. No example audit or Google data is loaded by default.
   **Connection guide** is also available before signing in.
2. In **Connections**, enter an authorized public starting URL, confirm
   permission to save it and choose **Save website**. This stores the project
   without a DNS lookup, crawl, audit charge or Google request. Each exact
   starting address is a project. Bare names default to HTTPS. Prefer the
   final hostname and scheme. Archiving stops monitoring without deleting
   history; saving that address again restores it with monitoring off.
3. Choose **Run audit** and start with **Starting URL only**. Confirm crawl
   permission separately. For more coverage, run a larger authorized sample.
   You can also start directly from **Websites > New audit**. Google is
   optional. [Connect data sources](#connection-setup) for additional
   measurements. [Traffic & conversions](#traffic-and-conversions) and
   [SEO intelligence](#seo-intelligence) work without an audit. Use
   [Index history](#index-history) for Google's
   observed index status and **Site review > Fix queue** for audit findings.
4. To test team access, create a second local account in a private browser
   window. The owner can add its exact username on Studio. Reload the second
   window and use the workspace selector. Viewers read and export reports.
   Editors can also save websites, run checks, track fixes, review alerts and
   import specialist evidence. Only owners can authorize providers, import
   traffic totals or preview a listing. Owners also control plans, branding,
   team access, archiving, schedules, local source selection, replay and local AI.

### Optional offline walkthrough

1. **Explore offline demo** opens a synthetic audit of `https://example.test/`.
   The address is reserved inside the app, not sent to a DNS server or Google.
   Expect five URL records, including a redirect to a noindex target. Expand a
   finding to see the evidence, action and retest. Try the priority and category
   filters, **Pages** (CSV), **Indexability**, **Performance**, **Action plan**
   and **Export PDF**. **Compare** also runs the two-page `https://harbor.test/`
   fixture locally. Both examples are cached in memory for this process.
2. In a signed-in workspace choose **Offline examples > New audit**. The
   sample address is selected. From a real-site audit form you can instead
   expand **Practice with offline examples** and choose **Use the offline
   example instead**. Enable **Run offline Lighthouse and JavaScript**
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
4. Choose **Return to my websites**. Saved examples have their own view of
   cards, reports, alerts, history and comparisons. They cannot use Google or
   be compared with real sites. They share workspace membership and count
   toward usage and any private-server plan limits.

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
runs per UTC month; Studio allows 20 sites, 100 URLs and 200 runs. An
operator who sizes the host for large crawls can set
`SITEFOLD_CRAWL_PROFILE=extended` to apply the local crawl profile there
(no website or monthly quota; Quick, Standard, Deep and Full website). Seats,
roles, closed registration and the HTTPS restrictions still apply. Accepted
jobs, including failures, cancellations and scheduled runs, count once.
Resuming, rejected submissions and imports are not new runs. Sitefold plan
changes do not take payments. Separately authorized provider calls, including
DataForSEO, may cost money.

## Site review

Choose **Site review** from the sidebar, a website card or an audit. Select
an active website, not just a hostname: two starting paths are different
projects. The review reads saved evidence without contacting a website,
Google or a model. Demo mode (`#0/review/1`) uses synthetic reports.

- **Overview** shows the most recently saved evidence of each kind for this
  project, even before the first audit. Check source, dates, reporting scope
  and coverage. **URL Inspection** shows the last single check; open
  **Index history** for all recent selections. A missing report is not a
  zero. Once an audit is available,
  the overview uses the latest report, flags any newer failed or pending run
  and compares shared pages with the preceding report. Six disciplines show
  eligible counts, not a combined score. A public page does not expose
  backend code, logs, database behavior, revenue or conversion rates.
- **Fix queue** orders current actions by severity and affected URLs. Expand
  an action for evidence, proposed owner, effort, confidence, implementation
  guidance, applicable HTML patterns, retest and rollback. A path opens
  **Page tools**. **Download repair brief** exports all current actions as
  plain text, excluding task states, prior-only tasks, imported evidence and
  model drafts. Confirm the stack, intent, change scope and unaffected control
  before adapting any proposal in a separate staging project.
  The latest Google Search Console comparison adds clicks and impressions
  only for identified affected URLs matched exactly in **both** periods and
  linked to this audit ID. Missing rows, unlisted reconciliation records
  and unmatched paths are unknown. Do not add overlapping rule totals or
  infer that a finding caused a traffic change. A later audit needs a new
  comparison. Use **Review source** to [prepare and verify a patch](#reviewing-source-and-rolling-back).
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
  before testing a hypothesis. GA4 users, sessions and key events are
  different units, not nested stages, and never prefill this funnel.
  No event collection or experiment is launched.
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
test patch**. Open **Compare all 9 checks**. The missing title goes from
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
   zoom restrictions, document language, image alternatives, dimensions
   and a narrowly defined accidental `noindex`.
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
   sizes and actual behavior separately. The robots count covers generic HTML
   meta exclusions, not HTTP headers, rendered changes or Google index status.
5. For a robots change, confirm this is a **public, preferred page** and the
   exclusion is accidental. A fresh audit must show an allowed HTTP 200 page,
   a self-canonical and a single simple `robots` meta `noindex` in the head,
   without conflicting declarations. The selected file must match. For
   example `noindex, nofollow` becomes `index, nofollow`. A header block,
   `none`, alternate canonical, ambiguous tags or missing audit provenance
   require manual review. Never remove an intentional restriction.
6. Confirm the route, revision, change and privacy of the **whole file**.
   **Download corrected HTML** saves `sitefold-corrected-<filename>` with
   all original scripts; inspect it as untrusted source, not a safe preview.
   On staging, replace the matching file with this copy **or** apply the
   patch, not both. Keep **Download patch** and **Rollback patch** together
   in private storage. **Download check report** saves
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

- **Alert center** covers active sites in the current view. It records high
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
`crawl_steps`, `monitor_events`, `index_reports` and `index_readings`
tables if absent, plus `windows_setup` for guided local configuration. Historical reports are
not rewritten or backfilled with new signals or alerts. Use a new authorized
audit to collect them. To roll back, stop the
new instance and use the previous build with the preserved data directory
or its verified recovery copy. Older builds cannot read the new Analytics
and Inspection report kinds. Changes in separate copies are not merged.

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

Open **Connections** as the owner of the intended workspace. Select the
exact starting address. **Download setup checklist** includes this server's
callback, setting names, status, setup steps and the Windows command when
available. Keep it private. It is not a credentials file. **Settings found**
does not mean access is verified. **Recheck settings** refreshes flags only;
it does not read changed files, start an audit or contact a provider.
For paid market research only, skip Google and use [DataForSEO setup](#seo-intelligence).

### Choose Google services

- For clicks or index status, confirm your account has access to the correct
  [Search Console property](https://search.google.com/search-console). Enable
  the [Search Console API](https://console.cloud.google.com/apis/library/searchconsole.googleapis.com)
  for both Search Analytics and URL Inspection.
- For aggregate usage, confirm [Google Analytics](https://analytics.google.com/)
  already measures this hostname and you have read access. Enable the
  [Google Analytics Data API](https://console.cloud.google.com/apis/library/analyticsdata.googleapis.com).
  This does not create a property or install a tracking tag.
- In the same Google Cloud project, configure Google Auth Platform, its
  audience and your test user if needed. In **Data Access** add only the
  necessary scopes: `https://www.googleapis.com/auth/webmasters.readonly`
  for Search Console and `https://www.googleapis.com/auth/analytics.readonly`
  for GA4. Create a [Web application OAuth client](https://console.cloud.google.com/auth/clients).
  Register the exact **Authorized redirect URI** from Connections. For the
  separate preview it is `http://127.0.0.1:4180/api/google/callback`; the
  default server uses port 4173. Scheme, hostname, port and path must match.
  Download the Web client JSON **outside this checkout** to a private folder.
- [Business Profile](#google-business-profile) is an independent opt-in.
  It needs project approval and a management-capable scope. Neither is
  necessary for GA4, Search Console or URL Inspection.
- For speed checks only, OAuth is unnecessary. Enable
  [PageSpeed Insights](https://console.cloud.google.com/apis/library/pagespeedonline.googleapis.com)
  and/or [Chrome UX Report](https://console.cloud.google.com/apis/library/chromeuxreport.googleapis.com).
  Create [separate API keys](https://console.cloud.google.com/apis/credentials),
  each restricted to its corresponding API. Check quotas and costs before use.

### Guided Windows setup

1. On local Windows, open **Connections > Private Windows setup** as owner.
   Copy the entire command into a private, interactive Windows terminal in
   `platform`. Do not pipe input or run this in an output-only panel.
   It has this shape; do not type the placeholders:

   ```text
   npm.cmd run connect -- -Port <port> -Workspace <workspace-id> -Instance <database-id>
   ```

2. Enter the full path of the downloaded Web client JSON, then the optional
   restricted speed keys at the masked prompts. Press Enter to omit a service.
   Never send a password, key or client secret in chat, a report or a command
   argument. The helper checks the registered callback without contacting
   Google. Type `SAVE` to replace **all Google** settings for this profile;
   omitted Google services are removed. Cancel before confirmation to keep the old file.
3. Choose **Load Windows settings** in Connections. Repeat after replacing
   the profile or restarting Sitefold. Run the helper and server as the same
   Windows user. Loading settings does not authorize a read. Select a
   [website action](#optional-google-connections) separately.
4. To disconnect, append `-Disconnect` to the same command, type `REMOVE`,
   then choose **Load Windows settings** again. A missing file clears the
   running settings. If loading fails, previous settings remain in memory;
   correct the file or stop the instance. Reloading cancels pending Google
   sign-ins, not an already authorized job. Saved reports are not deleted.

The [helper](scripts/connect.ps1) uses current-user Windows DPAPI. It writes
`%LOCALAPPDATA%\Sitefold\google-<port>-<workspace>-<instance>.dat` outside
the repository. The instance is a non-secret identifier in SQLite. The
protected file is not included in database backups. Other programs running
as this Windows user can still read it. Protect the original JSON separately.

### Manual server alternative

For private HTTPS, non-Windows hosts or instance-wide configuration, use the
server environment: `SITEFOLD_GOOGLE_CLIENT_ID` and `SITEFOLD_GOOGLE_CLIENT_SECRET`
together for OAuth, and/or `SITEFOLD_PAGESPEED_API_KEY` and `SITEFOLD_CRUX_API_KEY`
for speed checks. Any Google environment setting disables guided Google
profiles. These settings apply across workspaces. The Windows helper has
a separate [DataForSEO mode](#seo-intelligence). [Bing](#bing-webmaster-tools) and
[Firebase databases](#firebase-databases) use separate server settings
and can coexist with guided profiles. A private, ignored `platform\.env`
affects **all** instances started from this folder; prefer separate process
environments. To change or remove settings, restart only the intended
instance with the same port and data directory. Local AI is [separate](#optional-local-ai).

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

Select the saved project in the relevant evidence section. Use only its
own authorized data. For the synthetic files below, use the separate
**Offline examples** project, not a real website. Imports accept UTF-8, 4 MiB
per file (12 MiB total JSON request, including escaping), and the original
helper limits. Use the linked files from the repository in the file picker.

| Section | Local inputs and verification |
|---|---|
| Index & migration | [Mapping CSV](../tests/fixtures/index/mapping.csv): 3 matched, 2 mismatched destinations. For your own site, edit the downloaded inventory using an independently approved map. Never derive intended targets from the observed redirects. [Contract](../.github/skills/seo-index-intent/references/inventory.md). |
| Search Console | [Prior](../tests/fixtures/gsc/prior.csv), [current](../tests/fixtures/gsc/current.csv), [receipts](../tests/fixtures/gsc/windows.json), group by country: 100 to 70 clicks. Use final comparable PT periods for a property covering the project. [Contract](../.github/skills/gsc-export-comparison/references/windows.md). |
| AI citations | [Ledger](../tests/fixtures/citations/repeats.csv), optionally compare `ExampleAI:GB:2026-12-01` with `ExampleAI:IE:2026-12-01`: 0 percentage-point matched difference. Or record sanitized answer labels and capture IDs manually. One answer can have multiple sources. No answer generation, scraping, raw prompts, or claim of independent verification. [Contract](../.github/skills/ai-citation-evidence/references/captures.md). |
| Web Vitals | Supply a saved Lighthouse JSON report, PageSpeed Insights JSON response or CrUX `queryRecord` URL response. The measured URL must match the exact starting page; an origin report is not a page observation. The saved result stays separate from past audits. |

## Optional Google connections

After [setup](#connection-setup), an owner can request a read for a real
website in **Connections**. Confirm you may share saved results with
workspace members. Business Profile is a private preview only. Reports
are dated snapshots, never an automatic Google refresh.
Each Google [OAuth action](https://developers.google.com/identity/protocols/oauth2/web-server)
uses PKCE and single-use session-bound state valid for ten minutes.
Search Console and GA4 use separate read-only scopes; [Business Profile](#google-business-profile)
is the exception. Finish one Google authorization before starting
another. No access or refresh tokens are persisted. A failed authorization
or property check saves no report. A batch already started can leave
partial results; a failed read is never treated as a measurement.

- **Connect Search Console:** enter the exact URL prefix with trailing slash
  or the verified `sc-domain:` property. **Check property access** performs
  only a [property lookup](https://developers.google.com/webmaster-tools/v1/sites/get)
  and shows a dated receipt. For actual counts, select **Also compare traffic**
  and **Continue to Google**. Two [Search Analytics queries](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)
  compare consecutive final 7- or 28-day web periods in Pacific time. The
  end must be at least three Pacific calendar days ago. Each request covers
  the selected origin within the property, not just the starting path. It
  returns up to 25,000 by-page rows. Compare clicks, impressions, weighted
  CTR and matched versus unmatched movements. Coverage can change.
  The [fix queue](#site-review) uses exact two-period matches against the
  latest available audit. If none was available, audit first and compare
  again. No Google page keys or queries are retained as part of the import.
- **Inspect a URL:** select the starting URL or a record from the latest
  audit. After the property check, [URL Inspection](https://developers.google.com/webmaster-tools/v1/urlInspection.index/inspect)
  reads Google's **stored** status, not a live test or indexing request.
  Compare the last Google crawl, fetch and indexing states and canonical
  choices with the source audit in **Site review**. Addresses outside the
  saved sample are withheld. Check intent before changing an exclusion.
- **[Index history](#index-history):** authorize one selection of public
  URLs, compare saved reports and open any path for its timeline and
  possible remedies. A technical crawl alone never contacts URL Inspection.
- **Connect GA4:** enter the numeric property ID from **Admin > Property
  details**, not a `G-` measurement ID. Choose a 7- or 28-day period with
  the same conservative end-date cutoff. The [Data API report](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport)
  uses the property's time zone and the exact hostname across paths and
  protocols. It requests aggregate active users, sessions and key events,
  not individual users or event details. Review thresholding, sampling and
  truncation warnings. Key events need not represent leads or sales.
  For source, event and device comparisons use [GA4 acquisition](#ga4-acquisition).
- **Choose speed checks:** opt into PageSpeed, CrUX or both on a new,
  authorized manual audit. Only selected services receive the eligible HTML
  starting URL. Google can fetch resources, log requests and consume quota.
  **Performance** separates the [PageSpeed](https://developers.google.com/speed/docs/insights/v5/reference/pagespeedapi/runpagespeed)
  mobile lab test from [CrUX](https://developer.chrome.com/docs/crux/api/)
  phone visitor data for that exact page and collection period. Missing
  CrUX coverage is not a failing score. [Good p75 thresholds](https://web.dev/articles/vitals):
  LCP at most 2500 ms, INP at most 200 ms, CLS at most 0.1.

Provider references checked 2026-12-31. Live access, provider billing and
production deployment are not part of the local acceptance tests.

## Traffic and conversions

In **Connections**, save the exact public starting address without crawling.
Choose **Open traffic dashboard > New traffic report** as the workspace
owner. No demo reports, background refresh or trackers are added. Each read
needs authorization for the selected website, disclosure to the provider,
quota or charges and, except for Business Profile, sharing with the team.
**Settings found** means configuration exists, not that access works.

| Goal | Data source | What it measures |
|---|---|---|
| Google search clicks or indexing | [Search Console](#optional-google-connections) / [Index history](#index-history) | By-page search traffic or stored Google status; neither is a session count |
| Website acquisition, actions, Yahoo and AI referrals | [GA4 acquisition](#ga4-acquisition) | GA4 attribution and events on one hostname, including linked Firebase web analytics |
| Listing engagement | [Google Business Profile](#google-business-profile) | Daily measurements for one verified location, temporary owner preview only |
| Bing clicks and impressions | [Bing Webmaster Tools](#bing-webmaster-tools) | Daily results across Bing surfaces for the root site |
| Confirmed business outcomes | [Firebase databases](#firebase-databases) | Existing aggregate documents or nodes from a dedicated reporting project |
| Ad, email, CRM and other totals | [Aggregate CSV](#aggregate-csv) | Counts supplied by the owner, not direct advertising or CRM API access |

Choose **7 or 28 inclusive days**, ending no earlier than 2000-01-01 and at
least three Pacific calendar days ago. This cutoff is a precaution, not
proof of completeness. Use the source's reporting calendar. **Compare**
adds the immediately preceding equal period to the same request, except
for Business Profile API previews. Verify matching definitions, time zones,
consent and coverage. For example, seven days ending 2024-03-03 compares
Feb 26-Mar 3 with Feb 19-25, not two arbitrary saved snapshots.

**Saved reports** shows history for this project. **Site review** shows
the latest traffic report, not a sum across sources. **Traffic CSV** and
**Report JSON** export a whole saved report, not the filtered table.
CSV rates are fractions; the dashboard displays percentages. A measurement
of zero is distinct from **Unknown** (absent or undefined). Daily charts
show a tick for zero and a gap for an unreported value; expand **Daily
values** for exact figures. Count changes are signed differences, rate
changes are percentage points. Missing days or GA4 truncation suppress
changes. Inspect sampling, aggregation and privacy warnings separately.

**Never add different providers' totals.** A search click, an attributed
session, a form event and a CRM lead may describe one journey. Follow
**What to check next** as a hypothesis. Test one action on staging, compare
against the source, then use [Site review](#site-review) for an authorized
audit and a reversible fix. A site-level rate cannot identify a broken page.

### GA4 acquisition

Use the [Google web client](#connection-setup), the numeric GA4 property ID
and **Continue to Google**. The Analytics read grant covers one
[batch of five reports](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/batchRunReports)
per period: totals, session source/default channel, selected events, dates
and device categories. Every request filters the exact hostname across all
paths and protocols. The property's time zone applies. A mismatched host,
restricted metric, absent totals or oversized result (including over 2,500
raw source/channel rows) stops the import. Try a shorter period for size.

- **Session sources** groups recognized aliases, not arbitrary referrers.
  **Known AI sources only** selects ChatGPT, Perplexity, Gemini, Copilot,
  Claude, Grok and DeepSeek labels. As with Yahoo, an attributed session
  can reflect tagging, and referrers can be lost. There is no direct login
  to those services. Use **AI citations** for separate answer-level evidence.
- **Events** shows [selected names](src/googleReports.ts) only. GA4's
  [enhanced measurement](https://support.google.com/analytics/answer/9216061?hl=en)
  `click` normally counts outbound links. Configure consented events such
  as `phone_click`, `whatsapp_click`, `request_quote`, `generate_lead` and
  `purchase` in your measurement system, not in Sitefold. Verify successes
  fire once and failures do not. Mark only suitable outcomes as
  [key events](https://support.google.com/analytics/answer/13128484?hl=en).
- The [session key event rate](https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema)
  comes from GA4, not key events divided by sessions. Event credits may be
  fractional. The totals include events outside the selected names. Check
  [report metadata](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/ResponseMetaData)
  before interpreting shifts. For [Firebase Analytics](https://firebase.google.com/docs/analytics)
  use the linked GA4 web property. App-only activity without a matching
  hostname is outside this report.

### Google Business Profile

Only for a location you are authorized to manage. Check
[eligibility and API approval](https://developers.google.com/my-business/content/prereqs)
and [usage and storage rules](https://developers.google.com/my-business/content/policies)
first. Google currently requires applicants to manage a verified, active
profile for 60+ days with a website listed. After approval enable the
My Business Business Information and Business Profile Performance APIs.
Use the same Google callback and add `https://www.googleapis.com/auth/business.manage`
only if approved. **This scope can edit listings**, even though Sitefold
only reads the listing. Skip it to keep all Google grants read-only.

Choose **Preview a location**, enter the numeric part of the
[location name](https://developers.google.com/my-business/reference/businessinformation/rest/v1/locations)
`locations/ID` (not the Maps Place ID), review both confirmations and
authorize each time. Sitefold GETs the name and website URI, checks the
exact hostname, then GETs [daily performance](https://developers.google.com/my-business/reference/performance/rest/v1/locations/fetchMultiDailyMetricsTimeSeries).
Website, message and call clicks, direction requests, bookings, Search
and Maps impressions have different meanings. A call click is not a
connected call. A [reported date with omitted value](https://developers.google.com/my-business/reference/performance/rest/v1/TimeSeries)
means zero; a missing date or metric is unknown.

The initiating session can open the result once within 60 seconds.
The view expires after five minutes or on leaving. Use **Discard preview**
to close early. No saved evidence, export, AI sharing or team history.
For independent totals use the browser-only Business Profile CSV option.
Never put Business Profile API content in a file import.

### Bing Webmaster Tools

Verify the **root site** in [Webmaster Tools](https://www.bing.com/webmasters/).
Under **Settings > API Access > OAuth Client** register the exact callback
in Connections, e.g. `http://127.0.0.1:4180/api/bing/callback` for the
separate preview. Set both `SITEFOLD_BING_CLIENT_ID` and
`SITEFOLD_BING_CLIENT_SECRET` privately for the server process and restart
that instance. Do not use an account-wide API key.

Choose **Bing Webmaster Tools > Continue to Bing** for a single
[`webmaster.read` authorization](https://learn.microsoft.com/en-us/bingwebmaster/oauth2).
The callback must return the matching state to the same session within
ten minutes. No refresh token is kept. If registration or state return
fails, use an authorized aggregate CSV; do not relax the callback check.
The [traffic endpoint](https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi.getrankandtrafficstats?view=bing-webmaster-dotnet)
can return extra dates and include Web, Chat, News, Images, Videos and
Knowledge Panel. Only selected days are kept. Totals cover observed days
only, not necessarily every day. This is not Yahoo-only or AI-only traffic.

### Firebase databases

Use GA4 for web analytics. For backend counts, the administrator prepares
a **separate aggregate-only reporting project** and a dedicated reader.
Sitefold does not generate reports, enumerate collections, read individual
orders or write to Firebase. Never supply production admin credentials.
Check effective IAM, inherited permissions, reporting isolation and charges
before binding. Service accounts can bypass end-user Security Rules; the
OAuth scopes alone do **not** enforce read-only access.

1. Limit [Firestore IAM](https://firebase.google.com/docs/firestore/security/iam)
   to document reads (`datastore.entities.get`) or independently verify
   [Realtime Database read access](https://firebase.google.com/docs/database/rest/auth)
   and [IAM roles](https://docs.cloud.google.com/iam/docs/roles-permissions/firebasedatabase).
   If you cannot establish read-only access, use an aggregate CSV instead.
2. As owner, open **Connections > Binding details for the operator**.
   Copy the database instance, workspace and site IDs and exact saved URL
   into a private binding file. Set `SITEFOLD_FIREBASE_CONFIG` to its
   absolute path on the server. Example shape only, with synthetic IDs:

   ```json
   [
     {
       "instance": "abababababababababababab",
       "workspace": 1,
       "site": 1,
       "url": "https://site.example.org/shop/",
       "engine": "firestore",
       "project": "demo-reports",
       "series": "main",
       "keyFile": "C:\\Private\\report-reader.json"
     }
   ]
   ```

   Use one entry per instance/workspace/site/engine. For `realtime` add
   `databaseHost`, e.g. `demo-reports-default-rtdb.europe-west1.firebasedatabase.app`,
   without scheme or path. Only [Firebase database hosts](https://firebase.google.com/docs/database/locations)
   are accepted. `keyFile` is the absolute path to the dedicated service
   account JSON in the bound project, not a web client or default Admin
   SDK key. Keep both files outside the checkout and web root, unlinked,
   local, owner-only and at most 64 KiB each. Restart the same instance.
3. A trusted producer must already have written one aggregate per period
   at `sitefoldReports/<series>/windows/<end>-<days>`, for example
   `sitefoldReports/main/windows/2024-03-03-7`. The
   [Firestore document](https://firebase.google.com/docs/firestore/reference/rest/v1/projects.databases.documents/get)
   in `(default)` uses strings and an integer map; the Realtime Database
   node uses the equivalent JSON. Example logical record:

   ```json
   {
     "site": "https://site.example.org/shop/",
     "start": "2024-02-26",
     "end": "2024-03-03",
     "timeZone": "Europe/Bucharest",
     "metrics": { "sessions": 20, "convertedSessions": 3, "leads": 4 }
   }
   ```

4. Choose **Cloud Firestore** or **Realtime Database**, check the dates
   and authorize **Read Firebase report**. The browser cannot choose a
   different endpoint, path or identity. Comparison needs another record
   (here `2024-02-25-7`) in the same time zone. A missing record, wrong
   site, invalid counts or mismatched dates stops the import. Preflight
   checks binding configuration, not key validity or live permissions.

### Aggregate CSV

Use **Aggregate CSV > File source > Blank CSV template** for Bing, Yahoo,
Google Ads, Microsoft Ads, Meta Ads, TikTok Ads, LinkedIn Ads, YouTube,
email, CRM, a Firebase export or another authorized source. Use the
source's time zone, e.g. `Europe/Bucharest`. No raw exports, user records,
formulas, extra columns or campaign text. The count keys below also apply
to Firebase reports: `impressions`, `clicks`, `views`, `sessions`,
`convertedSessions`, `conversions`, `leads`, `signUps`, `bookings`,
`purchases`, `calls`. Business Profile uses a different, preview-only template.

Synthetic example with comparison enabled:

```csv
metric,current,previous
impressions,1000,900
clicks,40,36
sessions,30,25
convertedSessions,4,3
leads,6,4
calls,0,
```

Use UTF-8 up to 8 KiB, one row per metric, non-negative safe whole counts.
Supply at least one count per selected period. Keep the previous column
empty when not comparing. **Check counts locally** should show 4% CTR
(`clicks / impressions`) in both periods and 13.333% vs 12% converted
sessions (`convertedSessions / sessions`). Converted sessions must be a
subset of sessions. A zero denominator is unknown. Current calls are zero;
previous calls are unknown. Do not save synthetic data to a real project.

Recheck the site, dates, time zone and definitions before **Save aggregate
report**. Changing settings invalidates the preview. The server revalidates
the file; the saved report is labelled **Owner CSV**, not provider-verified.
Independent Business Profile counts never leave the browser.

### Disconnecting providers

Revoke OAuth access at the provider. Remove the relevant Windows profile or unset
the server credentials. Remove Firebase bindings, retire the dedicated key
and revoke permissions separately. For [DataForSEO](#seo-intelligence),
remove its separate binding and rotate the API password at the provider
if needed. Reload the selected Windows profile or restart
the intended server after changing settings. Disconnecting does not erase
saved reports, backups or downloads. See [storage](#storage-backups-and-recovery)
and [sharing boundaries](../docs/SECURITY.md). Provider documentation
checked 2026-12-31; live grants, IAM, quotas and costs require separate
verification.

## SEO intelligence

Use **Connections > Save website > Open SEO intelligence** for a real
project. Select **New SEO report**, the report and market, then **Preview
cost**. This works without DataForSEO credentials. It calculates a local
estimate only: no balance lookup, website fetch, sandbox data or paid call.
Only an owner can set up and run reports. Members can read saved summaries.

### Connect DataForSEO privately

1. Confirm permission to send the public target or topic to DataForSEO
   and keep the summary for this workspace. Check the [terms](https://dataforseo.com/terms-of-service)
   and set a **daily expenses limit** in [API Settings](https://app.dataforseo.com/api-settings)
   before use. Limits can cover the account, API or endpoint and reset at
   midnight UTC ([provider instructions](https://dataforseo.com/help-center/limit-my-payments)).
   Sitefold cannot check that limit or the remaining balance.
2. In [API Access](https://app.dataforseo.com/api-access), find your API
   login and **generated API password**, not the account password.
   [These credentials can spend your balance](https://dataforseo.com/help-center/account-and-api-key-security).
   Never paste them into chat, source, browser forms or command arguments.
3. On local Windows, copy the complete command from **Connections >
   DataForSEO setup** to a private interactive terminal in `platform`.
   It has this shape (do not type the placeholders):

   ```text
   npm.cmd run connect -- -DataForSEO -Port <port> -Workspace <workspace-id> -Instance <database-id>
   ```

   Enter both masked values and your maximum **estimated USD per report**,
   greater than zero and at most `1`, with a decimal point and up to six
   decimal places. For example, `0.03` currently permits the non-AI reports
   below but blocks AI. This is not a daily limit or a guarantee of cost.
   Type `SAVE` to replace only the DataForSEO profile. The helper encrypts
   `%LOCALAPPDATA%\Sitefold\dataforseo-<port>-<workspace>-<instance>.dat`
   for the current Windows user, independently of Google.
4. Choose **Load DataForSEO settings** under the same Windows user after
   saving or restarting. This checks configuration, **not** API access.
   To disconnect, append `-Disconnect` to that command, type `REMOVE`,
   then load again. A missing file clears that binding; a load error leaves
   existing settings unchanged. Reloading invalidates outstanding previews,
   not tasks already sent. Removing settings does not revoke API access at
   the provider or delete saved reports.

**Operator alternative:** for a private server set `SITEFOLD_DATAFORSEO_CONFIG`
to an absolute private JSON file outside the repository, web roots and
backups. Use an unlinked local file (64 KiB maximum), readable only by the
service identity. Use a JSON array of 1-100 objects, one per database and
workspace pair, with these exact fields:

| Field | Value |
|---|---|
| `instance`, `workspace` | Database ID (24 lowercase hex characters) and positive numeric workspace ID from Connections |
| `login`, `password` | API credentials, non-space printable ASCII, up to 512 characters each; no colon in login |
| `maxCostUsd` | Positive number up to 1, not a string |

This setting disables guided DataForSEO loading. Restart to change or
remove it; other database or workspace IDs do not match. The binding covers
all active real projects in that workspace. Use an approved account and
check who may spend from it, including after restoring a backup.

### What one request buys

Estimates in USD for the fixed Live requests, checked **2026-12-31**.
Prices may change. The [provider's minimum top-up](https://dataforseo.com/pricing)
is separate from the price per request. Sitefold never adds funds.
DataForSEO Labs is a database snapshot, not a fresh
search. The [Labs rate](https://dataforseo.com/pricing/dataforseo-labs/dataforseo-google-api)
is `0.012` per task plus `0.00012` per returned item; Sitefold estimates at the full
row limit and does not request paid clickstream data.

| Report | Scope and interpretation | Estimate |
|---|---|---:|
| [Google visibility](https://docs.dataforseo.com/v3/dataforseo_labs/google/domain_rank_overview/live/) | One domain summary. Organic top 3, 10 and 100 are cumulative; do not add them. Estimated monthly traffic is not GA4 sessions. | 0.012120 |
| [Ranked keywords & pages](https://docs.dataforseo.com/v3/dataforseo_labs/google/ranked_keywords/live/) | Up to 50 current organic rankings ordered by estimated search volume, with page matches, difficulty and update time when available. | 0.018000 |
| [Organic competitors](https://docs.dataforseo.com/v3/dataforseo_labs/google/competitors_domain/live/) | Up to 20 domains by keyword overlap. Average position uses shared keywords only; traffic estimates cover the competitor domain. Not market share. | 0.014400 |
| [Backlinks & referring domains](https://dataforseo.com/pricing/backlinks/backlinks) | One global live-link summary including subdomains and indirect links, excluding internal links. Referring domains may include several subdomains of one main domain. | 0.024036 |
| Live search position | One public topic, desktop or mobile. First page: [Google](https://dataforseo.com/pricing/google-serp/google-organic-serp-api) or [Bing](https://dataforseo.com/pricing/serp/bing-organic-serp-api) depth 10, [Yahoo](https://dataforseo.com/pricing/serp/yahoo-serp-api) depth 6. Google includes default poisoned-result resolution. | Google 0.004000; Bing or Yahoo 0.002000 |
| [AI mentions](https://dataforseo.com/pricing/ai-optimization/llm-mentions) | One [Target Metrics](https://docs.dataforseo.com/v3/ai_optimization/llm_mentions/target_metrics/live/) source aggregate including subdomains. Google AI Overviews or ChatGPT mentions and estimated volume, not a fresh prompt, verified citation or visit. | 0.101000 |

Choose a [country/language pair](https://docs.dataforseo.com/v3/dataforseo_labs/locations_and_languages/)
for all except Backlinks: Romania or Moldova (Romanian); Ireland, UK or
Australia (English); US (English or Spanish); Canada (English or French);
France (French), Germany (German), Italy (Italian), Netherlands (Dutch),
Poland (Polish) or Spain (Spanish). This is a reviewed list, not a live
coverage guarantee. [Yahoo](https://docs.dataforseo.com/v3/serp/yahoo/locations/)
is offered only for US, Australia, Canada, France, Germany, Netherlands
and Poland. [ChatGPT](https://docs.dataforseo.com/v3/ai_optimization/llm_mentions/locations_and_languages/)
is not offered for Romania, Ireland or Moldova. In Romania use Google or
Bing for search position and Google AI Overviews for AI mentions.

### Approve, verify and act

- Review what leaves the server. Domain reports send the hostname without
  a leading `www.`, not the starting path. A live search sends the topic,
  market, engine and device, **not** the project URL. Use plain public
  words (up to 80 characters); no search logs, private names, URLs or
  search operators. DataForSEO [retains Live SERP JSON for 30 days](https://docs.dataforseo.com/v3/).
- Check the estimate and daily limit. Only if ready, check the confirmation
  and choose **Run one paid report**. Each preview is session- and
  project-specific, expires after ten minutes and is consumed before
  sending. A new preview replaces the previous one in the session.
  One request at a time per workspace. No schedules or automatic retries.
  Leaving the screen cannot undo a charge. On errors, timeouts or an
  interrupted save, check history and the provider's billing before
  considering another request. `40203` means the provider limit was reached.
- **Saved SEO reports** and **Summary JSON** show the estimate and the
  cost reported by the API, not a billing guarantee. Reopening a report
  is free. Missing coverage is **Unknown**, not zero. Keyword labels and
  eligible unmatched paths are visible only to the requesting owner for
  five minutes or until leaving. History keeps row numbers, not search
  terms. Page matches require the exact starting URL or a URL in the
  latest available audit. Audit first for more matches.
- Filter **Show only positions 4 to 20**. Check the matched page's actual
  impressions and clicks in [Search Console](#optional-google-connections),
  then review its title, content and internal links in [Site review](#site-review).
  Treat changes as hypotheses; test an approved copy and retain rollback.
  Confirm broken backlink destinations before considering redirects.
- A live position is the first organic group rank for the **exact** hostname
  (including `www.`) in the returned sample. Ads do not count. A spelling
  correction withholds the position. Keep the report number with the public
  topic in private notes. Absence is not deindexing: check [Index history](#index-history).
  For AI, check saved answer evidence and [GA4 referrals](#ga4-acquisition)
  separately. No DataForSEO report changes the website or requests indexing.

## Index history

This uses [URL Inspection](https://developers.google.com/webmaster-tools/v1/urlInspection.index/inspect),
not Search Analytics. Google returns its stored status for an exact URL,
not a live test or a requested historical date. The first confirmed result
is the baseline. The [Page indexing report](https://support.google.com/webmasters/answer/7440203?hl=en)
has aggregate history, but example lists can be incomplete and are limited
to 1,000 URLs. Disappearing examples, clicks or impressions do not establish
deindexing. Sitefold does not reconstruct earlier URL states from them.

1. As workspace owner, [connect Google](#connection-setup), save the site
   and open **Connections > Index history**. Without an audit, only the
   starting URL is available. For a larger inventory, run an authorized
   audit first. Select only public addresses you may send to Google and
   share with the workspace. The property must cover the starting URL and
   all selected pages. Recheck the selection if the latest audit changes.
2. Review **Show all selected URLs** and the request count before choosing
   **Continue to Google**. Each grant covers one property lookup and up to
   2,000 selected URLs, one request per distinct URL. Group buttons replace
   the selection; filtering alone does not. [Google's per-site limits](https://developers.google.com/webmaster-tools/limits)
   are 2,000 inspections per day and 600 per minute. Other tools, single
   checks and earlier batches share the quota. Sitefold cannot see the
   remaining balance. Split larger inventories across days and repeat each
   group separately. A 5,000-record crawl is not a 5,000-inspection grant.
3. One inspection job runs at a time on the instance. Requests are sequential
   with a pause between them and a 45-minute collection limit. Leaving the
   screen does not stop collection. **Stop after current URL**, a provider
   failure, loss of authorization or shutdown ends the batch. Saved readings
   remain. An interrupted attempt may consume quota; unattempted URLs are
   skipped. Review the remaining selection and authorize a new report.
   There is no scheduled Google read or automatic retry.
4. After another update, use **Repeat selection** with the same property.
   Pages absent from the latest audit are identified and left out. Use
   **Index report** and **Earlier report** to change the pair. The default
   earlier report shares the most selected URLs, breaking ties by recency.
   Only the same project, property and exact URL match; `/page` and `/page/`
   are distinct. New single inspections also enter history. Older standalone
   checks without a saved property remain separate.
5. Read the number of confirmed pairs before comparing totals. Charts cover
   up to 12 samples, not the whole property. Filter by change, later status,
   path, coverage or review step. **Export filtered CSV** includes all
   matching rows with exact URLs and both observations. Keep it private.

| Observations for one exact URL | Interpretation |
|---|---|
| First confirmed status | Baseline, not a new entry |
| Indexed, then excluded or in indexing error | **Deindexed** |
| Excluded or in error, then indexed | **Entered index**; **Reindexed** if an earlier indexed state was recorded before that exclusion |
| Both endpoints indexed or both not indexed | Same index status at those endpoints only |
| Missing, skipped, failed or unclear endpoint | No confirmed change |

The [index verdict](https://developers.google.com/webmaster-tools/v1/urlInspection.index/UrlInspectionResult)
is separate from fetch success. `PASS` indicates indexed, `NEUTRAL` excluded
and `FAIL` an indexing error. Reserved, unspecified or conflicting readings
stay unclear. Open a path to see the timeline, including gaps. It compares
each confirmed observation to the previous confirmed one, which can differ
from the chosen pair. The status changed **between observations**; neither
the observation time nor Google's last crawl gives the exact change time.

**Decide before acting.** Review losses first, then blockers. Compare the
Google crawl date to the release and latest audit; read the HTTP response,
robots, canonical, sitemap and sampled links. An older Google crawl may
predate a fix. Confirm **Intended state**. Preserve deliberate exclusions,
removals and alternates. A content or discovery suggestion is a hypothesis,
not a proven cause. Header, access, routing and CMS changes need their
respective owners, not a generic HTML rewrite.

For a public preferred page, **Review HTML fix** opens the exact audit,
page and supported finding when the latest selection and source still
match. A `noindex` shortcut requires both Google's meta-block signal and
an eligible source finding. [Review and test the copy](#reviewing-source-and-rolling-back)
on staging, including a control page. After separately approved publication,
repeat the technical audit and check the live URL in Search Console. An
owner or full user can [request a recrawl](https://developers.google.com/search/docs/crawling-indexing/ask-google-to-recrawl)
there for individual URLs; use a sitemap for many intended canonicals.
Repeat the inspection after Google crawls again. It can take days or weeks.
Sitefold never submits a page, deploys changes or guarantees inclusion.
Google references checked 2026-12-31.

## Storage, backups and recovery

Use a trusted, private local machine. Workspaces isolate application access,
not other people with filesystem or administrative access. The ignored
`var` directory (or `SITEFOLD_DATA_DIR`) contains the local SQLite database:
salted password hashes,
hashed session tokens (seven-day lifetime), memberships, URLs, metadata,
summaries, tracked task references and stages, schedules, monitoring events,
review timestamps, usage and unfinished crawl journals. Index history stores
the exact verified property, selected URLs (including skipped ones), audit
reference, dates, failures and minimized inspection results. Members can
read this history; disconnecting Google or archiving a project does not
delete it. Traffic evidence retains source, time zone or reporting calendar,
periods, normalized counts, available breakdowns, rates and warnings, not
OAuth tokens, raw CSV files, unknown referrer names or Business Profile
previews. SEO evidence retains the dated scope, estimates, reported cost,
summary metrics, public competitor domains and approved page matches, not
API credentials, search topics or temporary hints. Members can read and
export saved reports. Journals retain
discovered paths, extracted observations and link references, not raw HTML.
They are removed on completion, failure or cancellation. SQLite has no
at-rest encryption or automatic data retirement. Specialist inputs are
passed to the unchanged helpers in temporary files, removed after
processing. Review data and exports before sharing; see the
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
marks unfinished crawls failed and removes their checkpoints. This differs
from restarting the original database. On either startup, unfinished
inspection reports are closed with attempted but unsaved checks marked
failed and remaining URLs skipped. No Google access resumes.
**Do not serve the backup directory directly.**
After a successful restore:

```powershell
$env:SITEFOLD_DATA_DIR = $recovery
npm.cmd start
```

Sign in again and verify history and team access. A restored database keeps
its instance ID. Start with provider settings off. Retire old profiles
and recheck ownership, Firebase and paid DataForSEO bindings before enabling credentials.
Reauthorize monitoring only if appropriate. Roll back by stopping, pointing
`SITEFOLD_DATA_DIR` back to the original compatible directory and starting
the previous trusted build. Older builds may not recognize traffic or SEO evidence;
never test a downgrade on the only copy of a database.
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
Preflight checks the dashboard assets, SQLite, optional Firebase and DataForSEO binding
configuration, the three Python helpers, offline browser replay, Lighthouse
and PDF generation. It does not test real websites, live provider grants
or model quality.

For a separately approved HTTPS host, follow the
[private deployment plan](PRIVATE_DEPLOYMENT.md). It covers account bootstrap,
proxy configuration, acceptance checks, backups and rollback. Keep the
default loopback application or use the independent offline skills until
those gates are met. No public hosting, billing or live customer use is implied.
