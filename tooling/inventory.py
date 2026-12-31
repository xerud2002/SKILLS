"""Render the reviewed overlap tables. Never probe the invoking user's machine."""

import argparse
import re
from datetime import date

from packages import ROOT, generate, read_file, render, slug

AUDIT = ROOT / "docs" / "CAPABILITY_OVERLAP_AUDIT.md"
MASTER = ROOT / "VS_Code_AI_Skills_Master_Prompt_v2.md"
OUTPUT = ROOT / "catalog" / "capability-inventory.json"
DECISIONS = {
    "REUSE_NATIVE", "REUSE_UPSTREAM", "PROJECT_INSTRUCTIONS", "COMPOSITE_PROFILE",
    "EXTEND_GAP", "CREATE_GAP", "DEFER_UNKNOWN",
}
GAPS = {"EXTEND_GAP", "CREATE_GAP"}


def table(document, heading, columns):
    section = document.split(f"\n## {heading}\n", 1)
    if len(section) != 2:
        raise ValueError(f"Missing audit section: {heading}")
    rows = [line for line in section[1].split("\n## ")[0].splitlines() if line.startswith("|")]
    if not rows or rows[0] != f"| {columns} |":
        raise ValueError(f"Invalid headings: {heading}")
    for row in rows[2:]:
        cells = [item.strip() for item in row.strip("|").split("|")]
        if len(cells) != len(columns.split(" | ")) or not all(cells):
            raise ValueError(f"Invalid row in {heading}: {cells[0]}")
        yield cells


def snapshot():
    doc = read_file(AUDIT).decode("utf-8").replace("\r\n", "\n")
    context = dict(re.findall(r"^(Review date|Host|Version|Profile|Owner): (.+)$", doc, re.M))
    if len(context) != 5:
        raise ValueError("Incomplete audit context")
    common = {k.lower().replace(" ", "_"): v for k, v in context.items()}
    date.fromisoformat(common["review_date"])
    register = {}
    capabilities = []
    for key, kind, publisher, location, status, coverage, limit, evidence, items in table(
        doc, "Capability register",
        "Key | Type | Publisher | Location | Verification | Coverage | Limit | Evidence | Items",
    ):
        if key in register:
            raise ValueError(f"Duplicate capability group: {key}")
        register[key] = items.split(", ")
        if len(set(register[key])) != len(register[key]):
            raise ValueError(f"Duplicate item in {key}")
        for item in register[key]:
            name, _, version = item.partition("@")
            capabilities.append({
                **common, "group": key, "capability": name, "original_candidate": None,
                "source": location, "publisher": name.split(".")[0] if version else publisher,
                "source_version": version or None, "type": kind, "location": location,
                "verification_status": status, "supported_scope": coverage,
                "evidence_reference": evidence, "workflow_coverage": coverage,
                "uncovered_gap": limit, "reason": limit,
                "decision": "REUSE_NATIVE" if status in {"LOADED", "TESTED", "RUNNING"}
                            else "DEFER_UNKNOWN",
                "baseline_test": evidence if status == "TESTED" else "Inventory only; execution NOT RUN",
            })
    candidates = []
    for original, target, decision, basis, coverage, reason, test in table(
        doc, "Candidate matrix",
        "Original | Target | Decision | Basis | Reuse | Remaining gap and decision reason | Baseline",
    ):
        keys = basis.split()
        if not set(keys) <= register.keys() or decision not in DECISIONS:
            raise ValueError(f"Invalid basis or decision: {original}")
        gap = decision in GAPS
        if gap:
            slug(target)
            if any(r["capability"].casefold() == target for r in capabilities):
                raise ValueError(f"Existing capability name: {target}")
            if not re.fullmatch(r"B[1-9][0-9]*", test) or f"**{test}." not in doc:
                raise ValueError(f"No measured baseline: {original}")
        kind = {"PROJECT_INSTRUCTIONS": "project instruction",
                "REUSE_UPSTREAM": "available upstream skill",
                "REUSE_NATIVE": "native tool", "COMPOSITE_PROFILE": "project instruction"}
        candidates.append({
            **common, "capability": target, "original_candidate": original,
            "type": kind.get(decision, "custom skill"), "basis": keys,
            "source": MASTER.name + " section 6", "publisher": common["owner"],
            "location": "docs/CAPABILITY_OVERLAP_AUDIT.md#candidate-matrix",
            "verification_status": "UNKNOWN" if decision == "DEFER_UNKNOWN" else
                                   "GAP_TESTED" if gap else "ROUTED",
            "supported_scope": target if gap else coverage, "evidence_reference": basis,
            "workflow_coverage": coverage, "uncovered_gap": reason, "decision": decision,
            "reason": reason, "baseline_test": test,
        })
    section = read_file(MASTER).decode("utf-8-sig").split("### 6.1 ")[-1].split("### 6.4 ")[0]
    originals = re.findall(r"^\| ([a-z0-9-]+) \|", section, re.M)
    if len(set(originals)) != 40 or originals != [r["original_candidate"] for r in candidates]:
        raise ValueError("Expected the 40 distinct master proposals in section 6 order")
    return {"schema_version": 1, "capabilities": capabilities, "candidates": candidates}


def check():
    data = snapshot()
    if read_file(OUTPUT) != render(data):
        raise ValueError("Inventory drift: review the audit, then run inventory.py --write")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true", help="Check proposal coverage and exact output")
    mode.add_argument("--write", action="store_true", help="Regenerate the JSON inventory")
    args = parser.parse_args()
    try:
        if args.write:
            data = snapshot()
            generate(OUTPUT, data)
        else:
            data = check()
    except (OSError, ValueError) as error:
        parser.error(str(error))
    print(f"{len(data['candidates'])} proposals, {len(data['capabilities'])} capability records")


if __name__ == "__main__":
    main()
