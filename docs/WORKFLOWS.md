# Manual workflows and handoffs

From the library root run `python -B tooling/skills.py profile seo-and-growth`
or substitute another [profile](../profiles). Read the steps in order. Select
only the ones whose prerequisites are met. A profile neither grants access nor
invokes an agent. Work sequentially unless parallel work is explicitly supported
and authorized. Reuse observations; do not repeat a crawl or provider query.

| Profile | Owned packages that can be selected | Other work stays with |
|---|---|---|
| [web-development](../profiles/web-development.json) | Index intent for public routes | Planning, project stack, API and database contracts, tests, browser, review, release |
| [seo-and-growth](../profiles/seo-and-growth.json) | All three, independently | Page and schema review, licensed market evidence, editorial and conversion decisions |
| [security-and-quality](../profiles/security-and-quality.json) | None | Defensive guidance, privacy, accessibility, testing, performance and release checks |
| [laravel-stack](../profiles/laravel-stack.json) | None | Target Composer files, installed Boost guidance, actual front end, Pest/PHPUnit, review and CI |
| [marketplace](../profiles/marketplace.json) | Index intent for public listings | Owner rules, data integrity, access boundaries, tests and journey evidence |
| [travel-affiliate](../profiles/travel-affiliate.json) | All three, only with relevant exports | Market research, locale review, current offers, disclosures, structured data and analytics |

`cap:` uses the **audit snapshot**, not a probe of the target. `LOADED`,
`RUNNING` and `TESTED` describe different evidence; none guarantees access.
`AVAILABLE` means external, not installed. `DECLARED` and `LISTED` are not
runtime proof. `proposal:` points to a [routing decision](CAPABILITY_OVERLAP_AUDIT.md#candidate-matrix),
not necessarily a skill. Stop at `DEFER_UNKNOWN` for the missing decision or
evidence. `REUSE_UPSTREAM` requires a fresh compatibility, license, cost and
permission check. Only `skill:` names select owned packages.

Pass this compact record between steps, not raw inputs. See the
[filled example](../templates/project-profile.example.md).

```text
Scope, environment, market, dates, authority and exclusions:
Approved local paths or redacted artifact IDs:
Evidence IDs, counts, units, denominators and missing observations:
Assumptions and decisions (owner, alternatives, rationale):
Pending risks, disconfirming evidence and next owner:
Acceptance checks, stop conditions, rollback and review date:
```

## 1. Website audit without edits

1. Use `seo-and-growth` and `security-and-quality`. Agree on the public
   template sample, baseline, devices, allowed data and owner priorities.
   No site-wide crawl. Without an intent table, request it rather than guessing.
2. Run [index intent](../.github/skills/seo-index-intent/SKILL.md) on the
   supplied inventory. Check mapped first hops before final destination health.
   Pass shared blocker, affected source and unaffected control record numbers
   to the existing browser workflow. Compare saved and rendered content and
   navigation. Keep inspection dates separate from crawl dates.
3. With authorized local evidence, check intended access rules, privacy,
   keyboard journey, focus, semantics and matched performance conditions.
   Record untested assistive technology and distinguish lab from field data.
4. Merge findings by template, violated expectation and cause, retaining all
   evidence IDs. Rank by severity, affected fraction, confidence and effort.
   Deliver one backlog with owners and retests. **Stop** before modifications.

## 2. Organic traffic decline

1. Run [GSC comparison](../.github/skills/gsc-export-comparison/SKILL.md).
   Pass the comparable dates, control gaps, full-key overlap, matched losses,
   gains and one-sided observations, not the query strings. Stop on incompatible
   receipts. No shared keys means no matched decline to attribute. Review
   changes in what was exported before assigning a technical investigation.
2. Check authorized market, season and competitor evidence for the same scope.
   Mark missing evidence, including paid provider data, unknown. Contrast an
   unaffected cohort. No new subscriptions or data requests.
3. Reconcile the affected URLs with index intent, releases and saved head
   evidence. Review content differentiation and internal links on that sample.
4. For each explanation record a supporting fact, a counterexample and the
   smallest discriminating test. Date coincidence cannot establish an algorithm
   cause. Propose reversible remediation and a matched follow-up window.
   **Stop** before editing or monitoring a live property.

## 3. New marketplace feature

Use `marketplace` with `web-development` or, in a confirmed Laravel app,
`laravel-stack`. For an offer cancellation, get the owner-approved actor,
state, fee, expiry and dispute table first. **Stop** on ambiguous money rules.
Record the alternative designs, transaction boundary and rollback. Pass the
chosen transition table to API, storage and access checks. Define permitted
and denied outcomes, retry behavior and audit events.

Only after approval in the target project, implement the smallest change.
Exercise a valid cancellation, a different tenant, repeat submission, an
already closed offer and an interrupted transaction with synthetic accounts.
Verify both views in a local browser. Pass the diff, test results and unresolved
risks through the release gate. Private account routes are not SEO targets.

## 4. Travel affiliate opportunity research

Use `travel-affiliate` for one route and travel season. Keep **GB and IE**
separate. Record locale, travel and collection dates, currency and device.
Cluster questions by destination, timing and information versus commercial
intent. Compare seasonal demand only where licensed measurements exist.
Mark estimates with source and method. Never sum overlapping clusters.

Check dated operator sources, offer validity, provider eligibility, affiliate
terms, disclosure placement and editorial independence. Verify reciprocal
locale links and visible facts before considering markup. With saved answers,
use [citation evidence](../.github/skills/ai-citation-evidence/SKILL.md).
Check capture identity and report coverage and repeat concentration. Compare
shared prompts only with language, engine, day and collection method aligned
when changing market. Verify each fare claim against a dated source, not the
link count. Keep this separate from GSC, affiliate clicks and actual bookings.
Rank ideas by verified audience need, distinct usefulness and freshness cost.
**Stop** before publishing prices, claims or links without current evidence.

## 5. Production incident

Use the existing service diagnostics **only** for an authorized environment.
Start with redacted, read-only logs, telemetry and a release timeline. Pass
time zone, affected scope, last known good state and correlation IDs to the
native debugging workflow. Compare controls and isolate the smallest supported
cause. Preserve conflicting observations.

Propose mitigation, rollback steps, owner, verification signal and abort point.
**Stop** before any production action. Only an authorized operator with specific
approval may proceed. Compare recovery metrics and real user paths with the
baseline; document unresolved causes and prevention checks. No new debugger,
deployment tool or incident agent is needed.

## 6. Introduce one skill

Collect representative requests and neighboring tasks. Recheck the host,
upstream workflow bodies and a short-instruction baseline. Prefer native
New Skill for authoring, but **do not create files** until the measured gap,
name, permissions and owner selection are recorded. If a project rule or
profile suffices, change that instead. Otherwise follow the
[authoring gate](MAINTENANCE.md), validate the package, run fixture and
negative tests, regenerate the catalog and hand off the evidence for a
separately approved behavioral comparison.

## Release gate

Collect scope, diff, acceptance evidence (including denial paths), test and CI
results, review, coverage gaps, rollback, owner and remaining risks once.
Hold for a critical failure, unsupported claim, missing mandatory check or
missing authority. A clean local test does not approve a production change.
For this library also apply the [behavioral release criteria](EVALUATION.md).
