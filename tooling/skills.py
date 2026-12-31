"""Validate, find and export this library's approved skills. No network or automatic activation."""

import argparse
import json
import sys
import unittest
from collections import Counter
from datetime import date

import inventory
import transfer
from packages import (HOSTS, ROOT, SKILLS, contents, generate, guarded, hashes, read_file, read_json,
                      render, slug, validate_package, version)

CATALOG = ROOT / "catalog" / "skills.json"
PROFILES = {"web-development", "seo-and-growth", "security-and-quality", "laravel-stack",
            "marketplace", "travel-affiliate"}
RISKS = ("read-only", "local-change", "external-privileged")
CASE_FIELDS = {"id", "kind", "split", "prompt", "expected_skills", "fixtures", "expected",
               "assertions", "prohibited"}
POLICY_FIELDS = {"category", "version", "risk", "status", "owner", "targets", "requires",
                 "related", "reference_review"}


class SingleSelection(argparse.Action):
    def __call__(self, parser, namespace, values, option_string=None):
        if getattr(namespace, self.dest) is not None:
            raise argparse.ArgumentError(self, "specify exactly once")
        setattr(namespace, self.dest, values)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def text(value):
    return isinstance(value, str) and bool(value.strip())


def strings(value):
    return isinstance(value, list) and all(map(text, value)) and len(value) == len(set(value))


def policies(audit):
    data = read_json(ROOT / "catalog" / "policies.json")
    require(isinstance(data, dict) and data, "Missing package policies")
    names = set(data)
    allowed = {r["capability"] for r in audit["candidates"] if r["decision"] in inventory.GAPS}
    existing = {r["capability"].casefold() for r in audit["capabilities"]}
    groups = {r["group"] for r in audit["capabilities"]}
    require(names <= allowed and not names & existing, "Unapproved or overlapping package name")
    require({p.name for p in guarded(SKILLS).iterdir()} == names, "Policy and canonical directories differ")
    for name, rule in data.items():
        slug(name)
        require(isinstance(rule, dict) and rule.keys() == POLICY_FIELDS, f"{name}: invalid policy fields")
        slug(rule["category"])
        version(rule["version"])
        require(rule["risk"] in RISKS and rule["status"] in ("pilot", "released")
                and text(rule["owner"]), f"{name}: invalid risk, status or owner")
        day = rule["reference_review"]
        require(text(day) and date.fromisoformat(day).isoformat() == day, f"{name}: invalid review date")
        for field, choices in (("requires", groups), ("targets", HOSTS.keys()), ("related", names - {name})):
            value = rule[field]
            require(strings(value) and set(value) <= choices, f"{name}: invalid {field}")
        require(rule["targets"], f"{name}: missing targets")
    return data


def profiles(audit, rules):
    folder = guarded(ROOT / "profiles")
    require({p.name for p in folder.iterdir()} == {f"{s}.json" for s in PROFILES}, "Unexpected profile set")
    statuses = {f"cap:{r['group']}": r["verification_status"] for r in audit["capabilities"]}
    statuses.update({f"proposal:{r['original_candidate']}": r["decision"] for r in audit["candidates"]})
    statuses.update({f"skill:{k}": v["status"] for k, v in rules.items()})
    result = {}
    for name in sorted(PROFILES):
        profile = read_json(folder / f"{name}.json")
        require(isinstance(profile, dict) and set(profile) == {"name", "steps"}
                and profile["name"] == name and isinstance(profile["steps"], list)
                and profile["steps"], f"{name}: malformed profile")
        steps = []
        for row in profile["steps"]:
            require(isinstance(row, dict) and set(row) == {"use", "task"} and text(row["task"])
                    and text(row["use"]) and row["use"] in statuses, f"{name}: invalid step or dependency")
            steps.append({**row, "status": statuses[row["use"]]})
        require(strings([r["use"] for r in steps]), f"{name}: duplicate step")
        result[name] = steps
    return result


