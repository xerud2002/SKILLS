"""Explicit full-directory export of reviewed, local packages. No downloads or hooks."""

import os
import tempfile
from pathlib import Path, PureWindowsPath

from packages import (HOSTS, MANIFEST, SKILLS, contents, guarded, hashes, read_file, read_json,
                      render, slug, validate_package, version)

OWNER = "gap-skills/v1"
COMMANDS = ("plan", "install", "drift", "update", "uninstall")


def target_root(target, personal):
    raw = os.fspath(target)
    windows = PureWindowsPath(raw)
    if (not raw.strip() or ".." in windows.parts or raw.startswith(("\\\\", "//"))
            or (windows.drive and not windows.root) or (os.name != "nt" and (windows.drive or "\\" in raw))
            or any(c in raw for c in "*?[]<>|")
            or any(p.endswith((".", " ")) or ":" in p for p in windows.parts if p != windows.anchor)):
        raise ValueError("Specify one existing local project root, without traversal, globs or aliases")
    root = guarded(Path(raw))
    if not root.is_dir() or root == root.parent or root.name.lower() in {
        ".git", ".github", ".agents", ".copilot", ".claude", ".codex"
    }:
        raise ValueError("Target must be an existing project root, not a filesystem or harness root")
    if (root == Path.home()) != personal:
        raise ValueError("Personal export requires both --personal and the exact home directory")
    if any(p.name.lower() in {".git", ".github", ".agents", ".copilot", ".claude", ".codex"}
           for p in (root, *root.parents)):
        raise ValueError("Do not target metadata or skill directories")
    return root


def managed_files(destination, release, files):
    receipt = {"owner": OWNER, "source_version": release, "destination": destination,
               "files": hashes(files)}
    return {**files, MANIFEST: render(receipt)}


def folder_for(root, parent, name):
    path = root
    for part in (parent, "skills", name):
        if path.is_dir() and any(p.name.casefold() == part.casefold() and p.name != part
                                 for p in path.iterdir()):
            raise ValueError(f"Case-insensitive path collision for {part}")
        path = guarded(path / part)
        if path.exists() and not path.is_dir():
            raise ValueError(f"Expected a directory at {path}")
    return path


def inspect(root, parent, name, release, files):
    dest = folder_for(root, parent, name)
    for other in sorted(set(HOSTS.values()) | {".copilot", ".codex"}):
        if other != parent and folder_for(root, other, name).exists():
            return "other-location", None
    if dest == SKILLS / name:
        return "canonical", None
    if not dest.exists():
        return "missing", None
    marker = guarded(dest / MANIFEST)
    if not marker.is_file():
        return "unowned", None
    receipt = read_json(marker)
    if not isinstance(receipt, dict) or receipt.get("owner") != OWNER:
        return "unowned", None
    prior = receipt.get("source_version")
    old_version = version(prior)
    installed = contents(dest, managed=True)
    previous = managed_files(dest.relative_to(root).as_posix(), prior, installed)
    if read_file(marker) != previous[MANIFEST]:
        return "modified", None
    if old_version < version(release):
        validate_package(name, installed)
        return "outdated", previous
    if prior == release and installed == files:
        return "current", previous
    return "version-conflict", None


def action_for(command, state):
    if command == "drift":
        return "none" if state in {"current", "canonical"} else "blocked"
    if command == "uninstall":
        if state in {"current", "outdated"}:
            return "uninstall"
        return "none" if state == "missing" else "blocked"
    if state in {"canonical", "current"}:
        return "none"
    if state == "missing" and command in {"install", "plan"}:
        return "install"
    if state == "outdated" and command in {"update", "plan"}:
        return "update"
    return "blocked"


def discard_verified(folder, previous):
    # Paths come from the validated directory walk, never from manifest keys.
    if {**contents(folder, managed=True), MANIFEST: read_file(folder / MANIFEST)} != previous:
        raise ValueError("Contents changed during transfer; preserving recovery directory")
    for key in previous:
        (folder / key).unlink()
    for directory in sorted({(folder / key).parent for key in previous if "/" in key}):
        directory.rmdir()
    folder.rmdir()


def apply(root, parent, name, release, files, action, state, previous):
    dest = folder_for(root, parent, name)
    temp = Path(tempfile.mkdtemp(prefix=".skill-transfer-", dir=root))
    staged, recovery = temp / "new", temp / "previous"
    try:
        if action != "uninstall":
            payload = managed_files(dest.relative_to(root).as_posix(), release, files)
            staged.mkdir()
            for relative, data in payload.items():
                path = staged / relative
                path.parent.mkdir(exist_ok=True)
                with path.open("xb") as output:
                    output.write(data)
            if contents(staged, managed=True) != files or read_file(staged / MANIFEST) != payload[MANIFEST]:
                raise ValueError("Staged copy verification failed")
            dest.parent.mkdir(parents=True, exist_ok=True)
        if inspect(root, parent, name, release, files) != (state, previous):
            raise ValueError("Destination changed since preflight")
        if previous:
            dest.rename(recovery)
        try:
            if action != "uninstall":
                staged.rename(dest)
        except OSError:
            if previous and not dest.exists():
                recovery.rename(dest)
            raise
        if previous:
            discard_verified(recovery, previous)
        temp.rmdir()
    except (OSError, ValueError) as error:
        raise ValueError(f"Transfer interrupted; inspect {dest} and {temp}: {error}") from error


def transfer(command, target, host, selection, *, personal=False, write=False):
    if command not in COMMANDS or host not in HOSTS or not selection:
        raise ValueError("An explicit command, host and non-empty selection are required")
    if write and command in {"plan", "drift"}:
        raise ValueError("This command is read-only")
    root = target_root(target, personal)
    parent = ".copilot" if personal and host == "copilot" else HOSTS[host]
    report, changes = [], []
    for name, (release, files) in sorted(selection.items()):
        slug(name)
        version(release)
        validate_package(name, files)
        state, previous = inspect(root, parent, name, release, files)
        action = action_for(command, state)
        dest = root / parent / "skills" / name
        report.append({"name": name, "version": release, "destination": str(dest),
                       "state": state, "action": action, "files": sorted(files)})
        if action not in {"blocked", "none"}:
            before = previous or {}
            after = {} if action == "uninstall" else managed_files(dest.relative_to(root).as_posix(), release, files)
            report[-1]["changes"] = {
                "add": sorted(after.keys() - before.keys()),
                "replace": sorted(k for k in after.keys() & before.keys() if before[k] != after[k]),
                "remove": sorted(before.keys() - after.keys()),
            }
            changes.append((name, release, files, action, state, previous))
    blocked = any(row["action"] == "blocked" for row in report)
    if write and not blocked:
        for change in changes:
            apply(root, parent, *change)
    return {"dry_run": not write, "blocked": blocked, "changes_applied": len(changes) if write and not blocked else 0,
            "packages": report}
