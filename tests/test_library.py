import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tooling"))
import inventory
import packages
import skills


class PackageGates(unittest.TestCase):
    def test_frontmatter_rejects_ambiguous_or_malformed_scalars(self):
        valid = '---\nname: small-test\ndescription: "Inspect a local file: use for sample input."\n---\n# Check\n1. Inspect'
        for header in (
            valid.replace("name:", "name: small-test\nname:"),
            valid.replace("description:", "allowed-tools: shell\ndescription:"),
            valid.replace("small-test", "small--test"),
            valid.replace("small-test", "other"),
            valid.replace("description:", "description: !tag"),
            valid.replace("description:", "description: &alias"),
            valid.replace('"Inspect', '""\nextra: "Inspect'),
            valid.replace("Inspect a local file: use for sample input.", "a" * 1025),
            valid.replace("Inspect a local file: use for sample input.", "  "),
            "\ufeff" + valid,
            valid.replace("\n---\n#", "\n#"),
        ):
            with self.subTest(header=header[:60]), self.assertRaises(ValueError):
                packages.metadata(header, "small-test")

    def test_local_links_syntax_and_sensitive_content_fail_closed(self):
        base = b'---\nname: test\ndescription: "Review local input."\n---\n# Test\n1. See [tool](./scripts/check.py).'
        for target in (b"../file", b"./scripts/missing.py", b"C:\\temp", b"//share", b"file:///remote"):
            with self.subTest(target=target), self.assertRaises(ValueError):
                packages.validate_package("test", {"SKILL.md": base.replace(b"./scripts/check.py", target)})
        for code, error in ((b"print(", SyntaxError), (b"exec('x')", ValueError),
                            (b"# " + b"ghp_" + b"X" * 30, ValueError)):
            with self.subTest(error=error), self.assertRaises(error):
                packages.validate_package("test", {"SKILL.md": base, "scripts/check.py": code})
        with self.assertRaisesRegex(ValueError, "reference all resources"):
            packages.validate_package("test", {"SKILL.md": base, "scripts/check.py": b"print(1)",
                                               "assets/extra.txt": b"uncited"})

    def test_policy_cannot_bypass_gap_or_target_checks(self):
        audit = inventory.check()
        rules = skills.policies(audit)
        unknown = {**rules, "code-review": rules["seo-index-intent"]}
        with patch.object(skills, "read_json", return_value=unknown), self.assertRaisesRegex(ValueError, "overlapping"):
            skills.policies(audit)
        for field, value in (("targets", ["other"]), ("version", "0.01.0"), ("requires", ["missing"]),
                             ("risk", "unrestricted"), ("related", ["seo-index-intent"])):
            invalid = {**rules, "seo-index-intent": {**rules["seo-index-intent"], field: value}}
            with self.subTest(field=field), patch.object(skills, "read_json", return_value=invalid), \
                    self.assertRaises(ValueError):
                skills.policies(audit)

    def test_cases_reject_bad_routing_paths_and_repeated_ids(self):
        name = "gsc-export-comparison"
        rows = packages.read_json(packages.ROOT / "tests" / "evaluations" / f"{name}.json")
        for field, value in (("fixtures", ["../other"]), ("id", rows[1]["id"]), ("expected_skills", [])):
            invalid = [{**rows[0], field: value}, *rows[1:]]
            with self.subTest(field=field), patch.object(skills, "read_json", return_value=invalid), \
                    self.assertRaises(ValueError):
                skills.cases(name, {name, "seo-index-intent"}, set())

    def test_cases_reject_prompt_reuse_within_and_across_packages(self):
        folder = packages.ROOT / "tests" / "evaluations"
        real = skills.read_json
        for source in ("gsc-export-comparison", "ai-citation-evidence"):
            pilot = next(c for c in real(folder / f"{source}.json") if c["split"] == "pilot")

            def reuse(path):
                data = real(path)
                if path == folder / "gsc-export-comparison.json":
                    held = next(c for c in data if c["split"] == "holdout")
                    held["prompt"] = "\n  ".join(pilot["prompt"].upper().split())
                return data

            with self.subTest(source=source), patch.object(skills, "read_json", reuse), \
                    self.assertRaisesRegex(ValueError, "Duplicate evaluation prompt"):
                skills.build()

    def test_cases_require_real_pilot_and_holdout_routes(self):
        name = "gsc-export-comparison"
        rows = packages.read_json(packages.ROOT / "tests" / "evaluations" / f"{name}.json")
        for split, kind in (("pilot", "negative"), ("pilot", "positive"), ("holdout", "negative"),
                            ("holdout", "positive"), ("holdout", "all")):
            invalid = [{**r, "split": split} if kind in ("all", r["kind"]) else r for r in rows]
            with self.subTest(split=split, kind=kind), patch.object(skills, "read_json", return_value=invalid), \
                    self.assertRaisesRegex(ValueError, "positive and negative"):
                skills.cases(name, {name, "seo-index-intent"}, set())
        no_inputs = [{**r, "fixtures": []} if r["kind"] == "positive" else r for r in rows]
        with patch.object(skills, "read_json", return_value=no_inputs), self.assertRaisesRegex(ValueError, "coverage"):
            skills.cases(name, {name, "seo-index-intent"}, set())

    def test_profile_cannot_introduce_an_unknown_dependency(self):
        audit = inventory.check()
        rules = skills.policies(audit)
        real = skills.read_json

        def altered(path):
            profile = real(path)
            profile["steps"][0]["use"] = "skill:missing"
            return profile

        with patch.object(skills, "read_json", altered), self.assertRaisesRegex(ValueError, "dependency"):
            skills.profiles(audit, rules)

    def test_catalog_and_inventory_are_reproducible(self):
        records, _, _ = skills.build()
        self.assertEqual(packages.render(records), skills.CATALOG.read_bytes())
        overlay = {r["capability"] for r in inventory.check()["candidates"] if r["decision"] in inventory.GAPS}
        self.assertTrue({r["name"] for r in records} <= overlay)
        with patch.object(skills, "CATALOG", packages.ROOT / "catalog" / "policies.json"), \
                self.assertRaisesRegex(ValueError, "Catalog drift"):
            skills.run(skills.parser().parse_args(["validate"]))

    def test_filtered_list_and_manual_profiles(self):
        cli = skills.parser()
        result, code = skills.run(cli.parse_args([
            "list", "--search", "ctr", "--category", "search-analytics",
            "--risk", "read-only", "--profile", "seo-and-growth",
        ]))
        self.assertEqual(code, 0)
        self.assertEqual([r["name"] for r in result], ["gsc-export-comparison"])
        result, _ = skills.run(cli.parse_args(["profile", "laravel-stack"]))
        self.assertTrue(any(s["status"] == "DEFER_UNKNOWN" for s in result))
        self.assertFalse(any(s["use"].startswith("skill:") for s in result))

    def test_documentation_links_stay_in_the_library_and_resolve(self):
        root = packages.ROOT
        guides = [root / "README.md", root / "AGENTS.md", *(root / "docs").glob("*.md"),
                  *(root / "templates").glob("*.md")]
        for source in guides:
            for link in packages.LINK.findall(source.read_text(encoding="utf-8")):
                if link.startswith("https://"):
                    continue
                with self.subTest(guide=source.name, link=link):
                    path, _, anchor = link.partition("#")
                    dest = (source.parent / path).resolve() if path else source
                    self.assertTrue(dest.is_relative_to(root) and dest.exists())
                    if anchor:
                        headings = [line.lstrip("# ").lower().replace(" ", "-")
                                    for line in dest.read_text(encoding="utf-8").splitlines() if line.startswith("#")]
                        self.assertIn(anchor, headings)
