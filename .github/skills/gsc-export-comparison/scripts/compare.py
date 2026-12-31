"""Compare observed Search Analytics counts, never treating a missing key as a zero."""

import argparse
import csv
import json
import re
import stat
from datetime import date
from decimal import Decimal
from pathlib import Path

DIMENSIONS = ("query", "page", "country", "device")
METRICS = ("clicks", "impressions")
FIELDS = {"property", "type", "scope", "aggregation", "filters", "timezone", "state", "start", "end"}
OPTIONAL = {"row_limit", "control_totals"}


def local(path, maximum):
    if str(path).startswith(("\\\\", "//")) or ".." in path.parts or (path.anchor and not path.is_absolute()):
        raise ValueError("Use an explicit local path without traversal")
    path = path.absolute()
    for part in (*reversed(path.parents), path):
        info = part.lstat()
        if stat.S_ISLNK(info.st_mode) or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
            raise ValueError("Refusing linked input path")
    if not stat.S_ISREG(info.st_mode) or info.st_nlink > 1 or info.st_size > maximum:
        raise ValueError(f"Expected a regular local file up to {maximum} bytes")
    return path


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate metadata field")
    return obj


def windows(path):
    data = json.loads(local(path, 32768).read_text(encoding="utf-8-sig"), object_pairs_hook=unique)
    if not isinstance(data, dict) or set(data) != {"prior", "current"}:
        raise ValueError("Supply prior and current window receipts")
    dates = []
    for name in ("prior", "current"):
        row = data[name]
        if (not isinstance(row, dict) or set(row) - OPTIONAL != FIELDS
                or not all(isinstance(row[k], str) and row[k].strip() for k in FIELDS - {"filters"})
                or not isinstance(row["filters"], dict)
                or not all(k.strip() and isinstance(v, str) and v.strip() for k, v in row["filters"].items())):
            raise ValueError(f"Invalid {name} metadata fields")
        if (row["state"] != "final" or row["timezone"] != "PT"
                or row["aggregation"] not in {"byPage", "byProperty"}
                or row["type"] not in {"web", "image", "video", "news", "googleNews", "discover", "webMultimodal"}
                or row["scope"] not in {"overall", "generativeAi"}):
            raise ValueError(f"Unsupported {name} receipt; require final PT data and explicit grouping")
        if not all(re.fullmatch(r"\d{4}-\d\d-\d\d", row[k]) for k in ("start", "end")):
            raise ValueError(f"Use YYYY-MM-DD dates for {name}")
        start, end = date.fromisoformat(row["start"]), date.fromisoformat(row["end"])
        if end < start:
            raise ValueError(f"Reversed dates for {name}")
        if row["scope"] == "generativeAi" and (
            row["type"] not in {"web", "webMultimodal", "discover"} or start < date(2026, 5, 18)
        ):
            raise ValueError("Unsupported generative feature type or period in v1")
        dates.append((start, end))
    for field in sorted(FIELDS - {"start", "end"}):
        if data["prior"][field] != data["current"][field]:
            raise ValueError(f"Different {field} across windows")
    (start, end), (later, last) = dates
    days = (end - start).days + 1
    if later <= end or last - later != end - start:
        raise ValueError("Require ordered non-overlapping windows of equal length")
    if days % 7 and later.weekday() != start.weekday():
        raise ValueError("Unequal weekday mix; supply matched days or full weeks")
    return data


def check_grain(settings, dimensions):
    fields = set(dimensions) | {k.strip().casefold() for k in settings["filters"]}
    surface = settings["type"]
    if settings["aggregation"] == "byProperty" and (
        "page" in fields or surface in {"discover", "googleNews"}
    ):
        raise ValueError("Page grouping/filtering, Discover and Google News require byPage aggregation")
    if "query" in fields and (
        settings["scope"] == "generativeAi" or surface in {"discover", "googleNews", "webMultimodal"}
    ):
        raise ValueError("Unsupported query grouping or filter for this surface or scope")


