"""SQLite storage."""
import json
import sqlite3
import time

import layout

PENALTIES = ("", "+2", "DNF")
MAIN_PROFILE = 1  # the user's own: the default, can't be removed; friends get their own profiles

SCHEMA = """
create table if not exists profiles(id integer primary key, name text not null, created_at integer not null);
create table if not exists sessions(id integer primary key, name text not null, created_at integer not null);
create table if not exists solves(
  id integer primary key, session_id integer not null references sessions(id) on delete cascade,
  time_ms integer not null, penalty text not null default '', scramble text not null default '',
  started_at integer not null, stopped_at integer not null,
  starred integer not null default 0, pb text not null default '', note text not null default '');
create index if not exists solves_by_session on solves(session_id, started_at);
create table if not exists clips(
  id integer primary key, solve_id integer not null references solves(id) on delete cascade,
  camera_id text not null, path text not null, bytes integer not null default 0,
  status text not null default 'pending');
create table if not exists layouts(
  id integer primary key, name text not null unique, boxes_json text not null,
  locked integer not null default 0, active integer not null default 0);
create table if not exists cameras(
  id text primary key, name text not null, kind text not null, device text not null,
  loopback text not null default '', record integer not null default 1,
  slot text not null default 'hidden', settings_json text not null default '{}');
create table if not exists settings(key text primary key, value text not null);
"""


def now_ms():
    return int(time.time() * 1000)


def connect(path):
    con = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
    con.row_factory = sqlite3.Row
    con.execute("pragma journal_mode=wal")
    con.execute("pragma foreign_keys=on")
    con.executescript(SCHEMA)
    if "profile_id" not in [r["name"] for r in con.execute("pragma table_info(sessions)")]:
        con.execute("alter table sessions add column profile_id integer not null default 1")  # old sessions are the main profile's
    if not con.execute("select 1 from profiles").fetchone():
        con.execute("insert into profiles(id, name, created_at) values(?,?,?)", (MAIN_PROFILE, "Me", now_ms()))
    return con  # no session here: the server makes one at the first solve of each run


def get_setting(con, key, default=None):
    r = con.execute("select value from settings where key=?", (key,)).fetchone()
    return r["value"] if r else default


def set_setting(con, key, value):
    con.execute("insert into settings(key, value) values(?,?) on conflict(key) do update set value=excluded.value",
                (key, str(value)))


def profiles(con):
    return [dict(r) for r in con.execute("select * from profiles order by id")]


def add_profile(con, name):
    """No session yet: the server makes one at the profile's first solve."""
    return con.execute("insert into profiles(name, created_at) values(?,?)", (name, now_ms())).lastrowid


def rename_profile(con, profile_id, name):
    """Returns False when there is no such profile."""
    return con.execute("update profiles set name=? where id=?", (name, profile_id)).rowcount > 0


def sessions(con):
    return [dict(r) for r in con.execute(
        "select s.*, (select count(*) from solves where session_id=s.id) as solve_count from sessions s order by s.id")]


def add_session(con, name, profile_id=MAIN_PROFILE):
    if not con.execute("select 1 from profiles where id=?", (profile_id,)).fetchone():
        raise ValueError("no such profile")
    return con.execute("insert into sessions(name, created_at, profile_id) values(?,?,?)",
                       (name, now_ms(), profile_id)).lastrowid


def _check_penalty(p):
    if p not in PENALTIES:
        raise ValueError(f"bad penalty {p!r}")


def add_solve(con, session_id, time_ms, penalty, scramble, started_at, stopped_at, note=""):
    _check_penalty(penalty)
    return con.execute(
        "insert into solves(session_id,time_ms,penalty,scramble,started_at,stopped_at,note) values(?,?,?,?,?,?,?)",
        (session_id, int(time_ms), penalty, scramble, int(started_at), int(stopped_at), note)).lastrowid


def set_penalty(con, solve_id, penalty):
    _check_penalty(penalty)
    con.execute("update solves set penalty=? where id=?", (penalty, solve_id))


def set_star(con, solve_id, starred):
    con.execute("update solves set starred=? where id=?", (1 if starred else 0, solve_id))


def set_pb(con, solve_id, pb):
    con.execute("update solves set pb=? where id=?", (",".join(pb), solve_id))


def solve(con, solve_id):
    r = con.execute("select * from solves where id=?", (solve_id,)).fetchone()
    return dict(r) if r else None


def solves(con, session_id, profile_id=None):
    """session_id None = every session (of profile_id, if given), in time order (Stats "All sessions", Recordings)."""
    if session_id is not None:
        where, args = "where s.session_id=?", (session_id,)
    elif profile_id is not None:
        where, args = "where s.session_id in (select id from sessions where profile_id=?)", (profile_id,)
    else:
        where, args = "", ()
    rows = [dict(r) for r in con.execute(f"select s.* from solves s {where} order by s.started_at, s.id", args)]
    clips = {}
    for c in con.execute(f"select c.* from clips c join solves s on s.id=c.solve_id {where}", args):
        clips.setdefault(c["solve_id"], []).append({"camera_id": c["camera_id"], "path": c["path"], "status": c["status"]})
    for r in rows:
        r["clips"] = clips.get(r["id"], [])
    return rows


