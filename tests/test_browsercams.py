"""Browser camera backend: camera list, pairing, uploads and the composed video. No real camera needed;
cases that need ffmpeg are skipped when it is missing."""
import io
import json
import queue
import shutil
import subprocess
import tempfile
import threading
import time
import unittest
import unittest.mock
import urllib.error
import urllib.request
from pathlib import Path

import browsercams
import compose
import db
import server

FFMPEG = shutil.which("ffmpeg") and shutil.which("ffprobe")
PORT = 8831


def make_mp4(path, seconds=2):
    """A fragmented MP4 like the one MediaRecorder writes (moov first, no index)."""
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                    f"testsrc=size=320x240:rate=30:duration={seconds}", "-c:v", "libx264", "-preset", "ultrafast",
                    "-pix_fmt", "yuv420p", "-movflags", "frag_keyframe+empty_moov", str(path)], check=True)
    return Path(path).read_bytes()


def wait_for(pred, timeout=60):
    end = time.time() + timeout
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.05)
    return False


class Base(unittest.TestCase):
    dir_name = "data"

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.app = server.App(Path(self.tmp.name) / self.dir_name)
        self.cams = self.app.cams = browsercams.BrowserCams(self.app, port=PORT)
        self.events = self.app.hub.subscribe()
        self.ses = db.add_session(self.app.con, "test")

    def tearDown(self):
        self.cams.shutdown()
        self.tmp.cleanup()

    def add(self, cid, kind="local", **kw):
        return self.cams.route("POST", "/api/cams", {"id": cid, "kind": kind, **kw})

    def solve(self, recorded, started_at=10_000, ms=1500):
        sid = db.add_solve(self.app.con, self.ses, ms, "", "R U", started_at, started_at + ms)
        self.cams.on_solve(dict(db.solve(self.app.con, sid), recorded=recorded))
        return sid

    def clips(self, sid):
        return {c["camera_id"]: c for c in self.app.con.execute("select * from clips where solve_id=?", (sid,))}

    def events_named(self, name):
        out = []
        while True:
            try:
                msg = self.events.get_nowait().decode()
            except queue.Empty:
                return out
            if msg.startswith(f"event: {name}\n"):
                out.append(json.loads(msg.split("data: ", 1)[1]))

    def upload(self, sid, cid, raw, t0=8_000, length=None, ext="mp4"):
        qs = {"t0": [str(t0)], "ext": [ext]}
        return self.cams.upload(sid, cid, qs, len(raw) if length is None else length, io.BytesIO(raw))

    def no_part_files(self):
        return not list((self.app.data / "clips").rglob("*.part"))