def read_counts(path):
    items = {}
    with local(path, 16 * 1024 * 1024).open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, strict=True)
        aliases = {"top queries": "query", "top pages": "page"}
        fields = [x.strip().lower() for x in next(reader, [])]
        fields = [aliases.get(x, x) for x in fields]
        dimensions = tuple(d for d in DIMENSIONS if d in fields)
        if (not dimensions or len(set(fields)) != len(fields) or not set(METRICS) <= set(fields)
                or set(fields) - set(DIMENSIONS + METRICS + ("ctr", "position"))):
            raise ValueError("Need unique supported dimensions, Clicks and Impressions")
        for number, values in enumerate(reader, 1):
            if number > 50000 or len(values) != len(fields):
                raise ValueError(f"Wrong width or row limit at record {number}")
            row = dict(zip(fields, values))
            for field in ("country", "device"):
                if field in row:
                    if not row[field].isascii():
                        raise ValueError(f"Expected ASCII {field} at record {number}")
                    row[field] = row[field].upper()
            key = tuple(row[d] for d in dimensions)
            if key in items or any(not value.strip() or len(value) > 4096 for value in key):
                raise ValueError(f"Duplicate, missing or oversized dimension key at record {number}")
            if "country" in row and not re.fullmatch("[A-Z]{3}", row["country"]):
                raise ValueError(f"Expected three-letter country code at record {number}")
            if "device" in row and row["device"] not in {"MOBILE", "DESKTOP", "TABLET"}:
                raise ValueError(f"Invalid device at record {number}")
            if not all(re.fullmatch("[0-9]{1,12}", row[k]) for k in METRICS):
                raise ValueError(f"Expected unsigned integer counts at record {number}")
            clicks, impressions = (int(row[k]) for k in METRICS)
            if clicks > impressions:
                raise ValueError(f"Clicks exceed impressions in this count contract at record {number}")
            items[key] = (clicks, impressions, number)
    if not items:
        raise ValueError("No observations; an empty export is not a zero")
    return dimensions, items


def quality(name, receipt, rows, totals):
    limit = receipt.get("row_limit")
    if "row_limit" in receipt and (type(limit) is not int or limit < len(rows)):
        raise ValueError(f"Invalid {name} row_limit; must cover all exported rows")
    gap = None
    if "control_totals" in receipt:
        control = receipt["control_totals"]
        if (not isinstance(control, dict) or set(control) != set(METRICS)
                or any(type(n) is not int for n in control.values())):
            raise ValueError(f"Expected {name} control_totals with integer clicks and impressions")
        gap = {k: control[k] - totals[k] for k in METRICS}
        if not 0 <= gap["clicks"] <= gap["impressions"]:
            raise ValueError(f"Inconsistent {name} control totals; verify scope, units and aggregation")
    return {"observed_rows": len(rows), "row_limit": limit,
            "at_row_limit": len(rows) == limit if limit is not None else None, "control_gap": gap}


def aggregate(rows, keys=None):
    keys = rows if keys is None else keys
    return sum(rows[k][0] for k in keys), sum(rows[k][1] for k in keys)


def metrics(item):
    clicks, impressions = item[:2]
    return {"clicks": clicks, "impressions": impressions,
            "ctr_pct": round(100 * clicks / impressions, 4) if impressions else None}


def difference(before, after):
    result = {"prior": metrics(before) if before else None,
              "current": metrics(after) if after else None, "delta": None}
    if before and after:
        delta = {}
        for i, metric in enumerate(METRICS):
            delta[metric] = after[i] - before[i]
            delta[metric + "_pct"] = round(100 * delta[metric] / before[i], 4) if before[i] else None
        delta["ctr_pp"] = (round(100 * (after[0] / after[1] - before[0] / before[1]), 4)
                           if before[1] and after[1] else None)
        result["delta"] = delta
    return result


