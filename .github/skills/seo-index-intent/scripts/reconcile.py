"""Reconcile one local URL inventory. No network requests."""

import argparse
import csv
import json
import re
import stat
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit

FIELDS = "url template intent status robots noindex canonical redirect sitemap inlinks inspection".split()
OPTIONAL = ("expected_target", "google_canonical")
TEMPORARY = {"302", "303", "307"}
REDIRECTS = {"301", "308"} | TEMPORARY
FLAGS = {"yes", "no", "unknown"}


def valid_url(value):
    if re.search(r"[\s#\\\x00-\x1f]", value) or len(value) > 4096:
        return False
    try:
        parsed = urlsplit(value)
        return (parsed.scheme in {"http", "https"} and bool(parsed.hostname)
                and parsed.username is None and parsed.port != 0)
    except ValueError:
        return False


def load(path):
    if str(path).startswith(("\\\\", "//")) or ".." in path.parts or (path.anchor and not path.is_absolute()):
        raise ValueError("Use an explicit local path without traversal")
    path = path.absolute()
    for part in (*reversed(path.parents), path):
        info = part.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("Refusing linked input path")
    if not stat.S_ISREG(info.st_mode) or info.st_nlink > 1 or info.st_size > 16 * 1024 * 1024:
        raise ValueError("Expected a regular local inventory up to 16 MiB")
    pages = {}
    templates = set()
    with path.open(encoding="utf-8-sig", newline="") as file:
        reader = csv.DictReader(file, strict=True)
        header = reader.fieldnames or []
        if header != FIELDS + [key for key in OPTIONAL if key in header]:
            raise ValueError("Use the inventory header, optionally followed by expected_target and/or google_canonical")
        for number, row in enumerate(reader, 1):
            if number > 50000 or None in row or None in row.values():
                raise ValueError(f"Invalid field count or row limit at record {number}")
            for key in OPTIONAL:
                row.setdefault(key, "")
            if not valid_url(row["url"]) or any(
                row[k] and not valid_url(row[k]) for k in ("redirect", "canonical", *OPTIONAL)
            ):
                raise ValueError(f"Invalid URL at record {number}")
            if row["expected_target"] and (row["intent"] not in {"redirect", "consolidate"}
                                           or row["expected_target"] == row["url"]):
                raise ValueError(f"Expected target must be a different URL for redirect or consolidate at record {number}")
            if row["url"] in pages:
                raise ValueError(f"Duplicate URL at record {number}")
            templates.add(row["template"])
            if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", row["template"]) or len(templates) > 500:
                raise ValueError(f"Invalid template or template limit at record {number}")
            if (row["intent"] not in {"index", "redirect", "consolidate", "exclude", "unknown"}
                    or not re.fullmatch(r"[1-5][0-9]{2}|unknown", row["status"])
                    or (row["redirect"] and row["status"] not in REDIRECTS)
                    or row["robots"] not in {"allow", "block", "unknown"}
                    or row["noindex"] not in FLAGS or row["sitemap"] not in FLAGS
                    or not re.fullmatch(r"[0-9]{0,12}", row["inlinks"])
                    or row["inspection"] not in {"indexed", "not_indexed", "unknown"}):
                raise ValueError(f"Invalid inventory signal at record {number}")
            row["record"] = number
            pages[row["url"]] = row
    if not pages:
        raise ValueError("Empty inventory")
    return pages


def edge(row):
    if row["status"] in REDIRECTS:
        return row["redirect"]
    if row["status"] == "200" and row["canonical"] != row["url"]:
        return row["canonical"]
    return ""


def mapping(row):
    # A self-canonical is an observed contradiction, never an edge to traverse.
    if row["intent"] == "redirect":
        observed = row["redirect"]
    else:
        observed = row["canonical"] if row["status"] == "200" else ""
    if not observed:
        return "unobserved", ""
    return ("matched" if observed == row["expected_target"] else "mismatched"), observed


def trace(row, pages):
    seen = {row["url"]}
    for hop in range(10):
        url = edge(row)
        if not url:
            return
        if hop == 0:
            source, destination = urlsplit(row["url"]), urlsplit(url)
            direct = pages.get(url, {}).get("record")
            if source.hostname != destination.hostname:
                yield "review", "cross_host_target", direct
            if source.scheme == "https" and destination.scheme == "http":
                yield "review", "https_downgrade", direct
        if url not in pages:
            yield "review", "target_unobserved", None
            return
        row = pages[url]
        target = row["record"]
        if url in seen:
            yield "conflict", "target_loop", target
            return
        seen.add(url)
        if hop == 0 and edge(row):
            yield "review", "target_chain", target
        if (row["robots"] == "block" or row["intent"] == "exclude"
                or row["status"] not in REDIRECTS | {"200", "304", "unknown"}
                or (row["status"] == "200" and row["noindex"] == "yes")):
            yield "conflict", "target_conflict", target
            return
        if not edge(row):
            if row["intent"] == "index" and row["inspection"] == "not_indexed":
                yield "review", "target_inspection_mismatch", target
            if (row["status"] != "200" or row["noindex"] != "no"
                    or row["robots"] != "allow" or row["intent"] != "index"
                    or row["google_canonical"] not in ("", url)):
                yield "review", "target_uncertain", target
            return
    yield "review", "trace_limit", target


