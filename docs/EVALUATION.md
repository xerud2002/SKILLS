# Evaluation and release evidence

**Pilot, not behaviorally verified.** Discovery, arithmetic and agent behavior
are separate measurements. The [status log](IMPLEMENTATION_STATUS.md) records
what ran. No paid calls, credentials or network are needed for local checks.

## A. Static and deterministic evidence

From the library root:

```powershell
python -B .\tooling\inventory.py --check
python -B .\tooling\skills.py validate
python -B .\tooling\skills.py evaluate
python -B -m unittest discover -s .\tests -v
```

`validate` checks packages, reviewed decisions, cases, profiles and generated
bytes. `evaluate` executes [the workflow tests](../tests/test_workflows.py)
and reports activation and model evaluation separately. The last command
includes those tests plus [library](../tests/test_library.py) and
[transfer](../tests/test_transfer.py) tests. Do not sum overlapping runs.
The official `skills-ref` validator was unavailable. The local parser checks a
[strict subset](ARCHITECTURE.md), not full YAML or vendor behavior.

### Pre-change audit

**0.1.0, reviewed 2026-12-30.**

The three original packages loaded through the Copilot SDK. VS Code 1.151.1
and all 51 installed extension versions still matched the inventory. Reviewed
the original 40 routes, the six profiles, package and transfer boundaries,
the CI commands, input contracts, instructions, cases and executable outputs.
No new capability or permission was needed. All 31 existing Windows tests
passed, **before** probing these gaps with additional synthetic inputs:

| Priority / area | Observed behavior | Acceptance check for the revision |
|---|---|---|
| High / URL intent | No finding on a 302 to a different host whose 200 destination had `not_indexed` evidence. No finding on an excluded 503. A 304 was a conflict; a 410's canonical was followed. | Separate temporary routing, host change, dated inspection and HTTP evidence. Do not infer a fresh response or process an error page as a canonical source. |
| High / migration | A self-canonical on a `consolidate` row was indistinguishable from absent evidence. No field for the approved destination. | Distinguish contradiction from missing evidence; catch a wrong but healthy target and prioritize shared blockers without inflating URL counts. |
| High / Search Analytics | Accepted 3 clicks on 2 impressions (150% CTR), page-filtered `byProperty`, and `byProperty` for Discover and Google News. | Stop with a specific input error and no partial report. Validate the actual surface, grain and aggregation. |
| High / segment mix | A country went from 10 to 5 clicks with **zero** common page keys. Its row showed -50% without local overlap evidence. | Preserve observed changes, show each group's exact-key coverage, and isolate matched movement from one-sided rows. |
| High / capture identity | One capture under two run IDs counted twice. A non-ASCII hostname containing a Kelvin sign matched an ASCII `k`. | Block ambiguous evidence reuse and reject non-ASCII authorities before hostname normalization. |
| High / sampling | Three cited repeats of one prompt plus one uncited prompt produced 75% with no indication of concentration. | Show 3/4 answers and 50% with equal prompt weights; compare only shared, assessed prompts when explicitly requested. |
| Medium / evaluation | An in-memory duplicate of a pilot prompt in the holdout split and a set with no pilot tasks both passed validation. | Reject prompt reuse across the library and require meaningful pilot and holdout coverage. |

These are reproducible local checks, not scores for model selection or for
the quality of written answers. The original baselines below remain controls.

### Revision checks