def cases(name, names, seen):
    rows = read_json(ROOT / "tests" / "evaluations" / f"{name}.json")
    require(isinstance(rows, list), f"{name}: expected a case list")
    counts = Counter()
    for case in rows:
        require(isinstance(case, dict) and case.keys() == CASE_FIELDS, f"{name}: invalid case schema")
        case_id = slug(case["id"])
        require(("id", case_id) not in seen, f"Duplicate evaluation: {case_id}")
        seen.add(("id", case_id))
        kind = case["kind"]
        require(kind in ("positive", "negative", "edge") and case["split"] in ("pilot", "holdout")
                and text(case["prompt"]) and text(case["expected"]), f"{case_id}: missing task or output")
        prompt = " ".join(case["prompt"].split()).casefold()
        require(("prompt", prompt) not in seen, f"Duplicate evaluation prompt: {case_id}")
        seen.add(("prompt", prompt))
        counts[kind] += 1
        for field in ("assertions", "prohibited", "fixtures", "expected_skills"):
            require(strings(case[field]), f"{case_id}: invalid {field}")
        require(case["assertions"] and case["prohibited"], f"{case_id}: missing criteria")
        expected = set(case["expected_skills"])
        require(expected <= names and (name in expected) == (kind != "negative"),
                f"{case_id}: invalid skill expectation")
        for fixture in case["fixtures"]:
            parts = fixture.split("/")
            require(all(p not in ("", ".", "..") and "\\" not in p and ":" not in p for p in parts),
                    f"{case_id}: invalid fixture path")
            require(read_file(ROOT / "tests" / "fixtures" / fixture), f"{case_id}: empty fixture")
    for split in ("pilot", "holdout"):
        kinds = {c["kind"] for c in rows if c["split"] == split}
        require({"positive", "negative"} <= kinds, f"{name}: {split} requires positive and negative cases")
    require(counts["positive"] >= 3 and counts["negative"] >= 2 and counts["edge"] >= 1
            and any(c["fixtures"] for c in rows if c["kind"] == "positive"),
            f"{name}: missing case coverage")
    return len(rows)


def build(only=None):
    audit = inventory.check()
    rules = policies(audit)
    flows = profiles(audit, rules)
    cases_dir = guarded(ROOT / "tests" / "evaluations")
    require({p.name for p in cases_dir.iterdir()} == {f"{s}.json" for s in rules},
            "Expected one evaluation file per approved skill")
    if only is not None:
        require(only in rules, "Unknown skill")
    records, payloads, descriptions, seen = [], {}, set(), set()
    for name in sorted(rules):
        if only and only != name:
            continue
        folder = SKILLS / name
        files = {k: v.replace(b"\r\n", b"\n") for k, v in contents(folder).items()}
        desc = validate_package(name, files)
        require(desc.casefold() not in descriptions, "Indistinguishable skill descriptions")
        descriptions.add(desc.casefold())
        active = [f for f, steps in flows.items() if any(r["use"] == "skill:" + name for r in steps)]
        records.append({"name": name, "description": desc, **rules[name],
                        "path": folder.relative_to(ROOT).as_posix(), "profiles": active,
                        "eval_case_count": cases(name, rules.keys(), seen), "sha256": hashes(files)})
        payloads[name] = files
    return records, flows, payloads


