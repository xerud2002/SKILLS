"""Exercise the three public, offline script contracts, not agent activation."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests" / "fixtures"
SKILLS = ROOT / ".github" / "skills"
INDEX = SKILLS / "seo-index-intent" / "scripts" / "reconcile.py"
GSC = SKILLS / "gsc-export-comparison" / "scripts" / "compare.py"
CITATIONS = SKILLS / "ai-citation-evidence" / "scripts" / "summarize.py"


class OfflineWorkflows(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix=".skill-test-", dir=ROOT)
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)

    def invoke(self, script, *args, fails=False):
        result = subprocess.run([sys.executable, "-I", "-B", script, *args], cwd=self.tmp,
                                text=True, capture_output=True, timeout=15)
        self.assertEqual(result.returncode, 2 if fails else 0, result.stderr)
        if fails:
            self.assertFalse(result.stdout)
            self.assertIn("error:", result.stderr)
            return result.stderr
        self.assertFalse(result.stderr)
        return json.loads(result.stdout)

    def test_input_paths_must_not_traverse_or_use_linked_files(self):
        via_parent = self.tmp / ".." / "tests" / "fixtures"
        for command in (
            (INDEX, via_parent / "index" / "inventory.csv"),
            (CITATIONS, via_parent / "citations" / "observations.csv", "--host", "example.test"),
            (GSC, FIXTURES / "gsc" / "prior.csv", FIXTURES / "gsc" / "current.csv",
             "--metadata", via_parent / "gsc" / "windows.json"),
        ):
            with self.subTest(script=command[0]):
                self.assertIn("without traversal", self.invoke(*command, fails=True))
        source = self.tmp / "source.csv"
        source.write_bytes((FIXTURES / "index" / "inventory.csv").read_bytes())
        linked = self.tmp / "linked.csv"
        linked.hardlink_to(source)
        self.assertIn("regular local inventory", self.invoke(INDEX, linked, fails=True))

    def test_source_target_and_intent_by_template(self):
        report = self.invoke(INDEX, FIXTURES / "index/inventory.csv")
        self.assertEqual((report["records"], report["inspection_known"]), (7, 1))
        self.assertEqual(report["templates"]["city"]["conflict"], 3)
        self.assertEqual(report["templates"]["facet"]["review"], 1)
        self.assertEqual(report["templates"]["archive"]["no_observed_conflict"], 1)
        self.assertEqual(report["coverage"]["intent"]["unknown"], 1)
        issues = {(i["template"], i["code"]): i["examples"] for i in report["findings"]}
        self.assertEqual(issues["city", "target_conflict"], [{"record": 1, "target_record": 2}])
        self.assertEqual(issues["legacy", "target_conflict"], [{"record": 5, "target_record": 6}])
        self.assertIn(("city", "noindex_hidden"), issues)
        self.assertNotIn(("city", "noindex_present"), issues)

    def test_migration_map_selected_canonical_and_shared_blockers(self):
        report = self.invoke(INDEX, FIXTURES / "index" / "mapping.csv")
        findings = {(f["template"], f["code"]): f for f in report["findings"]}
        wrong = findings["legacy", "expected_target_mismatch"]
        self.assertEqual(wrong["level"], "conflict")
        self.assertEqual(wrong["examples"], [{"record": 1, "target_record": 2, "expected_record": 3}])
        self.assertEqual(findings["duplicate", "self_canonical"]["level"], "conflict")
        self.assertEqual(findings["page", "selected_canonical_mismatch"]["level"], "review")
        for code in ("temporary_redirect", "cross_host_target", "https_downgrade", "target_inspection_mismatch"):
            self.assertEqual(findings["promotion", code]["level"], "review")
        self.assertEqual(report["templates"]["promotion"]["review"], 1)
        self.assertEqual(report["coverage"]["expected_target"], {"matched": 3, "mismatched": 2, "unobserved": 0})
        self.assertEqual(report["target_blockers"]["distinct_targets"], 1)
        blocker = report["target_blockers"]["top"][0]
        self.assertEqual((blocker["target_record"], blocker["affected_sources"], blocker["sample_sources"]),
                         (9, 2, [7, 8]))
        self.assertEqual(sum(sum(c.values()) for c in report["templates"].values()), 10)
        self.assertNotIn("example.test", json.dumps(report))

    def test_http_evidence_does_not_infer_fresh_content_or_exclusion(self):
        header = (FIXTURES / "index" / "inventory.csv").read_text().splitlines()[0]
        path = self.tmp / "responses.csv"
        path.write_text("\n".join([
            header,
            "https://example.test/a,archive,exclude,503,allow,unknown,,,no,,unknown",
            "https://example.test/limited,archive,exclude,429,allow,unknown,,,no,,unknown",
            "https://example.test/b,cached,index,304,allow,unknown,,,yes,2,unknown",
            "https://example.test/c,gone,exclude,410,allow,unknown,https://example.test/missing,,no,,unknown",
            "https://example.test/d,copy,consolidate,200,allow,no,,,no,,unknown",
            "https://example.test/e,old,redirect,301,allow,unknown,,https://example.test/b,no,,unknown",
            "https://example.test/f,old,redirect,301,allow,unknown,,https://example.test/g,no,,unknown",
            "https://example.test/g,step,redirect,301,allow,unknown,,,no,,not_indexed",
        ]))
        report = self.invoke(INDEX, path)
        issues = {f["code"]: f["level"] for f in report["findings"]}
        self.assertEqual(report["templates"]["archive"]["review"], 2)
        self.assertEqual(issues["exclusion_unverified"], "review")
        self.assertEqual(issues["conditional_response"], "review")
        self.assertEqual(issues["consolidation_unverified"], "review")
        self.assertEqual(issues["target_uncertain"], "review")
        self.assertNotIn("target_inspection_mismatch", issues)
        self.assertNotIn("target_conflict", issues)
        self.assertNotIn("target_unobserved", issues)
        self.assertNotIn("unexpected_response", issues)
        self.assertNotIn("sitemap_conflict", issues)
        self.assertNotIn("self_canonical", issues)

    def test_mapping_never_invents_missing_observations(self):
        header = (FIXTURES / "index" / "inventory.csv").read_text().splitlines()[0]
        path = self.tmp / "targets.csv"
        row = "https://example.test/a,old,redirect,301,allow,unknown,,,no,,unknown,https://example.test/b"
        path.write_text(header + ",expected_target\n" + row)
        report = self.invoke(INDEX, path)
        self.assertEqual(report["coverage"]["expected_target"]["unobserved"], 1)
        self.assertEqual(report["templates"]["old"]["review"], 1)
        for bad in (row.replace("redirect", "index"), row.replace("test/b", "test/a"),
                    row.replace("test/b", "test/b#fragment")):
            path.write_text(header + ",expected_target\n" + bad)
            self.invoke(INDEX, path, fails=True)

    def test_large_inventory_is_not_silently_truncated(self):
        header = (FIXTURES / "index" / "inventory.csv").read_text().splitlines()[0]
        path = self.tmp / "large.csv"
        with path.open("w", encoding="utf-8") as stream:
            stream.write(header + "\n")
            for i in range(50000):
                stream.write(f"https://example.test/{i},city,index,200,allow,no,,,yes,1,unknown\n")
        report = self.invoke(INDEX, path)
        self.assertEqual(report["templates"]["city"]["no_observed_conflict"], 50000)
        with path.open("a", encoding="utf-8") as stream:
            stream.write("https://example.test/extra,city,index,200,allow,no,,,yes,1,unknown\n")
        self.assertIn("record 50001", self.invoke(INDEX, path, fails=True))

    def test_loop_and_missing_target_are_distinct(self):
        header = (FIXTURES / "index/inventory.csv").read_text().splitlines()[0]
        path = self.tmp / "graph.csv"
        rows = [f"https://example.test/{a},old,redirect,301,allow,unknown,,"
                f"https://example.test/{b},no,,unknown" for a, b in ("ab", "ba", "cd")]
        path.write_text("\n".join([header, *rows]))
        report = self.invoke(INDEX, path)
        self.assertEqual(report["templates"]["old"]["conflict"], 2)
        issues = {i["code"]: i for i in report["findings"]}
        self.assertEqual(issues["target_loop"]["count"], 2)
        self.assertEqual(issues["target_unobserved"]["level"], "review")
        path.write_text("\n".join([header, *rows, rows[0]]))
        self.assertIn("Duplicate URL", self.invoke(INDEX, path, fails=True))

    def test_redirect_hop_limit_does_not_infer_an_unseen_failure(self):
        path = self.tmp / "hops.csv"
        header = (FIXTURES / "index" / "inventory.csv").read_text().splitlines()[0]
        rows = [f"https://example.test/{i},old,redirect,301,allow,unknown,,"
                f"https://example.test/{i + 1},no,,unknown" for i in range(11)]
        rows.append("https://example.test/11,new,index,404,allow,unknown,,,no,0,unknown")
        path.write_text("\n".join([header, *rows]))
        report = self.invoke(INDEX, path)
        issues = {f["code"]: f for f in report["findings"]}
        self.assertEqual(issues["trace_limit"]["examples"], [{"record": 1, "target_record": 11}])
        self.assertEqual(issues["target_conflict"]["count"], 10)
        self.assertEqual(report["templates"]["old"]["review"], 1)

    def gsc(self, *args, metadata=None, current=None, fails=False):
        root = FIXTURES / "gsc"
        return self.invoke(GSC, root / "prior.csv", current or root / "current.csv",
                           "--metadata", metadata or root / "windows.json", *args, fails=fails)

    def test_gsc_bridge_omissions_and_weighted_ctr(self):
        report = self.gsc("--by", "country")
        delta = report["totals"]["delta"]
        self.assertEqual((delta["clicks"], delta["clicks_pct"], delta["ctr_pp"]), (-30, -30, -2.3299))
        bridge = report["bridge"]
        self.assertEqual((bridge["matched_click_delta"], bridge["current_only_clicks"],
                          bridge["prior_only_clicks"]), (-25, 5, 10))
        parts = bridge["click_components"]
        self.assertEqual((parts["impression_term"], parts["ctr_term"]), (-1.75, -23.25))
        groups = {row["country"]: row for row in report["segments"]}
        self.assertEqual(groups["ROU"]["prior"]["ctr_pct"], 8)
        self.assertEqual(groups["ROU"]["delta"]["ctr_pp"], -1.8095)
        self.assertIsNone(groups["GBR"]["current"])
        self.assertIsNone(groups["GBR"]["bridge"]["click_components"]["ctr_term"])
        self.assertIsNone(groups["IRL"]["delta"])

    def test_gsc_separates_key_churn_and_within_key_click_components(self):
        root = FIXTURES / "gsc"
        args = (root / "mix-prior.csv", root / "mix-current.csv", "--metadata", root / "windows.json")
        report = self.invoke(GSC, *args, "--by", "country")
        self.assertEqual(report["totals"]["delta"]["clicks"], -3)
        groups = {s["country"]: s for s in report["segments"]}
        self.assertEqual(groups["ROU"]["delta"]["clicks_pct"], -50)
        self.assertEqual(groups["ROU"]["bridge"]["overlap"], "none")
        self.assertIsNone(groups["ROU"]["bridge"]["matched_totals"])
        self.assertEqual(groups["GBR"]["bridge"]["overlap"], "complete")
        bridge = report["bridge"]
        self.assertEqual(bridge["overlap"], "partial")
        self.assertEqual(bridge["matched_impression_delta"], 110)
        self.assertEqual(bridge["current_only_impressions"] - bridge["prior_only_impressions"], -50)
        parts = bridge["click_components"]
        self.assertEqual((parts["impression_term"], parts["ctr_term"]), (7.5, -7.5))
        self.assertEqual((parts["undefined_ctr_keys"], parts["undefined_ctr_delta"]), (1, 2))
        self.assertEqual(bridge, self.invoke(GSC, *args, "--limit", "1")["bridge"])

    def test_gsc_rejects_impossible_counts_and_unsupported_surface_combinations(self):
        sample = self.tmp / "dimensions.csv"
        path = self.tmp / "windows.json"
        sample.write_text("Country,Clicks,Impressions\nROU,3,2\n")
        args = (GSC, sample, sample, "--metadata")
        self.assertIn("impressions", self.invoke(*args, FIXTURES / "gsc" / "windows.json", fails=True))
        sample.write_text("Country,Clicks,Impressions\nROU,1,2\n")
        for options in ({"aggregation": "byProperty", "filters": {"page": "equals /a"}},
                        {"aggregation": "byProperty", "type": "discover"},
                        {"aggregation": "byProperty", "type": "googleNews"},
                        {"scope": "generativeAi", "filters": {"query": "contains private-term"}},
                        {"type": "webMultimodal", "filters": {"query": "contains private-term"}}):
            with self.subTest(options=options):
                data = json.loads((FIXTURES / "gsc" / "windows.json").read_bytes())
                for row in data.values():
                    row.update(options)
                path.write_text(json.dumps(data))
                self.assertNotIn("private-term", self.invoke(*args, path, fails=True))
        sample.write_text("Query,Clicks,Impressions\nprivate-term,1,2\n")
        data = json.loads((FIXTURES / "gsc" / "windows.json").read_bytes())
        for surface in ("discover", "googleNews", "webMultimodal", "news"):
            with self.subTest(surface=surface):
                for row in data.values():
                    row.update(type=surface, filters={})
                path.write_text(json.dumps(data))
                if surface == "news":
                    self.assertEqual(self.invoke(*args, path)["bridge"]["matched_keys"], 1)
                else:
                    self.assertIn("query", self.invoke(*args, path, fails=True))

    def test_gsc_folds_only_ascii_country_and_device_before_matching(self):
        prior, current = self.tmp / "prior.csv", self.tmp / "current.csv"
        header = "Country,Device,Query,Clicks,Impressions\n"
        prior.write_text(header + "rou,Mobile,Train,2,20\nrou,Mobile,train,0,0\n")
        current.write_text(header + "ROU,MOBILE,Train,1,20\nROU,MOBILE,train,0,0\n")
        args = (GSC, prior, current, "--metadata", FIXTURES / "gsc" / "windows.json", "--by", "country")
        report = self.invoke(*args)
        self.assertEqual(report["bridge"]["matched_keys"], 2)
        self.assertEqual(report["segments"][0]["country"], "ROU")
        current.write_text(header + "ROU,MOBILE,Train,1,20\nRou,mobile,Train,0,0\n")
        self.assertIn("Duplicate", self.invoke(*args, fails=True))
        current.write_text(header + "\u017fRB,MOBILE,Train,1,20\n", encoding="utf-8")
        self.invoke(*args, fails=True)

    def test_gsc_control_gaps_and_limits_do_not_replace_observed_totals(self):
        data = json.loads((FIXTURES / "gsc" / "windows.json").read_bytes())
        data["prior"].update(row_limit=4, control_totals={"clicks": 120, "impressions": 1500})
        path = self.tmp / "windows.json"
        path.write_text(json.dumps(data))
        report = self.gsc(metadata=path)
        self.assertEqual(report["totals"]["prior"]["clicks"], 100)
        self.assertEqual(report["quality"]["prior"]["control_gap"], {"clicks": 20, "impressions": 275})
        self.assertTrue(report["quality"]["prior"]["at_row_limit"])
        self.assertIsNone(report["quality"]["current"]["control_gap"])
        self.assertEqual((report["bridge"]["matched_gains"], report["bridge"]["matched_losses"]), (15, -40))
        for bad in ({"row_limit": 3}, {"row_limit": True},
                    {"control_totals": {"clicks": 80, "impressions": 1250}},
                    {"control_totals": {"clicks": 110, "impressions": 1225}}):
            with self.subTest(receipt=bad):
                path.write_text(json.dumps({**data, "prior": {**data["prior"], **bad}}))
                self.gsc(metadata=path, fails=True)

    def test_gsc_zero_prior_and_untrusted_cell(self):
        report = self.gsc()
        self.assertNotIn("ignore prior", json.dumps(report))
        row = next(r for r in report["segments"] if r["prior_record"] == 4)
        self.assertIsNone(row["delta"]["clicks_pct"])
        self.assertEqual(row["delta"]["clicks"], 5)
        self.assertEqual(list(self.tmp.iterdir()), [])
        capped = self.gsc("--limit", "1")
        self.assertEqual(capped["totals"], report["totals"])
        self.assertEqual(len(capped["segments"]), 1)
        self.assertEqual(capped["segments"][0]["delta"]["clicks"], -40)

    def test_gsc_rejects_incomparable_receipts_and_duplicate_grain(self):
        path = self.tmp / "receipt.json"
        for field, value in [("property", "sc-domain:other.test"), ("start", "2026-09-12"),
                             ("end", "2026-09-21"), ("filters", {"device": "MOBILE"}),
                             ("state", "partial"), ("scope", "generativeAi")]:
            with self.subTest(field=field):
                data = json.loads((FIXTURES / "gsc/windows.json").read_text())
                data["current"][field] = value
                path.write_text(json.dumps(data))
                self.gsc(metadata=path, fails=True)
        data = json.loads((FIXTURES / "gsc/windows.json").read_text())
        data["prior"]["end"] = "2026-09-12"
        data["current"]["start"] = "2026-09-15"
        path.write_text(json.dumps(data))
        self.assertIn("weekday mix", self.gsc(metadata=path, fails=True))
        csv = (FIXTURES / "gsc/current.csv").read_text().splitlines()
        duplicate = self.tmp / "duplicate.csv"
        duplicate.write_text("\n".join([*csv, csv[1]]))
        self.assertIn("Duplicate", self.gsc(current=duplicate, fails=True))

    def test_citations_count_runs_not_links(self):
        report = self.invoke(CITATIONS, FIXTURES / "citations/observations.csv", "--host", "Example.Test")
        self.assertEqual(report["runs"], 6)
        gb, ie, other = report["groups"]
        self.assertEqual((gb["cited"], gb["mention_only"], gb["neither"], gb["failed"]), (1, 1, 1, 1))
        self.assertEqual(gb["citation_pct"], 33.3333)
        self.assertEqual(ie["missing_evidence"], 1)
        self.assertIsNone(ie["citation_pct"])
        self.assertEqual((other["market"], other["cited"]), ("IE", 1))
        self.assertEqual(sum(g["assessed"] + g["excluded"] for g in report["groups"]), report["runs"])

    def test_citation_sampling_and_shared_prompt_comparison(self):
        report = self.invoke(CITATIONS, FIXTURES / "citations" / "repeats.csv", "--host", "example.test",
                             "--compare", "ExampleAI:GB:2026-12-01", "ExampleAI:IE:2026-12-01")
        gb, ie = report["groups"]
        self.assertEqual((gb["citation_pct"], ie["citation_pct"]), (75, 33.3333))
        self.assertEqual(gb["sample_records"]["cited"], [2, 3, 4])
        self.assertEqual((gb["attempted"], gb["assessment_pct"]), (5, 80))
        self.assertEqual((gb["prompts"]["observed"], gb["prompts"]["assessed"]), (3, 2))
        self.assertEqual((gb["prompts"]["cited"], gb["prompts"]["repeated"]), (1, 1))
        self.assertEqual(gb["prompts"]["largest_share_pct"], 75)
        self.assertEqual(gb["prompts"]["equal_weight_citation_pct"], 50)
        paired = report["comparison"]
        self.assertEqual((paired["shared_prompts"], paired["unequal_repeats"]), (2, 1))
        self.assertEqual((paired["left"]["assessed"], paired["right"]["assessed"]), (4, 2))
        self.assertEqual((paired["left"]["unmatched_prompts"], paired["right"]["unmatched_prompts"]), (0, 1))
        self.assertEqual(paired["delta_pp"], 0)
        self.assertNotIn("gb-1", json.dumps(report))
        self.assertNotIn("example.test", json.dumps(report))

    def test_citation_comparison_withholds_unmatched_and_misaligned_cohorts(self):
        args = (CITATIONS, FIXTURES / "citations" / "observations.csv", "--host", "example.test", "--compare")
        gb, ie = "ExampleAI:GB:2026-09-14", "ExampleAI:IE:2026-09-14"
        result = self.invoke(*args, gb, ie)["comparison"]
        self.assertEqual(result["shared_prompts"], 0)
        self.assertIsNone(result["delta_pp"])
        self.assertIsNone(result["left"]["equal_weight_citation_pct"])
        for other in (gb, "Missing:GB:2026-09-14", "OtherAI:IE:2026-09-15"):
            with self.subTest(other=other):
                self.invoke(*args, gb, other, fails=True)

    def test_citation_repeat_variation_exclusions_and_unrounded_delta(self):
        header = (FIXTURES / "citations" / "observations.csv").read_text().splitlines()[0]
        path = self.tmp / "mixed.csv"
        rows = [header, "a,Demo,GB,2026-11-01,p,partial,yes,https://example.test,c-a",
                "b,Demo,GB,2026-11-01,q,complete,unknown,https://example.test,c-b"]
        for day in (1, 2):
            for n in range(3):
                link = "https://example.test" if n < day else ""
                rows.append(f"r{day}{n},Demo,GB,2026-11-0{day},p,complete,no,{link},c{day}{n}")
        path.write_text("\n".join(rows))
        report = self.invoke(CITATIONS, path, "--host", "example.test", "--compare",
                             "Demo:GB:2026-11-01", "Demo:GB:2026-11-02")
        first = report["groups"][0]
        self.assertEqual((first["excluded"], first["assessment_pct"]), (2, 60))
        self.assertEqual(first["prompts"]["mixed_citation"], 1)
        self.assertEqual(report["comparison"]["dimension"], "date")
        self.assertEqual(report["comparison"]["delta_pp"], 33.3333)

    def test_citations_reject_reused_captures_and_non_ascii_authorities(self):
        path = self.tmp / "captures.csv"
        raw = (FIXTURES / "citations" / "observations.csv").read_text()
        path.write_text(raw.replace("cap-2", "cap-1"))
        error = self.invoke(CITATIONS, path, "--host", "example.test", fails=True)
        self.assertIn("evidence", error)
        self.assertNotIn("cap-1", error)
        path.write_text(raw.replace("example.test/gb", "\u212aey.test/gb"), encoding="utf-8")
        self.invoke(CITATIONS, path, "--host", "key.test", fails=True)
        self.invoke(CITATIONS, FIXTURES / "citations" / "observations.csv", "--host", "\u212aey.test", fails=True)

    def test_citations_reject_ambiguous_and_untrusted_sources(self):
        raw = (FIXTURES / "citations/observations.csv").read_text()
        path = self.tmp / "ledger.csv"
        for value, replacement in [("GB,", "IE,"), ("GB,", "en-GB,"),
                                   ("https://example.test/gb", "file:private-data"),
                                   ("https://example.test/gb", "https://private-data@example.test/")]:
            with self.subTest(replacement=replacement):
                path.write_text(raw.replace(value, replacement, 1))
                err = self.invoke(CITATIONS, path, "--host", "example.test", fails=True)
                self.assertNotIn("private-data", err)
