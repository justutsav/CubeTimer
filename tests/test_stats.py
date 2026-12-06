import unittest
from math import inf

from stats import annotate, ao, eff, mo, to_json


class Averages(unittest.TestCase):
    def test_ao5_plain(self):
        self.assertEqual(ao([1000, 2000, 3000, 4000, 5000], 5), 3000)

    def test_ao5_one_dnf_trimmed(self):
        self.assertEqual(ao([1000, 2000, 3000, 4000, inf], 5), 3000)

    def test_ao5_two_dnf_is_dnf(self):
        self.assertEqual(ao([1000, 2000, 3000, inf, inf], 5), inf)

    def test_ao5_too_few(self):
        self.assertIsNone(ao([1000] * 4, 5))

    def test_ao5_uses_last_five(self):
        self.assertEqual(ao([99000, 1000, 2000, 3000, 4000, 5000], 5), 3000)

    def test_mo3(self):
        self.assertEqual(mo([1000, 2000, 3000], 3), 2000)
        self.assertEqual(mo([1000, inf, 3000], 3), inf)

    def test_ao100_trims_five(self):
        self.assertEqual(ao([s * 1000 for s in range(1, 101)], 100), 50500)

    def test_eff(self):
        self.assertEqual(eff(10000, "+2"), 12000)
        self.assertEqual(eff(10000, "DNF"), inf)
        self.assertEqual(eff(10000, ""), 10000)

    def test_to_json(self):
        self.assertEqual(to_json(inf), "DNF")
        self.assertIsNone(to_json(None))
        self.assertEqual(to_json(1234.6), 1235)


class Annotate(unittest.TestCase):
    def rows(self, secs, penalties=None):
        penalties = penalties or [""] * len(secs)
        return [{"id": i + 1, "time_ms": s * 1000, "penalty": p} for i, (s, p) in enumerate(zip(secs, penalties))]

    def test_pb_flags(self):
        out = annotate(self.rows([12, 10, 11, 9, 13, 8]))
        pb = {r["id"]: r["pb"] for r in out["rows"]}
        self.assertEqual([i for i in pb if "single" in pb[i]], [1, 2, 4, 6])
        self.assertEqual([i for i in pb if "ao5" in pb[i]], [5, 6])
        self.assertEqual(out["rows"][4]["ao5"], 11000)
        self.assertEqual(out["rows"][5]["ao5"], 10000)
        self.assertEqual(out["summary"]["best"], 8000)
        self.assertEqual(out["summary"]["count"], 6)

    def test_mean_excludes_dnf_and_dnf_never_pb(self):
        out = annotate(self.rows([10, 20, 5], ["", "", "DNF"]))
        self.assertEqual(out["summary"]["mean"], 15000)
        self.assertEqual(out["rows"][2]["pb"], [])
        self.assertEqual(out["rows"][2]["eff"], "DNF")

    def test_empty(self):
        out = annotate([])
        self.assertEqual(out["summary"]["count"], 0)
        self.assertIsNone(out["summary"]["best"])
        self.assertIsNone(out["summary"]["mean"])

    def test_averages_do_not_span_sessions(self):
        rows = [dict(r, session_id=1 if r["id"] <= 4 else 2) for r in self.rows([10, 10, 10, 10, 10, 10, 10, 10, 10])]
        out = annotate(rows)
        self.assertEqual([r["ao5"] for r in out["rows"]], [None] * 8 + [10000])  # session 2's 5th solve is the first ao5
        self.assertEqual(annotate(rows, scope=1)["summary"]["ao5"], None)
        self.assertEqual(annotate(rows, scope=2)["summary"]["ao5"], 10000)

    def test_pb_is_all_time_across_sessions(self):
        rows = [dict(r, session_id=1 if r["id"] <= 5 else 2) for r in self.rows([9, 9, 9, 9, 9, 12, 8, 12, 12, 12])]
        out = annotate(rows, scope=2)
        pb = {r["id"]: r["pb"] for r in out["rows"]}
        self.assertEqual(pb[6], [])  # first solve of a new session, slower than the all-time best
        self.assertEqual(pb[7], ["single"])
        self.assertEqual(pb[10], [])  # session 2 ao5 (12 s) is worse than session 1's (9 s)
        s = out["summary"]
        self.assertEqual((s["count"], s["best"], s["best_ao5"], s["ao5"]), (5, 8000, 12000, 12000))
        self.assertEqual((s["pb_single"], s["pb_ao5"], s["pb_ao12"]), (8000, 9000, None))

    def test_first_solve_of_new_session_is_not_pb_when_slower(self):
        rows = [dict(r, session_id=r["id"]) for r in self.rows([10, 11])]
        self.assertEqual([r["pb"] for r in annotate(rows)["rows"]], [["single"], []])

    def test_empty_scope_keeps_all_time_pb(self):
        s = annotate([dict(r, session_id=1) for r in self.rows([10])], scope=99)["summary"]
        self.assertEqual((s["count"], s["best"], s["pb_single"]), (0, None, 10000))


if __name__ == "__main__":
    unittest.main()
