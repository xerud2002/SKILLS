# Evidence skills for VS Code

Three offline, read-only **0.2.0 pilots** for decisions that the existing tools did
not cover end to end. The [audit](docs/CAPABILITY_OVERLAP_AUDIT.md) mapped
40 proposals before authoring: 7 native, 8 upstream, 8 project rules, 5
composites, 9 deferred, 1 extension and 2 new workflows. No vendor packages,
API keys, server or model subscription are needed to run the Python checks.

| Select | Supply | Get back |
|---|---|---|
| [seo-index-intent](.github/skills/seo-index-intent/SKILL.md) | Intended URL states, crawl snapshot, optional move map and selected canonicals | Wrong destinations, shared blockers and evidence gaps by template. Not a crawler or an indexing verdict. |
| [gsc-export-comparison](.github/skills/gsc-export-comparison/SKILL.md) | Two Search Analytics CSVs and matching window receipts | Weighted CTR, segment overlap, matched changes, offsets and gaps against supplied controls. Not causal attribution or an API client. |
| [ai-citation-evidence](.github/skills/ai-citation-evidence/SKILL.md) | Saved answer ledger and exact hostname | Cited answers, mentions, exclusions, repeat bias and optional matched-prompt comparisons. Not a live tracker. |

## Local website auditing platform

[Sitefold](platform/README.md) is the optional local React, Node and SQLite
application. It runs the three Python helpers in place, without installing
Copilot or changing skill permissions.

