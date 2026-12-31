# Example handoff: investigate a search decline

Synthetic example only. Replace the context and evidence, not the safeguards.
This is a task brief, not another installable profile.

- **Scope:** `sc-domain:example.test`, web, overall, unfiltered byPage,
  final Pacific days 2026-09-07..13 vs 2026-09-14..20. Read-only, local,
  no quota, network, personal data, account or deployment access.
- **Inputs:** [prior](../tests/fixtures/gsc/prior.csv),
  [current](../tests/fixtures/gsc/current.csv),
  [receipts](../tests/fixtures/gsc/windows.json). Evidence IDs are one-based
  data records. Do not repeat queries in the handoff.
- **Observed:** 100 to 70 clicks. Three matched keys, -40 offset by +15,
  current-only 5, prior-only 10. ROU 90 to 65 on the same three observed
  keys. The missing GBR key is not a zero. Neither export has a control total.
- **Accounting:** on those three keys, the impression term is -1.75 clicks
  and the CTR term -23.25. No zero-exposure keys. Not a cause estimate.
- **Decision:** analyst prioritizes prior record 1 (-40) before general copy
  changes. Check a gain as a control. No algorithm or index verdict.
- **Unknown:** completeness, page changes and market demand. Request a
  contemporaneous, authorized intent snapshot. Do not join on similar dates
  alone or infer inspection results from a crawler.
- **Acceptance:** bridge equals -30; CTR uses impression totals; each
  hypothesis lists evidence and a countercheck. Review at the next matched
  final window. Stop on incompatible receipts. No changes to roll back.