def parser():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest="command", required=True)
    catalog = commands.add_parser("catalog", help="Regenerate or verify catalog/skills.json")
    mode = catalog.add_mutually_exclusive_group(required=True)
    mode.add_argument("--write", action="store_true")
    mode.add_argument("--check", action="store_true")
    validate = commands.add_parser("validate", help="Check approved packages, cases, profiles and catalog")
    validate.add_argument("name", nargs="?")
    find = commands.add_parser("list", help="Filter catalog metadata (not an activation test)")
    find.add_argument("--search", default="")
    find.add_argument("--category")
    find.add_argument("--risk", choices=RISKS)
    find.add_argument("--profile", choices=sorted(PROFILES))
    profile = commands.add_parser("profile", help="Show manual sequence and dependency status")
    profile.add_argument("name", choices=sorted(PROFILES))
    commands.add_parser("evaluate", help="Run the local deterministic workflow tests, not a live model")
    for cmd in transfer.COMMANDS:
        help_text = {"plan": "Preview destinations and collisions", "drift": "Verify managed copies"}
        sub = commands.add_parser(cmd, allow_abbrev=False,
                                  help=help_text.get(cmd, f"{cmd.capitalize()} copies (preview unless --apply)"))
        sub.add_argument("--target", required=True, action=SingleSelection, help="Existing project root, not a skills folder")
        sub.add_argument("--host", required=True, choices=sorted(HOSTS), action=SingleSelection)
        sub.add_argument("--personal", action="store_true", help="Require the exact home directory")
        choose = sub.add_mutually_exclusive_group(required=True)
        choose.add_argument("--skill", action="append", help="Approved name; may be repeated")
        choose.add_argument("--profile", choices=sorted(PROFILES), action=SingleSelection)
        flags = sub.add_mutually_exclusive_group()
        flags.add_argument("--dry-run", action="store_true", help="Preview only (default)")
        if cmd not in {"plan", "drift"}:
            flags.add_argument("--apply", action="store_true", help="Approve exactly this local operation")
    return cli


def run(args):
    cmd = args.command
    only = args.name if cmd == "validate" else None
    records, flows, files = build(only)
    if cmd == "catalog" and args.write:
        generate(CATALOG, records)
    if only:
        stored = read_json(CATALOG)
        require(isinstance(stored, list) and all(isinstance(r, dict) for r in stored)
                and [r for r in stored if r.get("name") == only] == records, "Named catalog entry drift")
    else:
        require(read_file(CATALOG) == render(records), "Catalog drift; review and run catalog --write")
    if cmd in {"validate", "catalog"}:
        return {"checked": [r["name"] for r in records], "profiles": len(flows),
                "case_definitions": sum(r["eval_case_count"] for r in records)}, 0
    if cmd == "list":
        return [r for r in records if (not args.profile or args.profile in r["profiles"])
                and (not args.category or args.category == r["category"])
                and (not args.risk or args.risk == r["risk"])
                and args.search.casefold() in (r["name"] + " " + r["description"]).casefold()], 0
    if cmd == "profile":
        return flows[args.name], 0
    if cmd == "evaluate":
        suite = unittest.defaultTestLoader.discover(str(ROOT / "tests"), pattern="test_workflows.py")
        require(suite.countTestCases(), "No deterministic evaluations discovered")
        result = unittest.TextTestRunner().run(suite)
        return {"deterministic_tests": result.testsRun, "passed": result.wasSuccessful(),
                "model_evaluation": "NOT RUN", "activation": "NOT RUN"}, int(not result.wasSuccessful())
    requested = args.skill or [r["name"] for r in records if args.profile in r["profiles"]]
    require(strings(requested) and set(requested) <= files.keys(), "Unknown or duplicate skill")
    if not requested:
        transfer.target_root(args.target, args.personal)
        require(cmd == "plan", "Manual profile only; no owned packages to manage")
        return {"dry_run": True, "blocked": False, "changes_applied": 0,
                "packages": [], "reason": "Manual profile only; no owned packages"}, 0
    selection = {}
    for row in records:
        if row["name"] in requested:
            require(args.host in row["targets"], "Unsupported host for selected package")
            selection[row["name"]] = row["version"], files[row["name"]]
    result = transfer.transfer(cmd, args.target, args.host, selection, personal=args.personal,
                               write=getattr(args, "apply", False))
    return result, int(result["blocked"])


if __name__ == "__main__":
    cli = parser()
    try:
        report, code = run(cli.parse_args())
        print(json.dumps(report, indent=2))
        sys.exit(code)
    except (OSError, ValueError, SyntaxError, RecursionError) as error:
        cli.error(str(error))