def bridge(before, after):
    common = [k for k in before if k in after]
    left, right = before.keys() - after.keys(), after.keys() - before.keys()
    prior, current = aggregate(before, common), aggregate(after, common)
    lost, added = aggregate(before, left), aggregate(after, right)
    gains = losses = undefined = undefined_delta = 0
    impression_term = ctr_term = Decimal(0)
    for key in common:
        c0, i0, _ = before[key]
        c1, i1, _ = after[key]
        gains += max(c1 - c0, 0)
        losses += min(c1 - c0, 0)
        if not i0 or not i1:
            undefined += 1
            undefined_delta += c1 - c0
            continue
        # Split each key's interaction symmetrically, before projection or rounding.
        r0, r1 = Decimal(c0) / i0, Decimal(c1) / i1
        impression_term += (i1 - i0) * (r0 + r1) / 2
        ctr_term += (r1 - r0) * (i0 + i1) / 2
    defined = len(common) - undefined
    return {
        "overlap": "none" if not common else "partial" if left or right else "complete",
        "matched_keys": len(common), "matched_totals": difference(prior, current) if common else None,
        "matched_click_delta": current[0] - prior[0], "matched_impression_delta": current[1] - prior[1],
        "matched_gains": gains, "matched_losses": losses,
        "prior_only_keys": len(left), "prior_only_clicks": lost[0], "prior_only_impressions": lost[1],
        "current_only_keys": len(right), "current_only_clicks": added[0], "current_only_impressions": added[1],
        "click_components": {
            "defined_ctr_keys": defined, "undefined_ctr_keys": undefined, "undefined_ctr_delta": undefined_delta,
            "impression_term": float(round(impression_term, 4)) if defined else None,
            "ctr_term": float(round(ctr_term, 4)) if defined else None,
        },
    }


def project(rows, dims, by):
    if by == "key":
        return rows, {}
    pos = dims.index(by)
    groups = {}
    for key, row in rows.items():
        groups.setdefault((key[pos],), {})[key] = row
    totals = {label: (*aggregate(group), next(iter(group.values()))[2]) for label, group in groups.items()}
    return totals, groups


def compare(prior, current, metadata, by="key", limit=10):
    receipts = windows(metadata)
    dims, before = read_counts(prior)
    other, after = read_counts(current)
    if dims != other or (by != "key" and by not in dims):
        raise ValueError("Dimensions differ or requested grouping is not present")
    settings = receipts["prior"]
    check_grain(settings, dims)
    totals = difference(aggregate(before), aggregate(after))
    checks = {name: quality(name, receipts[name], rows, totals[name])
              for name, rows in (("prior", before), ("current", after))}
    a, prior_groups = project(before, dims, by)
    b, current_groups = project(after, dims, by)

    def order(key):
        if key in a and key in b:
            return 0, -abs(b[key][0] - a[key][0]), key
        return 1, -(a.get(key) or b[key])[0], key

    keys = a.keys() | b.keys()
    segments = []
    for key in sorted(keys, key=order)[:limit]:
        segment = difference(a.get(key), b.get(key))
        segment["prior_record"] = a[key][2] if key in a else None
        segment["current_record"] = b[key][2] if key in b else None
        if by != "key":
            segment["bridge"] = bridge(prior_groups.get(key, {}), current_groups.get(key, {}))
        if by in {"country", "device"}:
            segment[by] = key[0]
        segments.append(segment)
    return {"dates": {k: [v["start"], v["end"]] for k, v in receipts.items()},
            "type": settings["type"], "scope": settings["scope"], "aggregation": settings["aggregation"],
            "coverage": "observed_rows_only", "quality": checks, "dimensions": dims,
            "totals": totals, "bridge": bridge(before, after),
            "by": by, "segment_count": len(keys), "segments": segments}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("prior", type=Path)
    parser.add_argument("current", type=Path)
    parser.add_argument("--metadata", type=Path, required=True)
    parser.add_argument("--by", choices=("key",) + DIMENSIONS, default="key")
    parser.add_argument("--limit", type=int, default=10, help="Maximum segments, 1-100")
    args = parser.parse_args()
    if not 1 <= args.limit <= 100:
        parser.error("--limit must be between 1 and 100")
    try:
        print(json.dumps(compare(args.prior, args.current, args.metadata, args.by, args.limit), sort_keys=True))
    except (OSError, csv.Error, ValueError, RecursionError) as error:
        parser.error(str(error))
