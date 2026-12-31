"""Summarize a local capture ledger by distinct answer, not source link."""

import argparse
import csv
import json
import re
import stat
from datetime import date
from math import fsum
from pathlib import Path
from urllib.parse import urlsplit

FIELDS = "run_id engine market date prompt_id status mention linked_url evidence".split()
COHORT = ("engine", "market", "date")
ASSESSED = ("cited", "mention_only", "neither")
EXCLUDED = ("failed", "partial", "missing_evidence", "unknown_mention")


def hostname(text):
    if not text.isascii():
        raise ValueError("Use an ASCII hostname before matching")
    host = text.lower().removesuffix(".")
    if (len(host) > 253 or "." not in host or any(
        not re.fullmatch("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
        for label in host.split(".")
    )):
        raise ValueError("Expected one ASCII hostname, without scheme, path or port")
    return host


def linked_host(value, record):
    if not value:
        return None
    try:
        if len(value) <= 4096 and not re.search(r"[\s\\\x00-\x1f]", value):
            url = urlsplit(value)
            # Validate the original authority before url.hostname can lowercase it.
            if (url.scheme in {"http", "https"} and re.fullmatch(r"[A-Za-z0-9.-]+(?::[0-9]+)?", url.netloc)
                    and url.port != 0):
                return hostname(url.hostname)
    except ValueError as error:
        raise ValueError(f"Invalid source URL at record {record}") from error
    raise ValueError(f"Invalid source URL at record {record}")


def classify(row, linked):
    if row["status"] != "complete":
        return row["status"]
    if not row["evidence"]:
        return "missing_evidence"
    if row["mention"] == "unknown":
        return "unknown_mention"
    if linked:
        return "cited"
    return "mention_only" if row["mention"] == "yes" else "neither"


def read_runs(path, host):
    if str(path).startswith(("\\\\", "//")) or ".." in path.parts or (path.anchor and not path.is_absolute()):
        raise ValueError("Use an explicit local path without traversal")
    path = path.absolute()
    for part in (*reversed(path.parents), path):
        info = part.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("Refusing linked input path")
    if not stat.S_ISREG(info.st_mode) or info.st_nlink > 1 or info.st_size > 16 * 1024 * 1024:
        raise ValueError("Expected a regular local CSV up to 16 MiB")
    runs, captures = {}, {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream, strict=True)
        if reader.fieldnames != FIELDS:
            raise ValueError("Use the exact capture ledger v1 header")
        for number, row in enumerate(reader, 1):
            if number > 50000 or None in row or None in row.values():
                raise ValueError(f"Invalid field count or row limit at record {number}")
            if (not all(re.fullmatch(r"[A-Za-z0-9._-]{1,64}", row[k])
                        for k in ("run_id", "prompt_id", "engine"))
                    or not re.fullmatch(r"[A-Za-z0-9._-]{0,64}", row["evidence"])
                    or not re.fullmatch("[A-Z]{2}", row["market"]) or row["market"] in {"UK", "ZZ"}
                    or row["status"] not in {"complete", "partial", "failed"}
                    or row["mention"] not in {"yes", "no", "unknown"}
                    or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", row["date"])):
                raise ValueError(f"Invalid observation at record {number}")
            date.fromisoformat(row["date"])
            linked = linked_host(row.pop("linked_url"), number) == host
            key = row["run_id"]
            if key in runs:
                first, found, _ = runs[key]
                if first != row:
                    raise ValueError(f"Conflicting labels for repeated run at record {number}")
                if found or not linked:
                    continue
            elif row["evidence"]:
                original = captures.setdefault(row["evidence"], number)
                if original != number:
                    raise ValueError(f"Reused evidence across runs at records {original} and {number}")
            runs[key] = (row, linked, number)
    if not runs:
        raise ValueError("No observations; absence of a capture is not a negative")
    return runs


def equal_weight(counts):
    if not counts:
        return None
    return 100 * fsum(cited / assessed for cited, assessed in counts.values()) / len(counts)


def cohort(key, runs):
    group = {**dict(zip(COHORT, key)), "sample_records": {}, **dict.fromkeys(ASSESSED + EXCLUDED, 0)}
    observed, counts = set(), {}
    for row, linked, number in runs:
        outcome = classify(row, linked)
        group[outcome] += 1
        examples = group["sample_records"].setdefault(outcome, [])
        if len(examples) < 3:
            examples.append(number)
        prompt = row["prompt_id"]
        observed.add(prompt)
        if outcome in ASSESSED:
            cited, assessed = counts.get(prompt, (0, 0))
            counts[prompt] = (cited + int(outcome == "cited"), assessed + 1)
    total = sum(group[k] for k in ASSESSED)
    group["attempted"] = len(runs)
    group["assessed"] = total
    group["excluded"] = sum(group[k] for k in EXCLUDED)
    group["assessment_pct"] = round(100 * total / len(runs), 4)
    group["citation_pct"] = round(100 * group["cited"] / total, 4) if total else None
    group["prompts"] = {
        "observed": len(observed), "assessed": len(counts),
        "cited": sum(c > 0 for c, _ in counts.values()),
        "repeated": sum(n > 1 for _, n in counts.values()),
        "mixed_citation": sum(0 < c < n for c, n in counts.values()),
        "largest_share_pct": round(100 * max(n for _, n in counts.values()) / total, 4) if total else None,
        "equal_weight_citation_pct": round(equal_weight(counts), 4) if counts else None,
    }
    return group, counts


def comparison(prompts, selectors):
    left, right = (tuple(s.split(":")) for s in selectors)
    if left not in prompts or right not in prompts:
        raise ValueError("Select two observed engine:market:YYYY-MM-DD cohorts")
    changed = [field for field, a, b in zip(COHORT, left, right) if a != b]
    if len(changed) != 1:
        raise ValueError("Compared cohorts must differ in exactly one of engine, market or date")
    a, b = prompts[left], prompts[right]
    shared = a.keys() & b.keys()
    result = {"dimension": changed[0], "shared_prompts": len(shared),
              "unequal_repeats": sum(a[p][1] != b[p][1] for p in shared)}
    rates = []
    for side, key in (("left", left), ("right", right)):
        matched = {p: prompts[key][p] for p in shared}
        rate = equal_weight(matched)
        rates.append(rate)
        result[side] = {
            **dict(zip(COHORT, key)), "unmatched_prompts": len(prompts[key]) - len(shared),
            "assessed": sum(n for _, n in matched.values()), "cited": sum(c for c, _ in matched.values()),
            "equal_weight_citation_pct": round(rate, 4) if shared else None,
        }
    result["delta_pp"] = round(rates[1] - rates[0], 4) if shared else None
    return result


def summarize(runs, compare=None):
    batches = {}
    for entry in runs.values():
        key = tuple(entry[0][field] for field in COHORT)
        batches.setdefault(key, []).append(entry)
        if len(batches) > 500:
            raise ValueError("Too many cohorts; split the export by design")
    groups, prompts = [], {}
    for key in sorted(batches):
        group, prompts[key] = cohort(key, batches[key])
        groups.append(group)
    report = {"runs": len(runs), "basis": "supplied_labels_only", "groups": groups}
    if compare:
        report["comparison"] = comparison(prompts, compare)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ledger", type=Path)
    parser.add_argument("--host", required=True, help="Exact authorized target hostname")
    parser.add_argument("--compare", nargs=2, metavar=("LEFT", "RIGHT"),
                        help="Two engine:market:YYYY-MM-DD groups differing on one dimension")
    args = parser.parse_args()
    try:
        runs = read_runs(args.ledger, hostname(args.host))
        print(json.dumps(summarize(runs, args.compare), sort_keys=True))
    except (OSError, ValueError, csv.Error) as error:
        parser.error(str(error))
