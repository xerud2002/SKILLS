# Answer evidence contract (v1)

One UTF-8 local CSV with the exact header below, maximum 16 MiB / 50,000
records / 500 engine-market-day groups. Use one comparable collection design
per file. Labels are local conventions, not a provider metric.
Use a reviewed local file without links, junctions, `..` or network paths.

```csv
run_id,engine,market,date,prompt_id,status,mention,linked_url,evidence
r1,ExampleAI,GB,2026-09-14,p1,complete,yes,https://example.test/a,cap-1
r1,ExampleAI,GB,2026-09-14,p1,complete,yes,https://example.test/b,cap-1
r2,ExampleAI,IE,2026-09-14,p1,failed,unknown,,
```

- `run_id` is unique across the batch. Repeat it only for additional source
  links in one answer; all other fields must agree. Use short non-sensitive
  case-sensitive labels (1-64 ASCII letters, digits, `.`, `_`, `-`) for IDs,
  evidence and engine.
  Use a distinct engine label for each surface / configuration.
- `market`: owner-confirmed two-letter uppercase country code, e.g. GB, IE or RO.
  This is a syntax check, not a complete ISO registry. `date`: YYYY-MM-DD in
  one declared reporting zone. `prompt_id` references the same prompt design
  across matched runs. Do not put prompt text in the CSV.
- `status`: `complete`, `partial` or `failed`. `mention`: `yes`, `no` or
  `unknown` from visible answer text, not guessed from a URL. `linked_url`:
  actual absolute HTTP(S) source URL without credentials or blank when none.
  Use verified ASCII DNS forms for both `--host` and source authorities.
  Match case-insensitively after removing one trailing dot. The target has no
  port; a source may carry a valid port. Paths are not used for matching.
  No fuzzy/substring matching, inferred subdomains or link resolution. Review
  opaque redirects manually. Non-ASCII authorities fail before case conversion.
- `evidence`: local capture ID, blank if absent. The helper never dereferences
  it. Each nonblank ID belongs to one run only, across the entire ledger.
  Multiple source rows must reuse that run's ID. A bundle of screenshots
  needs one stable answer-level reference. If one file contains many answers,
  verify distinct locators for each answer before assigning separate IDs.
  Never relabel one capture to force acceptance. Different IDs do not establish
  independent captures; review the source artifacts.

## Cohort accounting

JSON `groups` counts each run once in its engine/market/day. Exclusion
precedence: failed/partial, missing evidence, then unknown mention (even with
a link). For the remaining answers, at least one exact target link means
`cited` regardless of a yes/no text label. Otherwise yes means `mention_only`
and no means `neither`. Keep unknowns out of the assessed denominator.

```text
attempted = assessed + excluded
assessed  = cited + mention_only + neither
assessment_pct = 100 * assessed / attempted
citation_pct   = 100 * cited / assessed
```

`attempted` means logged runs, not planned collection size. `prompts.observed`
counts distinct IDs including exclusions. The remaining prompt metrics use
assessed runs only: `assessed` IDs with evidence, `cited` IDs with at least
one citation, `repeated` IDs with multiple assessed answers, `mixed_citation`
IDs with both cited and uncited answers, `largest_share_pct` the largest
prompt's fraction of assessed runs in percent. `equal_weight_citation_pct`
is 100 times the mean of the individual prompt citation fractions, **not**
the fraction ever cited. Undefined rates are null. Display to four decimals.

## Optional comparison

`--compare LEFT RIGHT` selects existing `engine:market:YYYY-MM-DD` labels.
Exactly one field must differ. The owner must also verify language, design,
account and sampling comparability; those cannot be checked from the CSV.
`comparison.dimension` identifies the changed field. For the intersection of
assessed prompt IDs, report `shared_prompts`, the number with different
assessed run counts (`unequal_repeats`), and each side's matched `assessed`,
`cited` and equal-weight rate. `unmatched_prompts` counts assessed IDs unique
to that side. `delta_pp` is right minus left using unrounded equal-weight
rates. No shared prompts means zero matched counts and null rates and delta,
not equal visibility. All original groups remain separate.

`basis` stays `supplied_labels_only`. `sample_records` contains at most three
one-based CSV record numbers per outcome; cited examples point to a target
link. No prompt IDs, raw answers, URLs or evidence IDs in the report. Exit 0
means summarized, not verified. Exit 2 rejects bad input without partial JSON.
