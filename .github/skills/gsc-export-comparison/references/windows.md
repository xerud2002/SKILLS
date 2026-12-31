# Comparison input and output (v1 with optional coverage receipts)

Supply two regular local UTF-8 CSVs, up to 16 MiB and 50,000 rows each.
For all inputs use local files without links, junctions, `..` or network paths.
One row per exact key for a whole period. Include `Clicks,Impressions` as
nonnegative integer counts and at least one of `Query,Page,Country,Device`.
Header case and order may differ. `Top queries` and `Top pages` are aliases.
Optional `CTR` and `Position` columns are ignored. Resolve translated headings,
thousands separators and differing units with the export owner before mapping.
For API rows preserve the actual dimension order when extracting keys. Never
infer a joint key from separate marginal reports.

```csv
Page,Country,Device,Clicks,Impressions
https://example.test/a,ROU,MOBILE,10,100
```

Use three-letter Search Console country codes and MOBILE, DESKTOP or TABLET.
Only these two ASCII labels are uppercased before matching. This checks syntax,
not the country registry; never guess a market from language. Preserve case,
whitespace and exact identity for query/page. No empty keys, duplicates or
daily rows mixed with aggregates. Keep raw queries out of external reports.

Each count is 1-12 ASCII digits, `0 <= clicks <= impressions` in this normalized
ledger. A source with different semantics needs review, not clipping or dropped
rows. `0/0` has undefined CTR. An empty export is not evidence of zero activity.

## Window receipts

`--metadata` names a UTF-8 JSON object (maximum 32 KiB) with two independent
receipts. Copy from the export settings, not from the desired comparison.
`filters` maps a dimension name (e.g. `page`) to its exact expression including operator;
`{}` means confirmed unfiltered. If filtering cannot be represented identically,
stop. Dates are inclusive. `PT` means the Search Console Pacific reporting day.

```json
{
  "prior": {"property":"sc-domain:example.test","type":"web","scope":"overall","aggregation":"byPage","filters":{},"timezone":"PT","state":"final","start":"2026-09-07","end":"2026-09-13"},
  "current": {"property":"sc-domain:example.test","type":"web","scope":"overall","aggregation":"byPage","filters":{},"timezone":"PT","state":"final","start":"2026-09-14","end":"2026-09-20"}
}
```

Except for dates and optional fields below, settings must match. Require ordered,
non-overlapping, final windows of equal duration and weekday mix. Use the actual
response aggregation `byPage` or `byProperty`, not `auto`. Check account support
and reporting changes independently. Accepted combinations are a local subset:

| `type` | Additional restrictions |
|---|---|
| `web`, `image`, `video`, `news` (Search News tab) | Grouping or filtering by page always requires `byPage`. |
| `googleNews`, `discover` | `byPage` only; no query dimension or query filter. |
| `webMultimodal` | No query dimension or query filter; page restrictions still apply. |

Use `scope: overall` unless the export explicitly isolates `generativeAi`.
That subset is accepted only for `web`, `webMultimodal` or `discover` starting
2026-05-18 or later, without query grouping or filtering. Never add overlapping
surfaces. The helper checks declarations, not API availability or account truth.

Optionally add either field to **each receipt independently**:

- `row_limit`: positive integer cap on the **complete export**, not the page
  size of a paginated request. Fewer allowed rows than supplied is an error.
- `control_totals`: e.g. `{"clicks":120,"impressions":1500}`. Supply only a
  separate, inclusive count with identical scope, filters, units and aggregation.
  Do not use property totals to check page-level rows. `control_gap` is control
  minus observed. Reject a negative gap or more missing clicks than impressions.

## Output and reconciliation

`quality` reports rows, declared limit, `at_row_limit` and `control_gap` per
window. Missing optional evidence is null. Hitting a limit is not proof of
truncation; a zero gap does not establish that every key is present.

`totals` compares observed sums. `bridge` reconciles **full keys**, globally
and within each displayed `--by` dimension group. `overlap` is `complete` for
identical observed key sets, `none` for no shared keys, otherwise `partial`.
`matched_totals` compares only the intersection, null when empty. Empty sums
contribute zero to the identity, **not** a zero observation for a missing side.

```text
observed delta = matched delta + current-only sum - prior-only sum
matched click delta = matched_gains + matched_losses  (losses are negative)
```

Apply the first check to both clicks and impressions. For a matched key with
positive impressions in both periods, let `I` be impressions and `r = clicks/I`
as a ratio. The local symmetric split in `click_components` is in clicks:

```text
impression_term = sum((I1 - I0) * (r0 + r1) / 2)
ctr_term        = sum((r1 - r0) * (I0 + I1) / 2)
matched click delta = impression_term + ctr_term + undefined_ctr_delta
```

Compute before projection, display to four decimals. `defined_ctr_keys` counts
eligible pairs. If either exposure is zero, include that key only in
`undefined_ctr_keys` and its movement in `undefined_ctr_delta` for this split.
With no eligible pair the two terms are null. This is an accounting identity,
not a causal model or a Google-provided attribution.

`--by` selects one supplied dimension, otherwise `key` for individual pairs.
`segments` shows up to `--limit` (default 10, max 100), in descending absolute
observed change for two-sided labels then one-sided click volume. Inspect the
group bridge before calling any change matched. For privacy, query/page
values are replaced by one-based data-record pointers; for grouped entries
these identify a representative row. Raw filters are not echoed. `null` means
unobserved or undefined. Relative change is 100 times delta / prior. CTR is
percent; `ctr_pp` is current minus prior percentage points. Exit 2 rejects
incompatible input; exit 0 reports arithmetic only.