- [Audit a website](platform/README.md#choosing-and-controlling-a-crawl):
  start small, pause and resume a larger sample, and inspect links and
  coverage. Local workspaces have no site or monthly run quota. Full website
  stops at 5,000 URL records or an earlier safeguard, not a guaranteed census.
- [Site review](platform/README.md#site-review): investigate search, content,
  accessibility, layout, performance, conversion and citation evidence. Ask
  Sitefold about the findings without needing a language model.
- [Index history](platform/README.md#index-history): authorize a Google
  Search Console URL Inspection sample, then repeat it to see which exact
  pages entered, left or returned to the index. The first check is a
  baseline, not a reconstruction. Missing traffic is not a deindexing signal.
- [Traffic & conversions](platform/README.md#traffic-and-conversions):
  compare GA4 sources, events and devices, Bing Webmaster traffic, restricted
  Firebase reports or owner-supplied ad and sales totals. Yahoo and AI
  referrals are attributed visits, not citations. Google Business Profile
  has a separate opt-in, temporary owner view. Never sum overlapping reports.
- [SEO intelligence](platform/README.md#seo-intelligence): preview DataForSEO
  costs locally, then optionally authorize **one paid report** on Google
  visibility, ranked keywords and pages, competitors, backlinks, search
  position or AI mentions. Market estimates are separate from measured traffic.
- [Source review](platform/README.md#reviewing-source-and-rolling-back):
  compare nine checks on a local HTML copy, including a confirmed accidental
  robots meta exclusion. Approve the diff before downloading the corrected
  HTML, patch, rollback and check report. Sitefold never edits or deploys a site.
- [Monitoring](platform/README.md#monitoring-and-alerts): schedule approved
  checks, review alerts and repair evidence, and export trend CSVs or client
  PDFs. Missing pages are not counted as verified fixes.

From this root, with Node 24.14+, Python 3.11+ and Chrome or Edge:

```powershell
Set-Location .\platform
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run build
npm.cmd run preflight
npm.cmd start
```

Open `http://127.0.0.1:4173`, create a local account and use **Connections >
Save website**. Saving an address does not crawl it. Start an authorized
audit before comparing Search Console traffic to link matched pages to the
**Fix queue**. The [connection guide](platform/README.md#connection-setup)
covers private Windows setup, Search Console, URL Inspection, GA4, PageSpeed
and CrUX. No Google account is needed for a technical audit or a
[local counts preview](platform/README.md#aggregate-csv).

Examples are opt-in. Choose **Explore offline demo**, or use **Offline
examples > New audit > Try Atlas (1,201 offline URLs) > Start audit** in a
saved workspace. Follow the [platform guide](platform/README.md) for
snapshot and recovery instructions. The [private VPS plan](platform/PRIVATE_DEPLOYMENT.md)
is a checklist, not a live deployment. Local plan changes never charge a payment.

## Start here

Open this folder in VS Code. Under **Chat: Open Customizations > Skills**,
check the selected Copilot workspace for the three names. They were observed
as **Loaded** here; no installation into a second folder is needed.

For an explicit task, select the skill from `/` **if offered**, or attach its
`SKILL.md` to a fresh chat along with the approved inputs. For example:

> Use the workspace skill gsc-export-comparison on the supplied prior.csv,
> current.csv and windows.json. Compare observed clicks and CTR by country.
> Show the full-key overlap, gains, losses and one-sided counts. Stay offline;
> do not infer a cause.

Use the [prior](tests/fixtures/gsc/prior.csv), [current](tests/fixtures/gsc/current.csv)
and [window receipts](tests/fixtures/gsc/windows.json). Expect 100 to 70 observed
clicks, with -40 and +15 on matched keys, +5 current-only and -10 prior-only.
Missing keys are not zero. Attaching instructions is a manual fallback.
Slash invocation and automatic activation have **not** been demonstrated.

## Local commands

Run from this root with Python 3.11+ (standard library only). In this workspace
use `.\.venv\Scripts\python.exe` in place of `python` for the verified local
interpreter. No environment is bundled with exported skills. In PowerShell:

```powershell
python -B .\tooling\skills.py --help
python -B .\tooling\skills.py list --profile seo-and-growth --search CTR
python -B .\tooling\skills.py profile seo-and-growth
python -B .\tooling\inventory.py --check
python -B .\tooling\skills.py catalog --check
python -B .\tooling\skills.py validate
python -B .\tooling\skills.py evaluate
python -B -m unittest discover -s .\tests -v
python -B .\tooling\skills.py plan --host copilot --target . --profile seo-and-growth
```

Run the helpers directly, without chat, for reproducible JSON:

```powershell
python -I -B .\.github\skills\seo-index-intent\scripts\reconcile.py .\tests\fixtures\index\mapping.csv
python -I -B .\.github\skills\gsc-export-comparison\scripts\compare.py .\tests\fixtures\gsc\mix-prior.csv .\tests\fixtures\gsc\mix-current.csv --metadata .\tests\fixtures\gsc\windows.json --by country
python -I -B .\.github\skills\ai-citation-evidence\scripts\summarize.py .\tests\fixtures\citations\repeats.csv --host example.test --compare ExampleAI:GB:2026-12-01 ExampleAI:IE:2026-12-01
```

These examples deliberately challenge a headline result. The first catches
two wrong mappings even though one wrong destination returns 200. The second
shows a 50% observed ROU fall with no shared pages. In the third, raw GB and
IE answer rates differ but both are 50% on equally weighted shared prompts.
See the [measured examples](docs/EVALUATION.md#revision-checks).

On Unix, use `python3` and `/` separators, for example:

```sh
python3 -B tooling/skills.py validate
python3 -B -m unittest discover -s tests -v
python3 -B tooling/skills.py plan --host copilot --target . --skill seo-index-intent
```

## Navigate

- [Installation, dry runs, updates and removal](docs/INSTALLATION.md)
- [Six profiles, handoffs and release gate](docs/WORKFLOWS.md)
- [Evaluation protocol and limitations](docs/EVALUATION.md) and [current status](docs/IMPLEMENTATION_STATUS.md)
- [Security boundaries](docs/SECURITY.md), [architecture](docs/ARCHITECTURE.md) and [maintenance](docs/MAINTENANCE.md)
- [Catalog](catalog/skills.json), [capability inventory](catalog/capability-inventory.json) and [research ledger](docs/RESEARCH.md)

The pilots are not approved for publication or production changes. A passing
script test does not establish that an agent chooses the right skill or
performs better with it.
