# Discovery and managed copies

## This workspace

Open the library root, choose the intended agent and confirm the workspace
and profile in **Chat: Open Customizations > Skills** (or the equivalent
chat toolbar). Under Copilot, the three [canonical directories](../.github/skills)
are the project installation. No `--apply` is necessary. In this workspace:

```powershell
python -B .\tooling\skills.py list --category search-analytics --risk read-only
python -B .\tooling\skills.py validate gsc-export-comparison
python -B .\tooling\skills.py install --host copilot --target . --profile seo-and-growth --dry-run
```

Expect `canonical`, `action: none`, zero writes. Do not add another location
for the same skill. For use, see the [explicit task](../README.md#start-here)
and [manual smoke test](EVALUATION.md). If the listing is missing, inspect
workspace trust, active host, skill settings, metadata diagnostics and
personal or extension collisions before changing anything.

## Choose one destination

Prefer verified native discovery or installation. The adapter fills the gap
for **selected local copies with version and drift receipts**. It does not
install upstream packages, verify account access or configure an editor.
Confirm actual discovery support in the target version before any write.

| `--host` | Project, under `--target` | Personal, under home | Evidence here |
|---|---|---|---|
| `copilot` | `.github/skills` | `.copilot/skills` | Native workspace listing observed in VS Code 1.151.1; personal copy not attempted |
| `codex` | `.agents/skills` | `.agents/skills` | Destination checks only; CLI 0.50.0 not the active agent |
| `claude` | `.claude/skills` | `.claude/skills` | Destination checks only; host not tested |

Some integrated hosts may already see `.github/skills`. Do not infer another
copy is necessary. The adapter checks conventional project or personal folders
**under the selected root only**. Inspect the host's other search paths as
well. Do not install a name already provided by another source.

## Another approved project

Run from the library, not from the destination. Set `$project` to one
existing, trusted local **project root**, never a skills folder. Examples
below are instructions, not operations performed on another project.

```powershell
$project = 'C:\Projects\ChosenApp'
python -B .\tooling\skills.py plan --host copilot --target $project --skill gsc-export-comparison
python -B .\tooling\skills.py install --host copilot --target $project --skill gsc-export-comparison --dry-run
```

Review the exact name, version, destination, file additions, replacements,
removals and conflicts. Only after specific approval, repeat that selection:

```powershell
python -B .\tooling\skills.py install --host copilot --target $project --skill gsc-export-comparison --apply
python -B .\tooling\skills.py drift --host copilot --target $project --skill gsc-export-comparison
```

Expect `current` after installation. Check the **target** host listing and
run a synthetic smoke test before relying on the skill. Keep receipts and LF
bytes intact. Repeat `--skill` for several distinct names **or** use
`--profile NAME`. A profile selects its owned packages only, even when a step
is conditional. Prefer one skill. A manual-only profile plans zero packages;
there is nothing to install. Profiles are not installed or auto-executed.

Other host previews (not proof of compatibility):

```powershell
python -B .\tooling\skills.py plan --host codex --target $project --skill seo-index-intent
python -B .\tooling\skills.py plan --host claude --target $project --skill ai-citation-evidence
```

```sh
project="$HOME/Projects/ChosenApp"
python3 -B tooling/skills.py plan --host copilot --target "$project" --skill gsc-export-comparison
python3 -B tooling/skills.py install --host copilot --target "$project" --skill gsc-export-comparison --dry-run
```

Personal scope is never inferred. Only if explicitly selected and authorized,
use **both** `--personal` and the exact home directory as target, for example
`python -B .\tooling\skills.py plan --personal --target "$HOME" --host copilot --skill seo-index-intent`.
Avoid broad visibility for a pilot; do not install both scopes.

## Drift, updates and removal

```powershell
python -B .\tooling\skills.py drift --host copilot --target $project --skill gsc-export-comparison
python -B .\tooling\skills.py update --host copilot --target $project --skill gsc-export-comparison --dry-run
python -B .\tooling\skills.py uninstall --host copilot --target $project --skill gsc-export-comparison --dry-run
```

These are alternatives, not an automatic sequence. After review and approval
replace `--dry-run` with `--apply` on **only** the intended operation.
`plan` and `drift` never write. `install`, `update` and `uninstall` also
preview by default. An apply rechecks current conditions, not a saved plan.

| Observation | Action |
|---|---|
| `canonical` | Use source directly. Adapter removal blocked. |
| `missing` | Install if approved. Removal is a no-op. |
| `current` | Repeated install/update is a no-op. Removal requires `--apply`. |
| `outdated` | Older, unchanged owned copy. Review `update` or `uninstall`, not overwrite by install. |
| `modified`, `unowned`, `other-location`, `version-conflict` | Stop. Preserve edits and reconcile ownership, host, release version or duplicates with the owner. No force option. |

The `.skill-ownership.json` receipt records owner, source version, relative
destination and hashes. An unexpected entry, broken receipt, link, junction,
case collision or unsafe path may instead stop validation with an error.
Never recreate a receipt to bypass a conflict. A blocked package prevents the
batch from starting. Changes are staged and rechecked per package, **not** a
transaction across packages. A failed cutover attempts restoration where
possible. On interruption inspect the named target and `.skill-transfer-*`
recovery directory before retrying; earlier packages may have completed.
Only verified files in the selected package are removed, never parent folders.

CLI exits: `0` checked or permitted result (including previews/no-ops), `1`
blocked operation, drift or failed workflow test, `2` invalid arguments, data,
catalog or filesystem checks. Read `dry_run`, `blocked` and `changes_applied`
as well as the exit status. See [security limits](SECURITY.md).
