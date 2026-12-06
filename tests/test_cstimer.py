import json
import unittest

from cstimer import parse

FIXTURE = json.dumps({
    "session1": [[[0, 12345], "R U R'", "", 1700000000], [[2000, 9000], "F2 D", "look", 1700000100]],
    "session2": [[[-1, 15000], "L B", "", 1700000200]],
    "session3": [],
    "properties": {"sessionData": json.dumps({"1": {"name": "OH"}, "2": {"name": 2}})},
})


class Parse(unittest.TestCase):
    def test_two_sessions(self):
        out = parse(FIXTURE)
        self.assertEqual([s["name"] for s in out], ["OH", "2"])
        self.assertEqual(out[0]["solves"], [
            {"time_ms": 12345, "penalty": "", "scramble": "R U R'", "started_at": 1700000000000, "note": ""},
            {"time_ms": 9000, "penalty": "+2", "scramble": "F2 D", "started_at": 1700000100000, "note": "look"},
        ])
        self.assertEqual(out[1]["solves"][0]["penalty"], "DNF")

    def test_name_fallback(self):
        out = parse(json.dumps({"session4": [[[0, 1], "", "", 1]]}))
        self.assertEqual(out[0]["name"], "csTimer 4")

    def test_not_json(self):
        with self.assertRaises(ValueError):
            parse("12.34\n15.01")


if __name__ == "__main__":
    unittest.main()
