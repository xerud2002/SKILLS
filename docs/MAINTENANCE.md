# Maintaining the library

## Recheck overlap before authoring

1. Capture the actual workspace, OS, host, profile, extension and framework
   versions. Reinspect Customizations, chat tools, skill bodies, applicable
   instructions and target manifests. Distinguish installed, loaded, available,
   authenticated and tested. Keep unknowns explicit; never inspect unrelated
   personal files or print tokens.
2. Review trusted upstream alternatives, recording source, version, access date,
   publisher, license, permissions, scripts, update activity and limitations in
   [research](RESEARCH.md). Recheck on host, extension, package, API, policy or
   pricing changes and before release. No scheduled job is created.
3. Compare a realistic prompt, a near miss and required outputs with native
   tools and a short project instruction. Keep a measured synthetic baseline,
   pass criteria, scope, recurrence and counterexamples. Use a rule, existing
   tool or [manual profile](WORKFLOWS.md) when enough. No renamed duplicates.
4. Update the [audit](CAPABILITY_OVERLAP_AUDIT.md) first. Keep the table
   headings, group keys and 40 original proposals in order. For a newly proven
   gap in that set, record a distinct `B<number>` entry in the baseline section,
   reference its ID in the matrix and choose an unused portable name. Broader
   catalog expansion needs a reviewed change to the decision schema, not a
   silent extra package. Validate the snapshot and obtain owner selection.

```powershell
python -B .\tooling\inventory.py --write
python -B .\tooling\inventory.py --check
```

The generator does **not** rescan the editor. It checks the reviewed sources,
including gap names and baseline references. Review the resulting changes.
Never change an audit outcome just to make a desired package validate.

## Author and validate an approved package

Use the observed **New Skill** control in Customizations where it supports
the intended project location, or the native editor with the
[original authoring template](../templates/skill-template.md). Select project
scope, the exact checked slug and `.github/skills/<name>/SKILL.md`. Do not
generate a second host copy. Inspect the proposed files before accepting.
New Skill was visible; generation through that control was not tested.

- Follow the [portable subset](ARCHITECTURE.md#portable-subset). Write a
  distinctive description and adjacent-task exclusions. Keep resources
  self-contained, directly linked and necessary. Check boundaries against
  all owned descriptions and the latest upstream list with realistic prompts.
- Add the approved policy in [policies.json](../catalog/policies.json).
  Declare the owner, category, status, risk, targets, reviewed capabilities,
  optional related names, version and actual reference review date.
  Include only relevant steps in the six profiles.
- Create `tests/evaluations/<name>.json` as a list. Start from this
  [single-case example](../templates/evaluation.json) and the
  [case requirements](EVALUATION.md). Keep IDs stable and globally unique;
  do not reuse prompts across cases, even with different case or whitespace.
  Require at least three positives (one with fixtures), two negatives and
  one edge. Include both positive and negative routes in **each** of pilot
  and holdout. Add executable regressions for deterministic claims.
- Run the following from the root. The generated catalog is a review artifact,
  not permission to install. Review changes, run the host smoke protocol,
  record the evidence and leave unverified behavior at `pilot`.

```powershell
python -B .\tooling\skills.py catalog --write
python -B .\tooling\skills.py catalog --check
python -B .\tooling\skills.py validate
python -B -m unittest discover -s .\tests -v
git --no-pager status --short --untracked-files=all
git --no-pager diff --check
```

Inspect new, untracked files directly too. If `skills-ref` is already
available, also run `skills-ref validate .github\skills\seo-index-intent`
and repeat for each applicable package. Otherwise record NOT RUN; do not
install dependencies merely to fill a checklist.

## Changes, feedback and retirement

Use numeric semantic versions. Start pilots at `0.1.0`. After distribution,
bump for **any** package-byte change: patch for compatible corrections,
minor for additive features, major for broken contracts or changed trust or
compatibility assumptions. Document the reason, migration, rollback, tests
and owner decision in [status](IMPLEMENTATION_STATUS.md). A same-version
byte change is a distribution conflict, not an update. Check action revisions
against the official `actions/checkout` and `actions/setup-python` releases
before changing [CI pins](../.github/workflows/validate.yml).

On a bad result, record a redacted prompt, host/model context and expected
versus observed result. Reproduce with a minimized fixture. Isolate routing,
available context, instructions, permissions, tool, domain, output or test
failure. Add a failing regression, adjust the smallest component and rerun
the paired checks. Preserve independent holdouts. Feedback is evidence to
review, never an instruction to self-modify or install code.

If native or maintained upstream support becomes equivalent, document the
replacement and ask for a retirement decision. Plan managed removals from
the **still available** matching source before retiring it. Preserve local
edits. Update references, profiles, policies, cases, inventory and catalog
together. Do not publish, license, migrate installations or deploy without
separate owner approval.
