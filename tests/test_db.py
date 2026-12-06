import sqlite3
import tempfile
import unittest
from pathlib import Path

import db


class DB(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.con = db.connect(str(Path(self.tmp.name) / "t.db"))
        self.sid = db.add_session(self.con, "Main")

    def tearDown(self):
        self.con.close()
        self.tmp.cleanup()

    def test_no_default_session(self):
        con = db.connect(str(Path(self.tmp.name) / "new.db"))
        self.assertEqual(db.sessions(con), [])  # the server makes one at the first solve
        self.assertEqual([p["name"] for p in db.profiles(con)], ["Me"])
        con.close()

    def test_sessions_have_solve_count(self):
        other = db.add_session(self.con, "Day 2")
        db.add_solve(self.con, self.sid, 1, "", "", 0, 1)
        db.add_solve(self.con, self.sid, 1, "", "", 2, 3)
        self.assertEqual([(s["id"], s["solve_count"]) for s in db.sessions(self.con)], [(self.sid, 2), (other, 0)])

    def test_rename_profile(self):
        self.assertTrue(db.rename_profile(self.con, db.MAIN_PROFILE, "Ann"))
        self.assertEqual(db.profiles(self.con)[0]["name"], "Ann")
        self.assertFalse(db.rename_profile(self.con, 999, "x"))

    def test_solve_round_trip(self):
        sid = self.sid
        a = db.add_solve(self.con, sid, 12340, "", "R U", 1000, 13340)
        db.add_solve(self.con, sid, 9000, "", "F2", 500, 9500)
        db.set_penalty(self.con, a, "+2")
        db.set_star(self.con, a, True)
        rows = db.solves(self.con, sid)
        self.assertEqual([r["time_ms"] for r in rows], [9000, 12340])  # ordered by started_at
        self.assertEqual(rows[1]["penalty"], "+2")
        self.assertEqual(rows[1]["starred"], 1)
        self.assertEqual(rows[1]["clips"], [])

    def test_bad_penalty_rejected(self):
        sid = self.sid
        a = db.add_solve(self.con, sid, 1, "", "", 0, 1)
        with self.assertRaises(ValueError):
            db.set_penalty(self.con, a, "+3")

    def test_delete_returns_clip_paths(self):
        sid = self.sid
        a = db.add_solve(self.con, sid, 1, "", "", 0, 1)
        db.add_clip(self.con, a, "laptop", "1/1_laptop.mp4")
        self.assertEqual(db.delete_solve(self.con, a), ["1/1_laptop.mp4"])
        self.assertEqual(db.solves(self.con, sid), [])
        self.assertEqual(self.con.execute("select count(*) from clips").fetchone()[0], 0)

    def test_import(self):
        ids = db.import_sessions(self.con, [{"name": "csTimer 1", "solves": [
            {"time_ms": 10000, "penalty": "DNF", "scramble": "R", "started_at": 5000, "note": "no look"}]}])
        rows = db.solves(self.con, ids[0])
        self.assertEqual(rows[0]["penalty"], "DNF")
        self.assertEqual(rows[0]["stopped_at"], 15000)
        self.assertEqual(rows[0]["note"], "no look")

    def test_old_database_gets_main_profile(self):
        path = str(Path(self.tmp.name) / "old.db")
        old = sqlite3.connect(path)
        old.executescript("create table sessions(id integer primary key, name text not null, created_at integer not null);"
                          "insert into sessions(name, created_at) values('Day 1', 1);")
        old.close()
        con = db.connect(path)
        self.assertEqual([(p["id"], p["name"]) for p in db.profiles(con)], [(db.MAIN_PROFILE, "Me")])
        self.assertEqual(db.sessions(con)[0]["profile_id"], db.MAIN_PROFILE)
        con.close()

    def test_profile_solves_and_move(self):
        mine = self.sid
        pid = db.add_profile(self.con, "Friend")
        self.assertEqual(len(db.sessions(self.con)), 1)  # a new profile has no session yet
        theirs = db.add_session(self.con, "Day 1", pid)
        a = db.add_solve(self.con, mine, 10000, "", "", 0, 10000)  # friend solved on my profile
        db.add_solve(self.con, mine, 20000, "", "", 50, 20050)
        self.assertEqual(len(db.solves(self.con, None, pid)), 0)
        db.move_solve(self.con, a, theirs)
        self.assertEqual([r["id"] for r in db.solves(self.con, None, pid)], [a])
        self.assertEqual([r["time_ms"] for r in db.solves(self.con, None, db.MAIN_PROFILE)], [20000])
        self.assertEqual(len(db.solves(self.con, None)), 2)
        with self.assertRaises(ValueError):
            db.move_solve(self.con, a, 999)
        with self.assertRaises(ValueError):
            db.add_session(self.con, "x", 999)

    def test_settings_roundtrip(self):
        self.assertIsNone(db.get_setting(self.con, "backend"))
        self.assertEqual(db.get_setting(self.con, "backend", "x"), "x")
        db.set_setting(self.con, "backend", "browser")
        db.set_setting(self.con, "backend", "native")
        self.assertEqual(db.get_setting(self.con, "backend"), "native")
        self.assertEqual(self.con.execute("select count(*) from settings").fetchone()[0], 1)

    def test_delete_clips_keeps_solve(self):
        sid = self.sid
        a = db.add_solve(self.con, sid, 1, "", "", 0, 1)
        c = db.add_clip(self.con, a, "laptop", "1/1_laptop.mp4")
        self.assertEqual(db.delete_clips(self.con, a), ["1/1_laptop.mp4"])
        self.assertFalse(db.clip_exists(self.con, c))
        self.assertEqual(db.solves(self.con, sid)[0]["clips"], [])


if __name__ == "__main__":
    unittest.main()
