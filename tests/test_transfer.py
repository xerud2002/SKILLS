import json
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr
from io import StringIO
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tooling"))
import packages
import skills
import transfer


class ManagedCopies(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory(prefix=".skill-test-", dir=packages.ROOT)
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.name = "seo-index-intent"
        self.files = packages.contents(packages.SKILLS / self.name)
        self.dest = self.root / ".github" / "skills" / self.name
        self.selected = {self.name: ("0.1.0", self.files)}

    def call(self, command, **kwargs):
        return transfer.transfer(command, self.root, "copilot", self.selected, **kwargs)

    def test_dry_run_idempotent_install_update_and_uninstall(self):
        self.assertEqual(self.call("install")["packages"][0]["action"], "install")
        self.assertEqual(list(self.root.iterdir()), [])
        self.assertEqual(self.call("install", write=True)["changes_applied"], 1)
        self.assertEqual(packages.contents(self.dest, managed=True), self.files)
        self.assertEqual(self.call("install", write=True)["changes_applied"], 0)
        self.assertFalse(self.call("drift")["blocked"])
        revised = self.files.copy()
        revised["references/signals.md"] = revised.pop("references/inventory.md")
        revised["SKILL.md"] = revised["SKILL.md"].replace(b"./references/inventory.md", b"./references/signals.md")
        self.selected[self.name] = ("0.1.0", revised)
        self.assertTrue(self.call("update", write=True)["blocked"])
        self.selected[self.name] = ("0.2.0", revised)
        self.assertTrue(self.call("drift")["blocked"])
        changes = self.call("update")["packages"][0]["changes"]
        self.assertEqual(changes["add"], ["references/signals.md"])
        self.assertEqual(changes["remove"], ["references/inventory.md"])
        self.assertEqual(changes["replace"], [packages.MANIFEST, "SKILL.md"])
        self.assertTrue((self.dest / "references" / "inventory.md").exists())
        self.assertEqual(self.call("update", write=True)["changes_applied"], 1)
        self.assertEqual(packages.contents(self.dest, managed=True), revised)
        self.selected[self.name] = ("0.1.0", self.files)
        self.assertTrue(self.call("update", write=True)["blocked"])
        self.selected[self.name] = ("0.2.0", revised)
        sibling = self.dest.parent / "unrelated.txt"
        sibling.write_text("keep")
        self.assertEqual(self.call("uninstall", write=True)["changes_applied"], 1)
        self.assertFalse(self.dest.exists())
        self.assertEqual(sibling.read_text(), "keep")
        self.assertEqual(self.call("uninstall", write=True)["changes_applied"], 0)

    def test_modified_or_unowned_installs_are_preserved(self):
        self.call("install", write=True)
        path = self.dest / "SKILL.md"
        path.write_text("local change")
        for op in ("install", "drift", "update", "uninstall"):
            with self.subTest(op=op):
                result = self.call(op, write=op != "drift")
                self.assertTrue(result["blocked"])
                self.assertEqual(path.read_text(), "local change")
        marker = self.dest / packages.MANIFEST
        marker.unlink()
        self.assertTrue(self.call("uninstall", write=True)["blocked"])
        self.assertTrue(path.is_file())

    def test_manifest_cannot_name_arbitrary_files(self):
        self.call("install", write=True)
        keep = self.root / "outside"
        keep.write_text("preserve")
        receipt = self.dest / packages.MANIFEST
        data = json.loads(receipt.read_bytes())
        data["files"]["../../../outside"] = "0" * 64
        receipt.write_bytes(packages.render(data))
        self.assertTrue(self.call("uninstall", write=True)["blocked"])
        self.assertEqual(keep.read_text(), "preserve")
        self.assertTrue(self.dest.is_dir())
        receipt.write_bytes(b'{"owner":"other","owner":"gap-skills/v1"}')
        with self.assertRaisesRegex(ValueError, "Duplicate JSON"):
            self.call("uninstall", write=True)
        self.assertTrue((self.dest / "SKILL.md").exists())

    def test_conflicting_profile_is_blocked_before_first_write(self):
        self.dest.mkdir(parents=True)
        args = skills.parser().parse_args(["install", "--host", "copilot", "--target", str(self.root),
                                           "--profile", "seo-and-growth", "--apply"])
        result, code = skills.run(args)
        self.assertEqual(code, 1)
        self.assertEqual(result["changes_applied"], 0)
        self.assertEqual(list(self.dest.parent.iterdir()), [self.dest])

    def test_cli_profile_copy_runs_without_library_imports(self):
        cli = packages.ROOT / "tooling" / "skills.py"
        selection = ["--host", "claude", "--target", self.root, "--profile", "seo-and-growth"]

        def run(*args):
            result = subprocess.run([sys.executable, "-B", *args], cwd=self.root, capture_output=True,
                                    text=True, timeout=15)
            self.assertEqual(result.returncode, 0, result.stderr)
            return json.loads(result.stdout)

        preview = run(cli, "install", *selection)
        self.assertTrue(preview["dry_run"])
        self.assertEqual(list(self.root.iterdir()), [])
        installed = run(cli, "install", *selection, "--apply")
        self.assertEqual(installed["changes_applied"], 3)
        folder = self.root / ".claude" / "skills"
        script = folder / "gsc-export-comparison" / "scripts" / "compare.py"
        fixtures = packages.ROOT / "tests" / "fixtures" / "gsc"
        report = run("-I", script, fixtures / "prior.csv", fixtures / "current.csv",
                     "--metadata", fixtures / "windows.json")
        self.assertEqual(report["bridge"]["matched_click_delta"], -25)
        script = folder / "seo-index-intent" / "scripts" / "reconcile.py"
        inventory = run("-I", script, fixtures.parent / "index" / "mapping.csv")
        self.assertEqual(inventory["coverage"]["expected_target"]["mismatched"], 2)
        script = folder / "ai-citation-evidence" / "scripts" / "summarize.py"
        ledger = run("-I", script, fixtures.parent / "citations" / "repeats.csv", "--host", "example.test",
                     "--compare", "ExampleAI:GB:2026-12-01", "ExampleAI:IE:2026-12-01")
        self.assertEqual(ledger["comparison"]["delta_pp"], 0)
        self.assertFalse(run(cli, "drift", *selection)["blocked"])
        self.assertEqual(run(cli, "uninstall", *selection, "--apply")["changes_applied"], 3)
        self.assertEqual(list(folder.iterdir()), [])

    def test_host_destinations_and_collision_across_hosts(self):
        for host, folder in (("codex", ".agents"), ("claude", ".claude")):
            with self.subTest(host=host):
                plan = transfer.transfer("plan", self.root, host, self.selected)
                self.assertEqual(Path(plan["packages"][0]["destination"]), self.root / folder / "skills" / self.name)
        self.assertEqual(list(self.root.iterdir()), [])
        transfer.transfer("install", self.root, "codex", self.selected, write=True)
        self.assertTrue(self.call("install", write=True)["blocked"])
        self.assertFalse(self.dest.exists())
        self.assertIn("SKILL.md", packages.contents(self.root / ".agents" / "skills" / self.name, managed=True))

    def test_personal_requires_explicit_scope_and_exact_home(self):
        with patch.object(Path, "home", return_value=self.root):
            with self.assertRaisesRegex(ValueError, "--personal"):
                self.call("install", write=True)
            project = self.root / "project"
            project.mkdir()
            with self.assertRaisesRegex(ValueError, "--personal"):
                transfer.target_root(project, personal=True)
            plan = self.call("plan", personal=True)
            expected = self.root / ".copilot" / "skills" / self.name
            self.assertEqual(Path(plan["packages"][0]["destination"]), expected)
            self.assertFalse(expected.exists())

    def test_canonical_source_and_case_collisions_are_protected(self):
        preview = transfer.transfer("uninstall", packages.ROOT, "copilot", self.selected)
        self.assertEqual(preview["packages"][0]["state"], "canonical")
        self.assertTrue(preview["blocked"])
        self.dest.with_name(self.name.upper()).mkdir(parents=True)
        with self.assertRaisesRegex(ValueError, "collision"):
            self.call("install", write=True)
        self.assertEqual(len(list(self.dest.parent.iterdir())), 1)

    def test_cli_rejects_unsupported_host_and_implicit_write_flags(self):
        cli = skills.parser()
        flags = ["--target", str(self.root), "--skill", self.name]
        for args in (["install", "--host", "unknown"], ["install", "--host", "copilot", "--app"],
                     ["install", "--host", "copilot", "--target", "."],
                     ["install", "--host", "copilot", "--host", "codex"],
                     ["plan", "--host", "copilot", "--apply"],
                     ["uninstall", "--host", "copilot", "--apply", "--dry-run"]):
            with self.subTest(args=args), redirect_stderr(StringIO()), self.assertRaises(SystemExit) as error:
                cli.parse_args(args + flags)
            self.assertEqual(error.exception.code, 2)
        self.assertFalse(self.dest.exists())

    def test_ambiguous_paths_and_unsafe_package_keys(self):
        for raw in ("", "..", r"..\peer", "../peer", r"C:project", r"\\server\share", "//remote/share",
                    "skills.zip", ".", "folder*", str(self.root / "..")):
            with self.subTest(target=raw), self.assertRaises(ValueError):
                transfer.target_root(raw, personal=(raw == "."))
        for key in ("../escape", r"..\escape", "scripts/../../other", "C:/other", "assets/aux.txt"):
            self.selected[self.name] = ("0.1.0", {**self.files, key: b"invalid"})
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.call("install", write=True)
        self.assertFalse(self.dest.exists())

    def test_linked_target_is_not_followed(self):
        other = self.root / "elsewhere"
        other.mkdir()
        link = self.root / ".github"
        try:
            link.symlink_to(other, target_is_directory=True)
        except OSError as error:
            if getattr(error, "winerror", None) != 1314:
                raise
            # A directory junction exercises the Windows reparse guard without elevation.
            import _winapi
            _winapi.CreateJunction(str(other), str(link))
            self.addCleanup(link.rmdir)
        with self.assertRaisesRegex(ValueError, "linked"):
            self.call("install", write=True)
        self.assertEqual(list(other.iterdir()), [])

    def test_interrupted_update_restores_owned_copy(self):
        self.call("install", write=True)
        self.selected[self.name] = ("0.2.0", self.files)
        rename = Path.rename

        def interrupted(path, destination):
            if path.name == "new":
                raise OSError("simulated cutover failure")
            return rename(path, destination)

        with patch.object(Path, "rename", interrupted), self.assertRaisesRegex(ValueError, "cutover"):
            self.call("update", write=True)
        self.selected[self.name] = ("0.1.0", self.files)
        self.assertFalse(self.call("drift")["blocked"])

    def test_hard_link_or_untracked_neighbor_blocks_removal(self):
        self.call("install", write=True)
        neighbor = self.dest / "notes.txt"
        neighbor.write_text("keep")
        with self.assertRaisesRegex(ValueError, "Unexpected"):
            self.call("uninstall", write=True)
        self.assertEqual(neighbor.read_text(), "keep")
        neighbor.unlink()
        os.link(self.dest / "SKILL.md", self.root / "other.md")
        with self.assertRaisesRegex(ValueError, "linked"):
            self.call("uninstall", write=True)
        self.assertTrue((self.dest / "SKILL.md").exists())