class Cameras(Base):
    def test_register_patch_delete_camera(self):
        self.assertEqual(self.add("b-0123abcd", name="Desk", label="USB Camera"), ({"ok": True},))
        st = self.cams.route("GET", "/api/cams", {})[0]
        self.assertEqual(st["mode"], "browser")
        self.assertFalse(st["sleeping"])
        self.assertEqual(st["cams"], [{"id": "b-0123abcd", "name": "Desk", "kind": "local", "record": True, "enabled": True,
                                       "facing": "back", "crop": None, "label": "USB Camera"}])
        self.assertEqual(self.cams.route("PATCH", "/api/cams/b-0123abcd",
                                         {"name": "Top", "record": False, "enabled": False, "crop": [0.25, 0, 0.5, 1], "facing": "front"}),
                         ({"ok": True},))
        cam = self.cams.status()[0]
        self.assertEqual((cam["name"], cam["record"], cam["enabled"], cam["crop"], cam["facing"]),
                         ("Top", False, False, [0.25, 0.0, 0.5, 1.0], "front"))
        self.add("b-0123abcd", label="USB Camera 2")  # page re-registers: name, record, crop kept
        cam = self.cams.status()[0]
        self.assertEqual((cam["name"], cam["record"], cam["crop"], cam["label"]), ("Top", False, [0.25, 0.0, 0.5, 1.0], "USB Camera 2"))
        self.assertEqual(self.cams.route("PATCH", "/api/cams/b-0123abcd", {"crop": [0, 0, 0.01, 1]})[1], 400)  # same rule as native
        self.assertEqual(self.cams.route("PATCH", "/api/cams/b-0123abcd", {"facing": "up"})[1], 400)
        self.assertEqual(self.cams.route("PATCH", "/api/cams/b-0123abcd", {"name": "  "})[1], 400)
        self.assertEqual(self.cams.route("PATCH", "/api/cams/b-99999999", {"record": True})[1], 404)
        self.assertIn("cam:b-0123abcd", [b["id"] for b in self.cams.active_layout()["boxes"]])
        self.assertEqual(self.cams.route("DELETE", "/api/cams/b-0123abcd", {}), ({"ok": True},))
        self.assertEqual(self.cams.status(), [])
        pub = self.events_named("cams")
        self.assertEqual(len(pub), 4)  # register, patch, re-register, delete: each publishes the GET payload
        self.assertEqual(set(pub[-1]), {"mode", "cams", "sleeping", "pair"})

    def test_camera_limit_keeps_layouts_saveable(self):
        for n in range(browsercams.MAX_CAMS):
            self.assertEqual(self.add(f"p-{n:08x}", "phone"), ({"ok": True},))
        self.assertEqual(self.add("p-ffffffff", "phone")[1], 409)  # a hostile caller cannot add cameras without end
        self.assertEqual(self.add("p-00000000", "phone", name="Renamed"), ({"ok": True},))  # a known one still updates
        lay = self.cams.active_layout()
        self.assertEqual(len(lay["boxes"]), browsercams.MAX_CAMS + 3)
        self.assertEqual(self.cams.route("PATCH", f"/api/layouts/{lay['id']}", {"boxes": lay["boxes"]}), ({"ok": True},))

    def test_deleted_camera_leaves_no_box_behind(self):
        self.add("b-00000001")
        self.add("b-00000002")
        first = self.cams.active_layout()
        db.save_layout(self.app.con, "Second", first["boxes"])
        db.update_layout(self.app.con, first["id"], locked=True)
        self.cams.route("DELETE", "/api/cams/b-00000001", {})
        boxes = [[b["id"] for b in lay["boxes"]] for lay in db.layouts(self.app.con)]
        self.assertEqual(len(boxes), 2)
        for ids in boxes:
            self.assertNotIn("cam:b-00000001", ids)
            self.assertIn("cam:b-00000002", ids)

    def test_recording_kept_when_ffprobe_is_missing(self):
        nothing = Path(self.tmp.name) / "nothing.mp4"
        with unittest.mock.patch("browsercams.shutil.which", lambda name: None if name == "ffprobe" else "/usr/bin/" + name):
            self.assertTrue(browsercams.playable(nothing))  # cannot be checked: never a reason to delete it
        if FFMPEG:
            self.assertFalse(browsercams.playable(nothing))

    def test_busy_while_a_clip_is_expected(self):
        self.add("b-0123abcd")
        self.assertFalse(self.cams.busy())
        sid = self.solve(["b-0123abcd"])
        self.assertTrue(self.cams.busy())
        self.cams._watchdog(sid)
        self.assertTrue(wait_for(lambda: not self.cams.busy()))

    def test_part_files_of_a_stopped_run_are_removed(self):
        left = self.app.data / "clips" / "7" / "9_b-0123abcd.mp4.part"
        left.parent.mkdir(parents=True)
        left.write_bytes(b"half")
        browsercams.BrowserCams(self.app, port=PORT)
        self.assertFalse(left.exists())

    def test_bad_camera_id_rejected(self):
        for cid in ["laptop", "b-123", "x-0123abcd", "b-0123ABCD", "b-" + "a" * 33, "../b-0123abcd", 5, None]:
            self.assertEqual(self.add(cid)[1], 400, cid)
        self.assertEqual(self.cams.route("POST", "/api/cams", {"id": "p-0123abcd", "kind": "drone"})[1], 400)
        self.assertEqual(self.cams.status(), [])

    def test_pair_id_stable_and_reset(self):
        pair = self.cams.route("GET", "/api/cams", {})[0]["pair"]
        self.assertRegex(pair["id"], r"^[0-9a-f]{32}$")
        owner, name = server.REPO.split("/")  # the repo handle lives only in server.REPO
        self.assertEqual(pair["url"], f"https://{owner}.github.io/{name}/phone/#{pair['id']}")
        self.assertEqual(pair["local_url"], f"http://localhost:{PORT}/phone/#{pair['id']}")
        again = browsercams.BrowserCams(self.app, port=PORT).payload()["pair"]  # next app run: same id
        self.assertEqual(again["id"], pair["id"])
        new = self.cams.route("POST", "/api/pair/reset", {})[0]["pair"]
        self.assertNotEqual(new["id"], pair["id"])
        self.assertEqual(self.cams.payload()["pair"]["id"], new["id"])

    def test_browser_rows_invisible_to_native_table(self):
        self.add("b-0123abcd")
        self.add("p-0123abcd", kind="phone")
        self.assertEqual(self.app.con.execute("select count(*) from cameras").fetchone()[0], 0)
        self.assertEqual(server.pick_backend({}, self.app.con, "win32", False), "browser")  # no native rows: never flips native


