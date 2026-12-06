"""A database made before the public release opens with everything intact and stays on the native cameras."""
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

import db
import server

# the schema as it was before this release: no settings table
OLD_SCHEMA = """
create table profiles(id integer primary key, name text not null, created_at integer not null);
create table sessions(id integer primary key, name text not null, created_at integer not null,
  profile_id integer not null default 1);
create table solves(
  id integer primary key, session_id integer not null references sessions(id) on delete cascade,
  time_ms integer not null, penalty text not null default '', scramble text not null default '',
  started_at integer not null, stopped_at integer not null,
  starred integer not null default 0, pb text not null default '', note text not null default '');
create index solves_by_session on solves(session_id, started_at);
create table clips(
  id integer primary key, solve_id integer not null references solves(id) on delete cascade,
  camera_id text not null, path text not null, bytes integer not null default 0,
  status text not null default 'pending');
create table layouts(
  id integer primary key, name text not null unique, boxes_json text not null,
  locked integer not null default 0, active integer not null default 0);
create table cameras(
  id text primary key, name text not null, kind text not null, device text not null,
  loopback text not null default '', record integer not null default 1,
  slot text not null default 'hidden', settings_json text not null default '{}');
"""
TABLES = ("profiles", "sessions", "solves", "clips", "layouts", "cameras")


def dump(con):
    return {t: [tuple(r) for r in con.execute(f"select * from {t} order by 1")] for t in TABLES}


class Migration(unittest.TestCase):
    def test_old_database_opens_intact(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
            path = str(Path(d) / "cube.db")
            old = sqlite3.connect(path)
            old.executescript(OLD_SCHEMA)
            old.executemany("insert into profiles values(?,?,?)", [(1, "Owner", 1), (2, "Friend A", 2), (3, "Friend B", 3)])
            old.executemany("insert into sessions values(?,?,?,?)", [(i, f"Day {i}", i, 1 + i % 3) for i in range(1, 7)])
            old.executemany("insert into solves(session_id,time_ms,penalty,scramble,started_at,stopped_at,starred,pb) "
                            "values(?,?,?,?,?,?,?,?)",
                            [(1 + i % 6, 9000 + i * 100, ("", "+2", "DNF")[i % 3], "R U", i * 1000, i * 1000 + 9000,
                              i % 2, "single" if i == 0 else "") for i in range(30)])
            old.executemany("insert into clips(solve_id,camera_id,path,bytes,status) values(?,?,?,?,?)",
                            [(1, "laptop", "1/1_laptop.mp4", 100, "ok"), (1, "phone-X", "1/1_phone-X.mp4", 200, "ok"),
                             (2, "phone-X", "", 0, "failed"), (1, "canvas", "1/1_canvas.mp4", 300, "ok")])
            boxes = [{"id": "cam:phone-X", "x": 0.02, "y": 0.03, "w": 0.66, "h": 0.7, "z": 0, "hidden": False, "fit": "cover",
                      "flipx": True, "flipy": False}, {"id": "timer", "x": 0.02, "y": 0.76, "w": 0.66, "h": 0.21, "z": 1,
                                                        "hidden": False, "fit": "contain", "flipx": False, "flipy": False}]
            old.executemany("insert into layouts values(?,?,?,?,?)",
                            [(1, "Default", json.dumps(boxes), 1, 0), (2, "Phone only", json.dumps(boxes[:1]), 0, 1)])
            old.executemany("insert into cameras(id,name,kind,device,loopback) values(?,?,?,?,?)",
                            [("laptop", "Laptop", "webcam", "/dev/video0", ""),
                             ("phone-X", "Phone", "scrcpy-display", "X", "/dev/video12")])
            old.commit()
            before = dump(old)
            old.close()

            con = db.connect(path)
            self.assertEqual(server.pick_backend({}, con, "linux", False), "native")  # setup missing: still native
            self.assertEqual(db.get_setting(con, "backend"), "native")
            self.assertEqual(dump(con), before)  # every row and column as it was, no "Main" session added
            self.assertEqual({t: len(v) for t, v in before.items()},
                             {"profiles": 3, "sessions": 6, "solves": 30, "clips": 4, "layouts": 2, "cameras": 2})
            self.assertEqual(db.layouts(con)[0]["boxes"], boxes)
            self.assertEqual(sum(s["solve_count"] for s in db.sessions(con)), 30)
            con.close()


if __name__ == "__main__":
    unittest.main()
