# Implementation status

Library review: 2026-12-30. This was a local working folder, initially outside Git.
The original library review predates the separate [local audit application](../platform/README.md).
The application calls the unchanged Python helpers; it is not a fourth skill or
a production deployment. The pilot status and release gates below still apply.

**Decision: retain the three approved, read-only 0.2.0 pilots.** IMPLEMENTED,
STATICALLY VALIDATED and listed as Loaded in VS Code. BEHAVIORALLY VERIFIED:
**NOT RUN**. Hold promotion until the [evaluation gate](EVALUATION.md) is met.
See the [quick start](../README.md) for actual use.

## 0.2.0 specialist revision

- [x] Rechecked the original routes, VS Code version and 51 extension versions,
  sources, packages, profiles and tests. Recorded the
  [seven gaps and acceptance checks](EVALUATION.md#pre-change-audit) first.
  The 31 baseline checks passed; all nine first-round regression tests failed
  against the original helpers.
- [x] Added independent destination evidence, response-aware tracing and
  shared blocker counts. All seven targeted URL tests passed.
- [x] Added receipt checks, export coverage, exact-key segment reconciliation
  and matched click components. All seven targeted GSC tests passed.
- [x] Added capture ownership, concentration and matched-prompt contrasts.
  All six targeted answer tests passed. Each package passed local format
  checks with eight cases. No change to scope or permissions.
- [x] Expanded to 24 behavioral definitions, preserving all six holdouts.
  Reproduced and fixed prompt reuse and incomplete split validation. Updated
  the four profiles using the pilots, contracts and versioned catalog.
- [x] Verified the full revision on Windows. A final negative control caught
  an unindexed intermediate redirect being treated as an inspection mismatch.
  The checker now reserves that finding for intended index destinations.

### Revision evidence

Windows x64, VS Code 1.151.1, Python 3.11.9. From the repository root,
`python` below denotes the ignored local `.\.venv\Scripts\python.exe`
interpreter. No packages installed. See [measured outputs](EVALUATION.md#revision-checks).

| Check | Result |
|---|---|
| `python -B .\tooling\inventory.py --check` | 40 reviewed proposals, 225 capability records. No change in approval or overlap decisions. |
| `python -B .\tooling\skills.py catalog --write` then `catalog --check` | Deterministic output. Nine LF-normalized package hashes verified independently. |
| `python -B .\tooling\skills.py validate` | 3 approved packages, 6 profiles, 24 distinct case definitions (18 pilot, 6 holdout). |
| `python -B .\tooling\skills.py evaluate` | 21 deterministic workflow tests passed; model evaluation and activation NOT RUN. |
| `python -B -m unittest discover -s .\tests -v` | 44 passed, none failed or skipped, **including** those 21. All three helpers ran from disposable profile copies without library imports. |
| `python -B .\tooling\skills.py install --host copilot --target . --profile seo-and-growth --dry-run` | 3 canonical destinations, zero changes and no collisions. Use the existing project copies. |
| Customizations / Copilot / SKILLS after editing | All three workspace paths displayed **Loaded**; 73 skills overall. Also listed 18 agents, 6 MCP servers and 99 tools. Two migration notices left untouched. This is discovery, not inference or proof of which instruction bytes a model used. |

Separate local probes, not part of the test count:

- All three helpers accepted 50,000 synthetic records per CSV and refused
  record 50,001 with exit 2 and no partial JSON. The URL test grouped 49,980
  moves to 20 blockers, reporting the top ten with three sources each. The
  GSC pair matched 49,000 keys. The answer sample shared 12,500 prompt IDs.
- Independently checked click and impression reconciliation and the symmetric
  click split on 250 generated pairs using exact fractions. Each displayed
  term agreed within 0.00005 clicks. All three quick examples gave identical
  JSON on separate runs. No real customer, provider or website inputs used.

### Migration and rollback

The minor version adds optional inputs and output fields. Original fixtures
still work. Do not silently repair newly rejected ambiguous evidence, counts or
receipts. Review the new contracts and ensure consumers tolerate extra JSON
fields. No external copy was upgraded. For an approved managed copy, review
the [managed update instructions](INSTALLATION.md) and preserve
a trusted prior source before applying. If a change must be reversed, stop
use, preserve edits, and have the owner approve a reviewed corrective version.
The adapter will not force a downgrade; this uncommitted workspace has no
historical Git revision to restore.

## Original implementation (0.1.0)

- [x] **0 - inventory and selection.** [Audit](CAPABILITY_OVERLAP_AUDIT.md),
  [sources](RESEARCH.md), native B1-B3 trials and synthetic fixtures. Register
  cross-checked against 51 extension versions, 28 + 20 personal skill paths
  and the 40 section 6 proposals. No skills created during the inventory.
- [x] **Selection.** `python -B tooling/inventory.py --write` and `--check`
  passed for all 40 proposals. Owner selected `seo-index-intent`,
  `gsc-export-comparison` and `ai-citation-evidence`. Chosen defaults: native
  `.github/skills` discovery and a strict standard-library YAML subset. Git
  initialized locally with permission, no commit or remote.
- [x] **1 - pilot IMPLEMENTED.** All three packages loaded in VS Code
  Customizations / Copilot / SKILLS. Post-change listing: 3 workspace, 66 user,
  4 built-in, 73 total, all prior distinct names still present. The repeated
  entries were not present on the second read. No upstream files touched.
- [x] **2 - API, data, marketplace DEFERRED.** No approved implementation.
  Revisit with target contracts, plans and owner-provided states.
- [x] **3 - search and content IMPLEMENTED / REUSED.** Native fixture
  baselines B1-B3 repeated with local scripts. Seven workflow tests passed
  via `python -B -m unittest discover -s tests -p test_workflows.py -v`.
  Eighteen behavioral case definitions, not eighteen executed model runs.
  Broader SEO, writing and provider tasks remain with the audit routes.
- [x] **4 - quality and operations REUSED.** [Standing rules](../AGENTS.md),
  [trust boundaries](SECURITY.md), [negative cases](EVALUATION.md) and
  [release gate](WORKFLOWS.md#release-gate). No provider installed.
- [x] **5 - growth and portability.** Six manual [profiles](../profiles)
  resolve to approved packages, capabilities and proposals. Six handoffs
  documented. No growth or localization specialist approved. Profile plan
  for security-and-quality returned zero packages, not a substitute install.
- [x] **6 - hardening STATICALLY VALIDATED.** [Catalog](../catalog/skills.json),
  [CLI](../tooling/skills.py), [managed copies](INSTALLATION.md),
  [CI](../.github/workflows/validate.yml), [architecture](ARCHITECTURE.md)
  and [maintenance](MAINTENANCE.md). Local CI commands passed. Hosted runs
  and other operating systems are NOT RUN.
- [x] **7 - deterministic evaluation and handover.** [Method and baseline
  results](EVALUATION.md), final file list and approval limits reviewed.
  All 40 decisions reconciled with the original proposals. The three approved
  names match the catalog exactly, with no match among the prior 70.

## Original local evidence (0.1.0)

Windows x64, Python 3.11.9. Run from this directory:

| Command | Observed result |
|---|---|
| `python -B tooling/inventory.py --check` | 40 proposals, 225 records in 48 capability groups. CRLF handling corrected during development; exact check now passes. |
| `python -B tooling/skills.py catalog --write` then `catalog --check` | Reproducible catalog. Nine package file hashes separately checked against source. |
| `python -B tooling/skills.py validate` | 3 approved packages, 6 profiles, 18 distinct case definitions (12 pilot, 6 holdout). |
| `python -B tooling/skills.py evaluate` | 10 offline workflow tests passed. Included all 50,000 synthetic URL records; rejected record 50,001 without a partial report. Model and activation NOT RUN. |
| `python -B -m unittest discover -s tests -v` | 31 passed, 0 failed, 0 skipped, **including** the 10 above. Includes links, case and policy failures, isolated CLI install / execution / drift / removal, conflicts and rollback. |
| `python -B tooling/skills.py install --host copilot --target . --profile seo-and-growth --dry-run` | 3 canonical packages, no conflicts, zero writes. Codex and Claude previews here blocked duplicate copies. |

Transfer writes used disposable directories inside this workspace only.
Windows denied symbolic-link creation; a real directory junction exercised
the reparse guard instead. Hard-link refusal passed. Direct symbolic-link
exercise remains for a supporting platform. Personal scope used a simulated
home only. The Git repository has no commits or remote: all files are
untracked, so the file list and new files were reviewed separately from
`git diff --check`. The supplied master prompt was not edited.

## Open gates

- Slash picker and exhaustive Browse filtering UNKNOWN. No separate model
  runs approved. Native slash execution, automatic matching, paired comparisons
  and holdout scoring NOT RUN. Do not infer a quality improvement from discovery
  or arithmetic. Next step, with approval: the [host protocol](EVALUATION.md).
- Independent Codex and Claude discovery, personal installation, hosted CI
  and Linux tests NOT RUN. The editor reported no workflow errors. Standalone
  YAML/action lint and `skills-ref` were unavailable; no packages installed.
- Foundry MCP requires authentication. Provider budgets, data permissions,
  framework-specific behavior in target apps and live business data remain
  unverified. No live data collection, upstream installation, production
  change, publication, external project write or paid request.
