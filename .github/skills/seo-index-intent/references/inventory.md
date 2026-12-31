# URL evidence contract (v1 with optional mapping and inspection fields)

One UTF-8 comma-separated export, exact header below. Maximum 16 MiB, 50,000
records, 500 template labels. No archive, remote URL or formula evaluation.
Use a reviewed local file without links, junctions, `..` or network paths.
One row per exact absolute HTTP(S) URL without
fragment or credentials. Do not merge http/https, path case, queries or redirects.

```csv
url,template,intent,status,robots,noindex,canonical,redirect,sitemap,inlinks,inspection
https://example.test/a,city,index,200,allow,no,https://example.test/b,,yes,3,unknown
https://example.test/b,city,index,200,block,yes,https://example.test/b,,yes,0,unknown
```

- `template`: non-sensitive 1-64 character label, letters, digits, `_` or `-`.
- `intent`: `index` (this URL), `consolidate` (200 with another canonical),
  `exclude`, `redirect` (HTTP move) or `unknown`. Never infer a preferred
  target from the observed link.
- `status`: observed HTTP status before following redirects, or `unknown`.
- `robots`: `allow`, `block` or `unknown` for the selected crawler. `noindex`:
  `yes`, `no` or `unknown`, from the applicable header and rendered directives.
  A different client can observe a blocked page. Preserve that distinction.
- `canonical` and `redirect`: resolved absolute URLs, blank if unobserved.
  Redirect is the next hop, only on 301/302/303/307/308. Investigate multiple
  contradictory declarations separately instead of picking one silently.
- `sitemap`: `yes`, `no` or `unknown`; `inlinks`: known count, blank if unknown.
- `inspection`: `indexed`, `not_indexed` or `unknown` for that exact URL.
  Keep the inspection and last-crawl dates with the snapshot. Never substitute
  a site query or a live-test eligibility result for an indexing observation.

## Optional evidence

Append either or both columns in this order. Use blanks for missing observations.
The same absolute URL rules apply. The additional fields never create crawl edges.

```csv
url,template,intent,status,robots,noindex,canonical,redirect,sitemap,inlinks,inspection,expected_target,google_canonical
https://example.test/old,legacy,redirect,301,allow,unknown,,https://example.test/b,no,1,unknown,https://example.test/a,
https://example.test/a,city,index,200,allow,no,https://example.test/a,,yes,3,indexed,,https://example.test/a
```

- `expected_target`: a **different** owner-approved direct destination, only
  for `redirect` or `consolidate`. Compare exact Location or 200 canonical
  respectively, not the end of a chain. In the example the first row points
  to B, not approved A: a mismatch even though B's health is unknown.
- `google_canonical`: selection reported for the source in dated URL Inspection
  evidence. Review disagreement with `index` intent, a supplied map or the
  200 declaration. A blank does not mean the declared URL was selected.

## Interpret the JSON

- Sum the three disjoint `templates` buckets across labels to `records`. Each
  record takes its highest classification: `conflict` (contradiction),
  `review` (uncertainty or a decision), then `no_observed_conflict`.
  `findings` overlap. Each template/code/level group gives a count and up
  to three one-based data-record examples. `target_record` points to the
  observed, selected or blocking URL for that finding; `expected_record`
  identifies the mapped alternative on mismatch. Null means no local pointer.
- `coverage.intent` counts supplied intent labels. Sum `coverage.expected_target`
  (`matched`, `mismatched`, `unobserved`) for mapped rows only; compare with
  all redirects plus consolidations. Unobserved means missing **source signal**.
  An absent destination row instead produces `target_unobserved` even if the
  declared URL matched. `inspection_known` and `coverage.google_canonical_known`
  count non-unknown verdicts and supplied selections independently.
- Follow at most ten observed edges: HTTP redirect or non-self 200 canonical.
  Self-redirects loop; a 200 self-canonical contradicts `consolidate` but is
  not a loop. A 304 requires earlier content. A 429 or 5xx is not exclusion
  evidence. For exclusions, review blocked access or lack of either a 404/410
  or an accessible 200 with noindex. Never infer removal from this check.
- `target_blockers.distinct_targets` counts first `target_conflict` records:
  blocked, excluded, 200 with noindex or an incompatible status. `top` lists
  up to ten by descending distinct affected sources then target record, with
  up to three sample sources. Loops, unobserved hops, trace limits and dated
  selection/inspection concerns are separate; a 304 alone is uncertain.
  `target_inspection_mismatch` requires a terminal page intended for indexing.
  An unindexed intermediate redirect with a missing Location leaves the path
  uncertain; it is not evidence that the intended landing page is missing.

`no_observed_conflict` does not mean indexed, complete or technically sound.
Exit 0 means evaluated, not passed SEO; exit 2 means invalid input.