def signals(row):
    intent, status = row["intent"], row["status"]
    blocked = row["robots"] == "block"
    noindex = status == "200" and row["noindex"] == "yes"
    if intent == "unknown":
        yield "review", "intent_unknown"
    if status == "304":
        yield "review", "conditional_response"
    if status in TEMPORARY:
        yield "review", "temporary_redirect"
    if "unknown" in (status, row["robots"]) or (status == "200" and row["noindex"] == "unknown"):
        yield "review", "incomplete_signals"
    if blocked and noindex:
        yield "review", "noindex_hidden"
    if intent in {"index", "consolidate"}:
        if status not in {"200", "304", "unknown"}:
            yield "conflict", "unexpected_response"
        if blocked:
            yield "conflict", "crawl_blocked"
        if noindex and not blocked:
            yield "conflict", "noindex_present"
    if intent == "consolidate":
        if status != "200" or not row["canonical"]:
            yield "review", "consolidation_unverified"
        elif row["canonical"] == row["url"]:
            yield "conflict", "self_canonical"
    if intent == "index":
        if status == "200" and edge(row):
            yield "conflict", "canonical_away"
        if row["inspection"] == "not_indexed":
            yield "conflict", "inspection_mismatch"
        if row["inlinks"] and int(row["inlinks"]) == 0:
            yield "review", "no_known_inlinks"
        if row["sitemap"] == "no":
            yield "review", "outside_sitemap"
    if intent == "redirect":
        if status not in REDIRECTS and status not in {"304", "unknown"}:
            yield "conflict", "redirect_expected"
        if blocked:
            yield "conflict", "redirect_blocked"
    if status in REDIRECTS and not row["redirect"]:
        yield "review", "redirect_unobserved"
    if intent == "exclude":
        if row["inspection"] == "indexed":
            yield "conflict", "exclusion_mismatch"
        if blocked or (status not in {"404", "410"} and not (noindex and row["robots"] == "allow")):
            yield "review", "exclusion_unverified"
    if row["sitemap"] == "yes" and (
        intent in {"exclude", "consolidate", "redirect"} or blocked or noindex
        or status not in {"200", "304", "unknown"} or edge(row)
    ):
        yield "review", "sitemap_conflict"


def reconcile(pages):
    templates, groups, blockers = {}, {}, {}
    mapped = Counter(matched=0, mismatched=0, unobserved=0)
    for row in pages.values():
        label = row["template"]
        counts = templates.setdefault(label, Counter(conflict=0, review=0, no_observed_conflict=0))
        issues = [(level, code, None) for level, code in signals(row)]
        expected = row["expected_target"]
        if expected:
            result, observed = mapping(row)
            mapped[result] += 1
            if result == "mismatched":
                issues.append(("conflict", "expected_target_mismatch", pages.get(observed, {}).get("record")))
        selected = row["google_canonical"]
        preferred = row["url"] if row["intent"] == "index" else expected
        declared = row["canonical"] if row["status"] == "200" else ""
        if selected and ((preferred and selected != preferred) or (declared and selected != declared)):
            issues.append(("review", "selected_canonical_mismatch", pages.get(selected, {}).get("record")))
        issues.extend(trace(row, pages))
        levels = {level for level, _, _ in issues}
        counts["conflict" if "conflict" in levels else "review" if levels else "no_observed_conflict"] += 1
        for level, code, target in issues:
            group = groups.setdefault((label, level, code), {
                "template": label, "level": level, "code": code, "count": 0, "examples": [],
            })
            group["count"] += 1
            if len(group["examples"]) < 3:
                example = {"record": row["record"], "target_record": target}
                if code == "expected_target_mismatch":
                    example["expected_record"] = pages.get(expected, {}).get("record")
                group["examples"].append(example)
            if code == "target_conflict":
                # The trace stops at the first blocker, so each source contributes once.
                blocker = blockers.setdefault(target, {"target_record": target, "affected_sources": 0,
                                                       "sample_sources": []})
                blocker["affected_sources"] += 1
                if len(blocker["sample_sources"]) < 3:
                    blocker["sample_sources"].append(row["record"])
    ranked = sorted(blockers.values(), key=lambda b: (-b["affected_sources"], b["target_record"]))
    return {"records": len(pages), "templates": templates,
            "inspection_known": sum(r["inspection"] != "unknown" for r in pages.values()),
            "coverage": {"intent": Counter(r["intent"] for r in pages.values()), "expected_target": mapped,
                         "google_canonical_known": sum(bool(r["google_canonical"]) for r in pages.values())},
            "target_blockers": {"distinct_targets": len(ranked), "top": ranked[:10]},
            "findings": [groups[k] for k in sorted(groups)]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inventory", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps(reconcile(load(args.inventory)), sort_keys=True))
    except (OSError, ValueError, csv.Error) as error:
        parser.error(str(error))