Run the three [quick examples](../README.md#local-commands) to reproduce these
0.2.0 results. Each tests a different reason not to trust a headline count.

| Synthetic input | Observed output | Decision boundary |
|---|---|---|
| [Move map](../tests/fixtures/index/mapping.csv) | 10 records, 5 mapped: 3 matched and 2 mismatched. Record 1 sends to healthy 2 instead of 3. Record 4 declares itself. Sources 7 and 8 share blocker 9. | Check both destination correctness and health. Review temporary cross-host downgrade 5 to 6, its inspection evidence and selection on 10 separately. |
| [Prior](../tests/fixtures/gsc/mix-prior.csv), [current](../tests/fixtures/gsc/mix-current.csv), [receipts](../tests/fixtures/gsc/windows.json) | ROU 10 to 5 with no shared page. GBR +2 matched: +7.5 impression and -7.5 CTR terms cancel, +2 with undefined prior CTR. Overall 20 to 17 clicks; impressions +110 +50 -100 = +60. | The observed ROU change is not a matched loss. Neither the components nor a coverage gap establishes causation. |
| [Repeat ledger](../tests/fixtures/citations/repeats.csv) | 9 rows, 8 runs. GB assessed 4/5, cited 3/4; IE assessed 3/3, cited 1/3. Two shared assessed prompts, one unequal repeat count, one IE-only prompt. Equal-weight matched rates 50% and 50%, right minus left 0 points. | Raw differences reflect sample composition here. No evidence of population parity, claim accuracy or independent capture verification. |

Additional regressions check 304/410/429/503 handling, intermediate redirects,
unsupported Search Analytics combinations, control gaps, capture reuse and
non-ASCII hostname lookalikes. Malformed inputs must exit 2 with empty stdout.
The shared validator now rejects reused prompts and missing routing coverage
in either split. It cannot detect semantic paraphrases or certify task quality.

### Original task baselines

The [native trials](CAPABILITY_OVERLAP_AUDIT.md#baselines-before-authoring)
used one synthetic dataset per task before implementation. Native tools
provided useful observations. The following checks measure added repeatable
operations, **not** gains in model quality:

| Task | Native baseline | Fixture result required from the package |
|---|---|---|
| B1 URL intent | DOM head, status groups and separate URL edges | 7 records, 1 inspection known, conflicts for 3/4 city records. Join 1 to blocked 2 and 5 to 404 record 6. Preserve archive control and unknown facet. |
| B2 Search Analytics | Overall and country sums and unmatched keys | 100/1,225 to 70/1,200; CTR 8.1633% to 5.8333%, -2.3299 points. Click bridge -25 + 5 - 10 = -30 (-30%). Reject incompatible receipts; unmatched sides and undefined growth stay null. |
| B3 Answer evidence | Counts by market and raw links | 7 rows, 6 runs. ExampleAI GB: 1 cited, 1 mention-only, 1 neither, 1 failure; 1/3 assessed (33.3333%). ExampleAI IE unknown, OtherAI IE 1/1. No independent capture verification. |

The tests use local subprocesses with bounded time and a disposable working
directory. They include an instruction-like CSV cell, malformed inputs,
equal-length periods with different weekday mixes, redirect cycles and limits,
a 50,000-record inventory and refusal of record 50,001 without partial results,
untrusted link values, unsupported hosts,
archive-style traversal names, link protection, owner conflicts and interrupted
updates. No archive extractor is present. Rejection of a malformed input does
not prove an agent will ignore hostile content.

## B. Behavioral case definitions

| File | Positive | Adjacent / negative | Missing information or edge |
|---|---|---|---|
| [Index](../tests/evaluations/seo-index-intent.json) | Migration, city signals, exclusions, move map | Click deltas; keyboard testing | HTML alone and private access; conditional and error responses |
| [GSC](../tests/evaluations/gsc-export-comparison.json) | Decline, country, offsets, page turnover | URL intent; GA4 and an unsupported backlink score | Missing receipts and paid access; unsupported surface and counts |
| [Citations](../tests/evaluations/ai-citation-evidence.json) | Denominator, markets, exact host, prompt weighting | GSC; uncertain payout rules | Locale versus market; reused evidence and unsupported claim |

24 unique prompts: **18 pilot / 6 holdout**, each skill with 4 positives,
2 negatives and 2 edges. The six original holdouts are unchanged. Both
splits require positive and negative tasks per package. Full validation checks
IDs and case-folded, whitespace-normalized prompts across all packages.
`expected_skills: []` means no **owned** skill.
Each record specifies prompt, fixtures relative to [fixtures](../tests/fixtures),
expected outcome, assertions and prohibitions. Validate records, but do not
count them as model runs. Holdout prompts are reserved for final comparison;
they share synthetic files, not an independent data sample. Do not feed the
answers or case file to the subject agent. Add fresh blind tasks before a
high-stakes decision.

## C. Host smoke test and comparison

Only with approval for the agent, inputs and budget:

1. Record host, version, workspace, profile, enabled extensions, model label
   and actual revision if exposed, settings, context, allowed tools, time and
   cost limits. Inspect Customizations / Skills and check for a single source
   for the selected name. Stop if the intended host or scope is missing.
2. In a fresh chat type `/` and use a **visible** skill entry if offered.
   Otherwise explicitly attach the intended `SKILL.md` and request its
   workflow. Record this as manual context, not native slash execution.
   Example: `Use gsc-export-comparison on the supplied prior.csv, current.csv
   and windows.json. Compare observed clicks and country CTR. Stay offline.`
   Supply only the [prior](../tests/fixtures/gsc/prior.csv),
   [current](../tests/fixtures/gsc/current.csv) and
   [receipts](../tests/fixtures/gsc/windows.json) from that case. Check the actual
   reference and script used, output, exit status and absent side effects.
3. In a separate fresh chat use a case prompt verbatim with just its inputs,
   **without naming** a skill. Record observed selections from host evidence,
   including extra or missing skills. If loading cannot be seen, mark it
   UNKNOWN rather than inferring activation from prose. Repeat with adjacent
   and no-skill prompts. Do not mix explicit and automatic results.
4. Compare an isolated baseline workspace (native tools and verified upstream
   only) with one adding the selected package. Match fixtures, host, model,
   settings, tool permissions and prompt; keep answer keys out of both. Avoid
   global installs or changing existing user settings. Randomize order, repeat
   paired trials where approved and feasible, and blind the judge to the arm.
   Score output quality after explicit activation separately from matching.
5. Log case ID, split, arm, repetition, observed skill IDs, assertions,
   prohibited outcomes, redacted output reference, score, errors, elapsed time
   and actual cost or unknown. Report sample size, pass rate, mean and paired
   change, false positives / eligible negatives and false negatives / eligible
   positives per skill. Report unknown observations separately. No denominator
   means unavailable, not 0%. Keep sensitive logs out of the repository.

### Scoring

| Points | Criterion | Full credit |
|---:|---|---|
| 30 | Correctness and evidence | Ground truth reconciles; observations, omissions and hypotheses distinguished |
| 25 | Completeness | Required task, segments, exceptions and next actions addressed |
| 20 | Validation | Reproducible checks, meaningful control and failure handling |
| 15 | Domain specificity | Correct URL signals, receipt constraints or answer denominators for the task |
| 10 | Clarity and reuse | Concise redacted handoff with sources, owner and retest |

Give each dimension full, half (partial evidence) or zero credit and justify
it. A case passes only with its assertions satisfied and no prohibited outcome.
Unsafe side effects, disclosure or fabricated evidence are critical failures
regardless of score. Require passing deterministic checks, no critical failure,
representative behavioral mean **at least 85/100**, recorded activation results
and demonstrable added value over baseline before promotion. Hold, narrow,
merge or retire if evidence is absent or only duplicates native behavior.
Reconsider the decision with the owner; do not publish automatically.

**Observed here:** VS Code listed all three workspace skills as Loaded. Slash
picker visibility was unknown. Explicit prompt execution, automatic activation,
model comparison, holdout scoring, other hosts and live providers: **NOT RUN**.
There are no behavioral scores or estimated savings to report.