class Uploads(Base):
    def setUp(self):
        super().setUp()
        self.add("b-0123abcd")
        self.add("p-0123abcd", kind="phone")

    def test_upload_happy_path_marks_ok(self):
        if not FFMPEG:
            self.skipTest("ffmpeg not installed")
        raw = make_mp4(Path(self.tmp.name) / "rec.mp4")
        sid = self.solve(["b-0123abcd"])
        self.assertEqual(self.upload(sid, "b-0123abcd", raw), ({"ok": True, "status": "ok"},))
        clip = self.clips(sid)["b-0123abcd"]
        self.assertEqual((clip["status"], clip["path"]), ("ok", f"{self.ses}/{sid}_b-0123abcd.mp4"))
        out = self.app.data / "clips" / clip["path"]
        self.assertEqual(clip["bytes"], out.stat().st_size)
        self.assertGreater(browsercams.duration(out), 1.5)
        self.assertTrue(self.no_part_files())
        self.assertIn({"solve_id": sid, "camera_id": "b-0123abcd", "status": "ok"}, self.events_named("clip"))

    def test_upload_without_ffmpeg_kept_as_recorded(self):
        with unittest.mock.patch("browsercams.shutil.which", return_value=None):
            sid = self.solve(["b-0123abcd", "p-0123abcd"])
            self.assertEqual(self.upload(sid, "b-0123abcd", b"webm bytes", ext="webm"), ({"ok": True, "status": "ok"},))
            self.upload(sid, "p-0123abcd", b"mp4 bytes")
        clips = self.clips(sid)
        self.assertNotIn("canvas", clips)  # no composed video without ffmpeg, so no row that can only fail
        self.assertEqual(clips["b-0123abcd"]["path"], f"{self.ses}/{sid}_b-0123abcd.webm")
        self.assertEqual((self.app.data / "clips" / clips["b-0123abcd"]["path"]).read_bytes(), b"webm bytes")
        self.assertEqual([b["message"] for b in self.events_named("banner")], ["Install ffmpeg to get the combined video"])
        self.assertTrue(self.no_part_files())

    def test_upload_short_body_fails_and_cleans_part(self):
        sid = self.solve(["b-0123abcd", "p-0123abcd"])
        self.assertEqual(self.upload(sid, "b-0123abcd", b"x" * 100, length=100_000)[1], 400)
        clips = self.clips(sid)
        self.assertEqual(clips["b-0123abcd"]["status"], "failed")
        self.assertEqual(clips["p-0123abcd"]["status"], "pending")  # the other camera is unaffected
        self.assertTrue(self.no_part_files())
        self.assertFalse((self.app.data / "clips" / f"{self.ses}/{sid}_b-0123abcd.mp4").exists())
        self.assertEqual(self.upload(sid, "b-0123abcd", b"x" * 100)[1], 409)  # no retry over a failed clip

    def test_upload_unknown_solve_404(self):
        self.assertEqual(self.upload(9999, "b-0123abcd", b"x")[1], 404)

    def test_upload_without_pending_409(self):
        sid = self.solve(["b-0123abcd"])
        self.assertEqual(self.upload(sid, "p-0123abcd", b"x")[1], 409)  # camera did not record this solve
        self.assertEqual(self.upload(sid, "b-99999999", b"x")[1], 409)  # unknown camera
        other = db.add_solve(self.app.con, self.ses, 1000, "", "", 50_000, 51_000)  # solve with no recording at all
        self.assertEqual(self.upload(other, "b-0123abcd", b"x")[1], 409)
        self.upload(sid, "b-0123abcd", b"not a video")
        self.assertEqual(self.upload(sid, "b-0123abcd", b"x")[1], 409)  # repeated
        self.assertNotIn("p-0123abcd", self.clips(sid))

    def test_upload_too_large_413(self):
        sid = self.solve(["b-0123abcd", "p-0123abcd"])
        self.assertEqual(self.upload(sid, "b-0123abcd", b"", length=browsercams.MAX_BYTES + 1)[1], 413)
        self.assertEqual(self.clips(sid)["b-0123abcd"]["status"], "failed")
        self.assertEqual(self.clips(sid)["p-0123abcd"]["status"], "pending")
        self.assertEqual(self.upload(sid, "p-0123abcd", b"x", length=0)[1], 411)
        self.assertTrue(self.no_part_files())

    def test_upload_bad_query_400(self):
        sid = self.solve(["b-0123abcd", "p-0123abcd"])
        self.assertEqual(self.cams.upload(sid, "b-0123abcd", {}, 1, io.BytesIO(b"x"))[1], 400)  # no t0
        self.assertEqual(self.upload(sid, "p-0123abcd", b"x", ext="exe")[1], 400)
        self.assertEqual({c["status"] for c in self.clips(sid).values() if c["camera_id"] != "canvas"}, {"failed"})

    def test_upload_low_disk_507(self):
        sid = self.solve(["b-0123abcd"])
        old = browsercams.MIN_FREE
        browsercams.MIN_FREE = 1 << 62
        try:
            self.assertEqual(self.upload(sid, "b-0123abcd", b"x")[1], 507)
        finally:
            browsercams.MIN_FREE = old
        self.assertEqual(self.clips(sid)["b-0123abcd"]["status"], "failed")
        self.assertTrue(self.events_named("banner"))
        self.assertTrue(self.no_part_files())

    def test_watchdog_fails_missing_clip(self):
        sid = self.solve(["b-0123abcd", "p-0123abcd"])
        if FFMPEG:
            self.upload(sid, "b-0123abcd", make_mp4(Path(self.tmp.name) / "rec.mp4", 4), t0=8_000)
        self.cams._watchdog(sid)  # what the 60 s timer does
        clips = self.clips(sid)
        self.assertEqual(clips["p-0123abcd"]["status"], "failed")
        self.assertEqual(self.upload(sid, "p-0123abcd", b"x")[1], 409)  # too late now
        if FFMPEG:
            self.assertEqual(clips["b-0123abcd"]["status"], "ok")
            self.assertTrue(wait_for(lambda: self.clips(sid)["canvas"]["status"] != "pending"))
            self.assertEqual(self.clips(sid)["canvas"]["status"], "ok")  # composed with what arrived
        self.assertTrue(wait_for(lambda: not self.cams.busy()))  # the server may stop now

    def test_compose_runs_after_last_clip(self):
        if not FFMPEG:
            self.skipTest("ffmpeg not installed")
        raw = make_mp4(Path(self.tmp.name) / "rec.mp4", 4)
        sid = self.solve(["b-0123abcd", "p-0123abcd"])  # solve 10.0 s .. 11.5 s, recordings start at 8.0 s
        self.upload(sid, "b-0123abcd", raw)
        time.sleep(0.3)
        self.assertEqual(self.clips(sid)["canvas"]["status"], "pending")  # still waiting for the phone
        self.upload(sid, "p-0123abcd", raw, ext="mp4")
        self.assertTrue(wait_for(lambda: self.clips(sid)["canvas"]["status"] != "pending"))
        canvas = self.clips(sid)["canvas"]
        self.assertEqual(canvas["status"], "ok")
        out = self.app.data / "clips" / canvas["path"]
        info = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height:format=duration", "-of", "compact",
                               str(out)], capture_output=True, text=True).stdout
        self.assertIn("width=1920|height=1080", info)
        # from the first camera frame (2 s before the solve: no black lead-in) + 1.5 s + 2 s after
        self.assertAlmostEqual(float(info.split("duration=")[1].split()[0]), 5.5, delta=0.15)