def delete_solve(con, solve_id):
    paths = [r["path"] for r in con.execute("select path from clips where solve_id=?", (solve_id,))]
    con.execute("delete from solves where id=?", (solve_id,))
    return paths


def delete_clips(con, solve_id):
    """Drops a solve's video but keeps its time. Returns the clip paths to remove from disk."""
    paths = [r["path"] for r in con.execute("select path from clips where solve_id=?", (solve_id,))]
    con.execute("delete from clips where solve_id=?", (solve_id,))
    return paths


def move_solve(con, solve_id, session_id):
    """Transfer between sessions, and so between profiles (a friend who solved on the wrong profile)."""
    if not con.execute("select 1 from sessions where id=?", (session_id,)).fetchone():
        raise ValueError("no such session")
    con.execute("update solves set session_id=? where id=?", (session_id, solve_id))


def clip_exists(con, clip_id):
    return con.execute("select 1 from clips where id=?", (clip_id,)).fetchone() is not None


def add_clip(con, solve_id, camera_id, path):
    return con.execute("insert into clips(solve_id,camera_id,path) values(?,?,?)", (solve_id, camera_id, path)).lastrowid


def set_clip(con, clip_id, status, nbytes=0):
    con.execute("update clips set status=?, bytes=? where id=?", (status, nbytes, clip_id))


def import_sessions(con, parsed, profile_id=MAIN_PROFILE):
    ids = []
    con.execute("begin")
    try:
        for s in parsed:
            sid = add_session(con, s["name"], profile_id)
            for v in s["solves"]:
                add_solve(con, sid, v["time_ms"], v["penalty"], v["scramble"], v["started_at"], v["started_at"] + v["time_ms"],
                          v.get("note", ""))
            ids.append(sid)
        con.execute("commit")
    except Exception:
        con.execute("rollback")
        raise
    return ids


def _layout_row(r):
    d = dict(r)
    d["boxes"] = json.loads(d.pop("boxes_json"))
    return d


def layouts(con):
    return [_layout_row(r) for r in con.execute("select * from layouts order by id")]


def active_layout(con, cam_ids):
    """The active layout; creates "Default" from the template on first use, adds unseen cameras."""
    r = con.execute("select * from layouts where active=1").fetchone()
    if not r:
        r = con.execute("select * from layouts order by id").fetchone()
        if not r:
            save_layout(con, "Default", layout.default_boxes(cam_ids))
            r = con.execute("select * from layouts order by id").fetchone()
        set_active_layout(con, r["id"])
        r = con.execute("select * from layouts where id=?", (r["id"],)).fetchone()
    lay = _layout_row(r)
    boxes = lay["boxes"]
    for cid in cam_ids:
        boxes = layout.add_camera(boxes, cid)
    if boxes != lay["boxes"]:  # a new camera always shows up, even on a locked layout
        con.execute("update layouts set boxes_json=? where id=?", (json.dumps(boxes), lay["id"]))
        lay["boxes"] = boxes
    return lay


def save_layout(con, name, boxes):
    name = str(name).strip()[:40]
    if not name:
        raise ValueError("name required")
    if con.execute("select 1 from layouts where name=?", (name,)).fetchone():
        raise ValueError(f"a layout called {name!r} exists")
    return con.execute("insert into layouts(name, boxes_json) values(?,?)", (name, json.dumps(layout.clean(boxes)))).lastrowid


def update_layout(con, layout_id, boxes=None, locked=None):
    r = con.execute("select locked from layouts where id=?", (layout_id,)).fetchone()
    if not r:
        raise ValueError("no such layout")
    if locked is not None:
        con.execute("update layouts set locked=? where id=?", (1 if locked else 0, layout_id))
    if boxes is not None:
        if (r["locked"] if locked is None else locked):
            raise ValueError("layout is locked")
        con.execute("update layouts set boxes_json=? where id=?", (json.dumps(layout.clean(boxes)), layout_id))


def set_active_layout(con, layout_id):
    if not con.execute("select 1 from layouts where id=?", (layout_id,)).fetchone():
        raise ValueError("no such layout")
    con.execute("update layouts set active=(id=?)", (layout_id,))


def drop_box(con, box_id):
    """A camera was removed: its box leaves every layout, locked ones too."""
    for r in con.execute("select id, boxes_json from layouts").fetchall():
        boxes = json.loads(r["boxes_json"])
        kept = [b for b in boxes if b["id"] != box_id]
        if len(kept) != len(boxes):
            con.execute("update layouts set boxes_json=? where id=?", (json.dumps(kept), r["id"]))


def delete_layout(con, layout_id):
    if con.execute("select count(*) from layouts").fetchone()[0] <= 1:
        raise ValueError("can't delete the last layout")
    was_active = con.execute("select active from layouts where id=?", (layout_id,)).fetchone()
    con.execute("delete from layouts where id=?", (layout_id,))
    if was_active and was_active[0]:
        set_active_layout(con, con.execute("select id from layouts order by id").fetchone()[0])
