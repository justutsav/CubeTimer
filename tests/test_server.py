import json
import os
import subprocess
import sys
import tempfile
import socket
import threading
import time
import unittest
import urllib.error
import urllib.request
from collections import deque
from pathlib import Path
from unittest import mock

import server


def call(base, method, path, body=None, headers=None):
    data = None if body is None else (body if isinstance(body, bytes) else json.dumps(body).encode())
    req = urllib.request.Request(base + path, data=data, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(req) as r:
            raw = r.read()
            ctype = r.headers.get("Content-Type", "")
            return r.status, (json.loads(raw) if ctype.startswith("application/json") else raw), r.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers


class Server(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.data = Path(self.tmp.name)
        self.httpd = server.make_server(self.data, port=0)
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.base = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        self.sid = call(self.base, "POST", "/api/sessions", {"name": "Main"})[1]["id"]  # no session exists before

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.tmp.cleanup()

    def solve(self, ms, t):
        return call(self.base, "POST", "/api/solves", {"session_id": self.sid, "time_ms": ms, "penalty": "",
                                                       "scramble": "R U", "started_at": t, "stopped_at": t + ms})

    def test_create_and_list(self):
        st, body, _ = self.solve(12000, 1000)
        self.assertEqual(st, 200)
        self.assertEqual(body["pb"], ["single"])
        st, body, _ = call(self.base, "GET", f"/api/solves?session={self.sid}")
        self.assertEqual(len(body["solves"]), 1)
        self.assertIsNone(body["solves"][0]["ao5"])
        self.assertEqual(body["solves"][0]["starred"], 1)  # PB auto-starred

    def test_patch_dnf_changes_summary(self):
        a = self.solve(10000, 1000)[1]["id"]
        self.solve(20000, 50000)
        call(self.base, "PATCH", f"/api/solves/{a}", {"penalty": "DNF"})
        s = call(self.base, "GET", f"/api/solves?session={self.sid}")[1]["summary"]
        self.assertEqual(s["mean"], 20000)
        self.assertEqual(s["best"], 20000)

    def test_bad_input_is_400(self):
        st, _, _ = call(self.base, "POST", "/api/solves", {"session_id": self.sid, "time_ms": "x"})
        self.assertEqual(st, 400)

    def test_all_sessions_combined_in_time_order(self):
        other = call(self.base, "POST", "/api/sessions", {"name": "Day 2"})[1]["id"]
        self.solve(20000, 1000)
        call(self.base, "POST", "/api/solves", {"session_id": other, "time_ms": 10000, "penalty": "", "scramble": "",
                                                "started_at": 500, "stopped_at": 10500})
        body = call(self.base, "GET", "/api/solves?session=all")[1]
        self.assertEqual([s["time_ms"] for s in body["solves"]], [10000, 20000])
        self.assertEqual(body["summary"]["count"], 2)
        self.assertEqual(body["summary"]["best"], 10000)

    def test_delete(self):
        a = self.solve(10000, 1000)[1]["id"]
        self.assertEqual(call(self.base, "DELETE", f"/api/solves/{a}")[0], 200)
        self.assertEqual(call(self.base, "GET", f"/api/solves?session={self.sid}")[1]["solves"], [])

    def test_delete_video_keeps_solve(self):
        a = self.solve(10000, 1000)[1]["id"]
        clips = self.data / "clips" / "1"
        clips.mkdir(parents=True)
        (clips / "x.mp4").write_bytes(b"v")
        with self.httpd.app.lock:
            server.db.add_clip(self.httpd.app.con, a, "laptop", "1/x.mp4")
            server.db.add_clip(self.httpd.app.con, a, "phone", "")  # failed clip: no file
        self.assertEqual(call(self.base, "DELETE", f"/api/solves/{a}/clips")[0], 200)
        self.assertFalse((clips / "x.mp4").exists())
        self.assertTrue((self.data / "clips").is_dir())
        rows = call(self.base, "GET", f"/api/solves?session={self.sid}")[1]["solves"]
        self.assertEqual([(r["id"], r["clips"]) for r in rows], [(a, [])])

    def test_delete_solve_with_failed_clip(self):
        a = self.solve(10000, 1000)[1]["id"]
        with self.httpd.app.lock:
            server.db.add_clip(self.httpd.app.con, a, "phone", "")
        self.assertEqual(call(self.base, "DELETE", f"/api/solves/{a}")[0], 200)
        self.assertTrue((self.data / "clips").is_dir())

    def test_profiles_and_transfer(self):
        st, body, _ = call(self.base, "POST", "/api/profiles", {"name": "Friend"})
        self.assertEqual(st, 200)
        self.assertEqual(list(body), ["id"])
        pid = body["id"]
        theirs = call(self.base, "POST", "/api/sessions", {"name": "Day 1", "profile_id": pid})[1]["id"]
        names = [p["name"] for p in call(self.base, "GET", "/api/profiles")[1]["profiles"]]
        self.assertEqual(names, ["Me", "Friend"])
        a = self.solve(9000, 1000)[1]["id"]
        self.assertEqual(call(self.base, "PATCH", f"/api/solves/{a}", {"session_id": theirs})[0], 200)
        mine = call(self.base, "GET", "/api/solves?session=all&profile=1")[1]
        self.assertEqual(mine["solves"], [])
        theirs_all = call(self.base, "GET", f"/api/solves?session=all&profile={pid}")[1]
        self.assertEqual([s["id"] for s in theirs_all["solves"]], [a])
        self.assertEqual(call(self.base, "PATCH", f"/api/solves/{a}", {"session_id": 999})[0], 400)
        st, body, _ = call(self.base, "POST", "/api/sessions", {"name": "Day 2", "profile_id": pid})
        sess = {s["id"]: s["profile_id"] for s in call(self.base, "GET", "/api/sessions")[1]["sessions"]}
        self.assertEqual(sess[body["id"]], pid)
        self.assertEqual(call(self.base, "POST", "/api/sessions", {"name": "x", "profile_id": 999})[0], 400)

    def test_range_on_clip(self):
        (self.data / "clips").mkdir(exist_ok=True)
        (self.data / "clips" / "a.mp4").write_bytes(bytes(range(100)))
        st, body, h = call(self.base, "GET", "/clips/a.mp4", headers={"Range": "bytes=0-9"})
        self.assertEqual(st, 206)
        self.assertEqual(body, bytes(range(10)))
        self.assertEqual(h["Content-Range"], "bytes 0-9/100")

    def test_traversal_blocked(self):
        st, _, _ = call(self.base, "GET", "/clips/../cube.db")
        self.assertEqual(st, 404)
        st, _, _ = call(self.base, "GET", "/clips/%2e%2e/cube.db")
        self.assertEqual(st, 404)

    def test_import_cstimer(self):
        txt = json.dumps({"session1": [[[0, 11000], "R", "", 1700000000]]}).encode()
        st, body, _ = call(self.base, "POST", "/api/import", txt)
        self.assertEqual(st, 200)
        self.assertEqual(len(body["session_ids"]), 1)

    def test_import_into_current_profile(self):
        pid = call(self.base, "POST", "/api/profiles", {"name": "Friend"})[1]["id"]
        txt = json.dumps({"session1": [[[0, 11000], "R", "", 1700000000]]}).encode()
        sid = call(self.base, "POST", f"/api/import?profile={pid}", txt)[1]["session_ids"][0]
        sess = {x["id"]: x["profile_id"] for x in call(self.base, "GET", "/api/sessions")[1]["sessions"]}
        self.assertEqual(sess[sid], pid)
        self.assertEqual(call(self.base, "POST", "/api/import?profile=999", txt)[0], 400)
        self.assertEqual(len(call(self.base, "GET", "/api/sessions")[1]["sessions"]), 2)  # failed import rolled back

    def test_foreign_host_rejected(self):
        st, _, _ = call(self.base, "GET", "/api/sessions", headers={"Host": "evil.example:8765"})
        self.assertEqual(st, 403)

    def test_foreign_origin_post_rejected(self):
        st, _, _ = call(self.base, "POST", "/api/sessions", {"name": "x"}, headers={"Origin": "http://evil.example"})
        self.assertEqual(st, 403)

    def test_other_site_cannot_embed_or_listen(self):
        (self.data / "clips" / "c.mp4").write_bytes(b"x")
        for site in ("cross-site", "same-site"):
            for path in ("/clips/c.mp4", "/events", "/api/solves?session=all", "/web/index.html"):
                self.assertEqual(call(self.base, "GET", path, headers={"Sec-Fetch-Site": site})[0], 403, (site, path))
        for site in ("same-origin", "none"):
            self.assertEqual(call(self.base, "GET", "/clips/c.mp4", headers={"Sec-Fetch-Site": site})[0], 200)
        # a link on another site may open the app's front page, and nothing else
        link = {"Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate"}
        self.assertEqual(call(self.base, "GET", "/", headers=link)[0], 200)
        self.assertEqual(call(self.base, "GET", "/clips/c.mp4", headers=link)[0], 403)
        self.assertEqual(call(self.base, "POST", "/api/bye", b"", headers=link)[0], 403)

    def test_refused_request_body_is_never_read(self):
        port = self.httpd.server_address[1]
        heads = {  # 500 MB announced, none sent: an answer must come anyway, then the connection closes
            b"403": f"POST /api/bye HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://evil.example\r\nContent-Length: 500000000\r\n\r\n",
            b"400": f"POST /api/sessions HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: 500000000\r\n\r\n",
            b"400 ": f"POST /api/sessions HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nContent-Length: -5\r\n\r\n",
        }
        for status, head in heads.items():
            with socket.create_connection(("127.0.0.1", port), timeout=5) as s:
                s.sendall(head.encode())
                raw = b""
                while chunk := s.recv(65536):  # ends when the server closes the connection
                    raw += chunk
            self.assertIn(status.strip(), raw.split(b"\r\n")[0])
        self.assertEqual(call(self.base, "GET", "/api/app")[0], 200)

    def test_pending_clip_of_a_stopped_run_becomes_failed(self):
        sid = self.solve(9000, 1000)[1]["id"]
        with self.httpd.app.lock:
            server.db.add_clip(self.httpd.app.con, sid, "canvas", "1/1_canvas.mp4")
        again = server.App(self.data)  # the next run opens the same database
        self.assertEqual([r["status"] for r in again.con.execute("select status from clips")], ["failed"])
        again.con.close()

    def test_delete_answers_when_a_clip_file_cannot_be_removed(self):
        sid = self.solve(9000, 1000)[1]["id"]
        with self.httpd.app.lock:
            server.db.add_clip(self.httpd.app.con, sid, "b-1", "1/x.mp4")
        with mock.patch.object(Path, "unlink", side_effect=PermissionError("in use")):  # Windows: open in a player
            self.assertEqual(call(self.base, "DELETE", f"/api/solves/{sid}/clips")[0], 200)
            self.assertEqual(call(self.base, "DELETE", f"/api/solves/{sid}")[0], 200)
        self.assertEqual(call(self.base, "GET", f"/api/solves?session={self.sid}")[1]["solves"], [])

    def test_own_origin_post_allowed(self):
        port = self.httpd.server_address[1]
        st, _, _ = call(self.base, "POST", "/api/sessions", {"name": "x"},
                        headers={"Origin": f"http://localhost:{port}", "Content-Type": "application/json"})
        self.assertEqual(st, 200)

    def test_js_served_as_javascript(self):
        for name, ctype in (("m.js", "text/javascript; charset=utf-8"), ("x.unknownext", "application/octet-stream")):
            (self.data / "clips" / name).write_bytes(b"x")
            self.assertEqual(call(self.base, "GET", f"/clips/{name}")[2]["Content-Type"], ctype)

    def test_app_info(self):
        st, body, _ = call(self.base, "GET", "/api/app")
        self.assertEqual(st, 200)
        self.assertEqual(body, {"version": "1.0.0", "mode": "none", "platform": sys.platform, "repo": server.REPO})

    def test_phone_page_and_upload_hook(self):
        old = server.PHONE
        server.PHONE = self.data / "phone"
        server.PHONE.mkdir()
        (server.PHONE / "index.html").write_text("<p>phone</p>")
        try:
            st, body, h = call(self.base, "GET", "/phone/")
        finally:
            server.PHONE = old
        self.assertEqual((st, body, h["Content-Type"]), (200, b"<p>phone</p>", "text/html; charset=utf-8"))
        self.assertEqual(call(self.base, "POST", "/api/solves/1/clips/b-0011aabb", b"vid")[0], 404)  # no upload hook

        class Up(server.NoCams):
            def upload(self, solve_id, cam_id, qs, length, rfile):
                self.got = (solve_id, cam_id, qs, length, rfile.read(length))
                return ({"ok": True},) if length else ({"error": "length required"}, 411)
        cams = self.httpd.app.cams = Up()
        st, body, _ = call(self.base, "POST", "/api/solves/7/clips/b-0011aabb?t0=5", b"vid")
        self.assertEqual((st, body), (200, {"ok": True}))
        self.assertEqual(cams.got, (7, "b-0011aabb", {"t0": ["5"]}, 3, b"vid"))

    def psolve(self, pid, ms, t, **extra):
        return call(self.base, "POST", "/api/solves", {"profile_id": pid, "time_ms": ms, "penalty": "", "scramble": "R",
                                                       "started_at": t, "stopped_at": t + ms, **extra})[1]

    def current(self, pid):
        return call(self.base, "GET", f"/api/solves?session=current&profile={pid}")[1]

    def test_session_created_on_first_solve_only(self):
        class Rec(server.NoCams):
            def on_solve(self, row):
                self.row = row
        cams = self.httpd.app.cams = Rec()
        pid = call(self.base, "POST", "/api/profiles", {"name": "Friend"})[1]["id"]
        mine = lambda: [x for x in call(self.base, "GET", "/api/sessions")[1]["sessions"] if x["profile_id"] == pid]
        self.assertEqual(mine(), [])
        self.assertIsNone(self.current(pid)["session_id"])
        self.assertEqual(mine(), [])  # looking does not create one
        a = self.psolve(pid, 10000, 1000, recorded=["b-0011aabb"])
        self.assertEqual(cams.row["recorded"], ["b-0011aabb"])
        b = self.psolve(pid, 11000, 20000)
        self.assertEqual(cams.row["recorded"], [])
        self.assertEqual(a["session_id"], b["session_id"])
        self.assertEqual([(x["id"], x["solve_count"]) for x in mine()], [(a["session_id"], 2)])
        name = mine()[0]["name"]
        self.assertRegex(name, r"^\d{1,2} [A-Z][a-z]{2} \d{4}, \d\d:\d\d$")
        bad = call(self.base, "POST", "/api/solves", {"profile_id": pid, "time_ms": 1, "started_at": 0, "stopped_at": 1,
                                                      "recorded": "x"})
        self.assertEqual(bad[0], 400)  # nothing saved
        self.assertEqual(mine()[0]["solve_count"], 2)
        st, body, _ = call(self.base, "POST", "/api/solves", {"profile_id": 999, "time_ms": 1, "started_at": 0, "stopped_at": 1})
        self.assertEqual(st, 400)

    def test_two_profiles_get_own_sessions(self):
        pid = call(self.base, "POST", "/api/profiles", {"name": "Friend"})[1]["id"]
        me = [self.psolve(1, 12000, 1000), self.psolve(pid, 10000, 2000), self.psolve(1, 13000, 3000),
              self.psolve(pid, 9000, 4000)]
        self.assertEqual(len({me[0]["session_id"], me[1]["session_id"]}), 2)
        self.assertEqual(me[0]["session_id"], me[2]["session_id"])
        self.assertEqual([r["pb"] for r in me], [["single"], ["single"], [], ["single"]])  # PB per profile
        a, b = self.current(1), self.current(pid)
        self.assertEqual([s["time_ms"] for s in a["solves"]], [12000, 13000])
        self.assertEqual((a["summary"]["pb_single"], b["summary"]["pb_single"]), (12000, 9000))

    def test_moved_solve_changes_pb_owner(self):
        pid = call(self.base, "POST", "/api/profiles", {"name": "Friend"})[1]["id"]
        fast = self.psolve(1, 8000, 1000)  # the friend solved on my profile
        self.psolve(1, 12000, 2000)
        theirs = self.psolve(pid, 10000, 3000)["session_id"]
        self.assertEqual(self.current(1)["summary"]["pb_single"], 8000)
        self.assertEqual(call(self.base, "PATCH", f"/api/solves/{fast['id']}", {"session_id": theirs})[0], 200)
        mine, friend = self.current(1), self.current(pid)
        self.assertEqual((mine["summary"]["pb_single"], friend["summary"]["pb_single"]), (12000, 8000))
        self.assertEqual({s["id"]: s["pb_now"] for s in friend["solves"]}[fast["id"]], ["single"])
        self.assertEqual(mine["solves"][0]["pb_now"], ["single"])  # 12 s is now my best

    def test_current_session_empty_payload(self):
        self.solve(9000, 1000)  # an older session of profile 1
        body = self.current(1)
        self.assertEqual((body["solves"], body["session_id"]), ([], None))
        s = body["summary"]
        self.assertEqual((s["count"], s["best"], s["ao5"], s["pb_single"], s["pb_ao5"]), (0, None, None, 9000, None))
        st, _, _ = call(self.base, "GET", "/api/solves?session=current&profile=x")
        self.assertEqual(st, 400)

    def test_sessions_list_has_solve_count(self):
        self.solve(9000, 1000)
        self.solve(9000, 2000)
        rows = call(self.base, "GET", "/api/sessions")[1]["sessions"]
        self.assertEqual([(r["id"], r["solve_count"]) for r in rows], [(self.sid, 2)])

    def test_rename_profile(self):
        ok = call(self.base, "PATCH", "/api/profiles/1", {"name": "  Ann  "})
        self.assertEqual(ok[:2], (200, {"ok": True}))
        self.assertEqual(call(self.base, "GET", "/api/profiles")[1]["profiles"][0]["name"], "Ann")
        for bad in ({"name": "   "}, {"name": "x" * 41}, {"name": 5}, {}):
            self.assertEqual(call(self.base, "PATCH", "/api/profiles/1", bad)[0], 400, bad)
        self.assertEqual(call(self.base, "PATCH", "/api/profiles/1", {"name": "x" * 40})[0], 200)
        self.assertEqual(call(self.base, "PATCH", "/api/profiles/999", {"name": "x"})[0], 404)

    def test_prefs_whitelist(self):
        self.assertEqual(call(self.base, "GET", "/api/prefs")[1], {})
        self.assertEqual(call(self.base, "PATCH", "/api/prefs", {"onboarded": True})[1], {"onboarded": True})
        both = {"onboarded": True, "theme": "dark"}
        self.assertEqual(call(self.base, "PATCH", "/api/prefs", {"theme": "dark"})[1], both)
        for bad in ({"theme": "pink"}, {"onboarded": 1}, {"tour_done": "yes"}, {"x": True}, {"theme": "dark", "x": 1}):
            self.assertEqual(call(self.base, "PATCH", "/api/prefs", bad)[0], 400, bad)
        self.assertEqual(call(self.base, "GET", "/api/prefs")[1], both)  # a refused patch changes nothing

    def test_report_endpoint(self):
        self.httpd.app.log.extend([f"started from {Path.home()}/CubeTimer", "phone 10.0.0.7 joined"])
        with mock.patch.object(server.webbrowser, "open") as opened:
            st, body, _ = call(self.base, "POST", "/api/report", {"description": "Clip missing", "browser": "Chrome 156"})
            self.assertEqual(st, 200)
            opened.assert_not_called()
            self.assertIn("Chrome 156", body["text"])
            self.assertNotIn(str(Path.home()), body["text"])
            self.assertNotIn("10.0.0.7", body["text"])
            self.assertTrue(body["url"].startswith(f"https://github.com/{server.REPO}/issues/new?template=app-report.md"))
            call(self.base, "POST", "/api/report", {"description": "x", "open": True})
            opened.assert_called_once()
        self.assertEqual(call(self.base, "POST", "/api/report", {"description": 5})[0], 400)

    def test_scramble_and_index(self):
        self.assertEqual(len(call(self.base, "GET", "/api/scramble")[1]["scramble"].split()), 20)
        st, body, _ = call(self.base, "GET", "/")
        self.assertEqual(st, 200)


class IdleExit(unittest.TestCase):
    def test_idle_exit_after_bye(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
            httpd = server.make_server(d, port=0)
            serving = threading.Thread(target=httpd.serve_forever, daemon=True)
            serving.start()
            port = httpd.server_address[1]
            server.watch_idle(httpd)
            page = socket.create_connection(("127.0.0.1", port), timeout=5)
            try:
                page.sendall(f"GET /events HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n".encode())
                got = b""
                while b"event: cams" not in got:  # headers and the first event may come in separate packets
                    chunk = page.recv(4096)
                    self.assertTrue(chunk)
                    got += chunk
                time.sleep(1)
                self.assertTrue(serving.is_alive())  # a page is open
                self.assertEqual(call(f"http://127.0.0.1:{port}", "POST", "/api/bye", b"")[0], 200)
            finally:
                page.close()
            t0 = time.monotonic()
            serving.join(15)
            stopped = time.monotonic() - t0
            httpd.server_close()
            self.assertFalse(serving.is_alive())
            self.assertLess(stopped, 15)

    def test_log_tee_keeps_last_lines(self):
        lines, out = deque(maxlen=2), []

        class Sink:
            def write(self, s):
                out.append(s)
                return len(s)
        tee = server.LogTee(Sink(), lines)
        print("one", file=tee)
        tee.write("two\nthree\nfou")
        self.assertEqual(list(lines), ["two", "three"])
        tee.write("r\n")
        self.assertEqual((list(lines), "".join(out)), (["three", "four"], "one\ntwo\nthree\nfour\n"))


class PickBackend(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.con = server.db.connect(str(Path(self.tmp.name) / "t.db"))

    def tearDown(self):
        self.con.close()
        self.tmp.cleanup()

    def native_row(self):
        self.con.execute("insert into cameras(id,name,kind,device) values('laptop','Laptop cam','webcam','/dev/video0')")

    def test_pick_backend_env_wins(self):
        self.native_row()
        self.assertEqual(server.pick_backend({"CUBETIMER_CAMERAS": "browser"}, self.con, "linux", True), "browser")
        self.assertIsNone(server.db.get_setting(self.con, "backend"))  # forced, not stored
        self.assertEqual(server.pick_backend({"CUBETIMER_CAMERAS": "bogus"}, self.con, "linux", True), "native")

    def test_pick_backend_existing_native_rows_stay_native(self):
        self.native_row()
        self.assertEqual(server.pick_backend({}, self.con, "linux", False), "native")  # setup missing: still native
        self.assertEqual(server.db.get_setting(self.con, "backend"), "native")

    def test_pick_backend_new_linux_without_setup_is_browser(self):
        self.assertEqual(server.pick_backend({}, self.con, "linux", False), "browser")
        self.assertEqual(server.pick_backend({}, self.con, "linux", True), "browser")  # stored: sticky
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
            con = server.db.connect(str(Path(d) / "t.db"))
            self.assertEqual(server.pick_backend({}, con, "linux", True), "native")
            con.close()

    def test_pick_backend_windows_is_browser(self):
        self.assertEqual(server.pick_backend({}, self.con, "win32", True), "browser")
        self.assertEqual(server.db.get_setting(self.con, "backend"), "browser")


class FullFfmpegOnMac(unittest.TestCase):
    def test_keg_folder_goes_first_on_the_path(self):
        arm, intel = "/opt/homebrew/opt/ffmpeg-full/bin", "/usr/local/opt/ffmpeg-full/bin"
        env = {"PATH": "/usr/bin"}
        server.prefer_full_ffmpeg(env, "darwin", lambda d: d == arm)
        self.assertEqual(env["PATH"], os.pathsep.join([arm, "/usr/bin"]))
        env = {"PATH": "/usr/bin"}
        server.prefer_full_ffmpeg(env, "darwin", lambda d: d == intel)
        self.assertEqual(env["PATH"], os.pathsep.join([intel, "/usr/bin"]))
        for platform, there in (("darwin", False), ("linux", True), ("win32", True)):  # not installed, or not a Mac
            env = {"PATH": "/usr/bin"}
            server.prefer_full_ffmpeg(env, platform, lambda d: there)
            self.assertEqual(env, {"PATH": "/usr/bin"})


@unittest.skipUnless(sys.platform.startswith("linux"), "reads /proc, and run.sh is the Linux launcher")
class StartedInBackground(unittest.TestCase):
    def test_camera_children_can_be_stopped_with_sigint(self):
        """run.sh starts the server with '&', which hands it SIGINT ignored; scrcpy inherited that and every
        camera stop waited 6 s for SIGKILL. The server must undo it before starting cameras."""
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
            env = {**os.environ, "CUBETIMER_DATA": d, "CUBETIMER_PORT": "8801", "CUBETIMER_NO_DISCOVER": "1",
                   "CUBETIMER_CAMERAS": "browser"}
            script = (f"python3 {Path(server.__file__).resolve()} > {d}/log 2>&1 & pid=$!; "
                      f"for i in $(seq 100); do grep -q 'Cube Timer on' {d}/log && break; sleep 0.1; done; "
                      "grep SigIgn /proc/$pid/status; kill $pid; wait $pid")
            out = subprocess.run(["bash", "-c", script], env=env, capture_output=True, text=True, timeout=30).stdout
        self.assertIn("SigIgn", out)
        self.assertFalse(int(out.split()[1], 16) & 2)  # bit 1 = SIGINT


if __name__ == "__main__":
    unittest.main()