class NoTextFilter(Base):
    def test_ffmpeg_without_text_still_gives_a_combined_video(self):
        """Homebrew's plain ffmpeg on macOS has no drawtext filter: the video is made without the time, and the page is told once."""
        if not FFMPEG:
            self.skipTest("ffmpeg not installed")
        raw = make_mp4(Path(self.tmp.name) / "rec.mp4", 4)
        self.add("b-0123abcd")
        asked = []
        real = compose.ffmpeg_args

        def spy(*a, **kw):
            asked.append(kw.get("text"))
            return real(*a, **kw)

        with unittest.mock.patch.object(compose, "has_drawtext", return_value=False), \
                unittest.mock.patch.object(compose, "ffmpeg_args", side_effect=spy):
            for _ in range(2):
                sid = self.solve(["b-0123abcd"])
                self.upload(sid, "b-0123abcd", raw)
                self.assertTrue(wait_for(lambda: self.clips(sid)["canvas"]["status"] != "pending"))
                self.assertEqual(self.clips(sid)["canvas"]["status"], "ok")
        self.assertEqual(asked, [False, False])
        self.assertEqual([e["message"] for e in self.events_named("banner")], [compose.NO_TEXT])  # once, not per solve


class Paths(Base):
    dir_name = "José O'Neil dir"

    def test_paths_with_spaces_and_apostrophe(self):
        if not FFMPEG:
            self.skipTest("ffmpeg not installed")
        raw = make_mp4(Path(self.tmp.name) / "rec.mp4", 4)
        httpd = server.make_server(self.app.data, port=PORT)
        httpd.app.cams = cams = browsercams.BrowserCams(httpd.app, port=PORT)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{PORT}"

        def call(method, path, body):
            req = urllib.request.Request(base + path, data=body if isinstance(body, bytes) else json.dumps(body).encode(), method=method)
            try:
                with urllib.request.urlopen(req) as r:
                    return r.status, json.loads(r.read())
            except urllib.error.HTTPError as e:
                return e.code, json.loads(e.read())

        try:
            self.assertEqual(call("POST", "/api/cams", {"id": "b-0123abcd", "kind": "local"})[0], 200)
            ses = db.add_session(httpd.app.con, "t")
            st, body = call("POST", "/api/solves", {"session_id": ses, "time_ms": 1500, "started_at": 10_000, "stopped_at": 11_500,
                                                    "recorded": ["b-0123abcd"]})
            self.assertEqual(st, 200, body)
            sid = body["id"]
            self.assertEqual(call("POST", f"/api/solves/{sid}/clips/b-0123abcd?t0=8000&ext=mp4", raw), (200, {"ok": True, "status": "ok"}))
            clips = lambda: {c["camera_id"]: c["status"] for c in httpd.app.con.execute("select * from clips where solve_id=?", (sid,))}
            self.assertTrue(wait_for(lambda: clips()["canvas"] != "pending"))
            self.assertEqual(clips(), {"b-0123abcd": "ok", "canvas": "ok"})
            self.assertIn("O'Neil", str(httpd.app.data))
        finally:
            cams.shutdown()
            httpd.shutdown()
            httpd.server_close()


class Font(unittest.TestCase):
    def test_fontfile_is_relative(self):
        self.assertTrue((compose.FONT_DIR / compose.FONT_FILE).is_file())
        import layout
        args = compose.ffmpeg_args([], layout.default_boxes([]), {"stats": "s", "pb": "p"}, {"started_at": 5000, "stopped_at": 6000}, "/o.mp4")
        graph = args[args.index("-filter_complex") + 1]
        self.assertIn("fontfile='Geist-Light.ttf'", graph)
        self.assertNotIn(str(Path.home()), graph)


if __name__ == "__main__":
    unittest.main()
