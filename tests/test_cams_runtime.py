"""Cams behaviour with fake child processes (no cameras, no adb)."""
import json
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

if not sys.platform.startswith("linux"):
    raise unittest.SkipTest("native cameras are Linux only")

import cameras
import db
import layoutapi
import server


class FakeCams(cameras.Cams):
    script = "echo out_time_us=500000; sleep 30"
    viewfinders = 0
    asks = 0

    def _open_viewfinder(self, cam):
        FakeCams.viewfinders += 1

    def _ask(self, cam):
        FakeCams.asks += 1

    def _cmd(self, cam, take):
        if take:
            take.write_bytes(b"x")
        return ["sh", "-c", self.script]


def wait_for(pred, timeout=5):
    end = time.time() + timeout
    while time.time() < end:
        if pred():
            return True
        time.sleep(0.05)
    return False


class Runtime(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.app = server.App(Path(self.tmp.name))
        self.events = []
        self.app.hub.publish = lambda ev, data: self.events.append((ev, data))
        self.cams = FakeCams(self.app, discover=False, loop=False)
        self.cam = self.cams.cams["laptop"]

    def tearDown(self):
        FakeCams.script = "echo out_time_us=500000; sleep 30"
        self.cams.shutdown()
        self.tmp.cleanup()

    def banners(self):
        return [d for e, d in self.events if e == "banner"]

    def test_stop_then_start_has_no_spurious_error(self):
        self.cams.recording_wanted = True  # takes exist only while recording
        self.cams.start("laptop")
        self.assertTrue(wait_for(lambda: self.cam.state == "live"))
        first = self.cam.takes[-1]
        run1 = self.cam.status()["run"]
        self.cams.stop("laptop")
        time.sleep(0.01)
        self.cams.start("laptop")
        self.assertTrue(wait_for(lambda: self.cam.state == "live"))
        self.assertGreater(self.cam.status()["run"], run1)  # the page reopens its preview when this changes
        self.assertIsNotNone(first["end"])
        self.assertNotIn(first, self.cam.takes)  # finished take with no pending cuts is gone
        self.assertEqual(self.banners(), [])

    def test_reconcile_runs_cameras_only_while_a_page_is_open(self):
        self.app.hub.clients.append(object())  # a browser tab is connected
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: self.cam.state == "live"))
        self.app.hub.clients.clear()
        self.cams.page_seen -= cameras.PAGE_GONE_MS + 1
        self.cams.reconcile()
        self.assertIsNone(self.cam.proc)

    def test_crash_backs_off_then_restarts(self):
        FakeCams.script = "echo out_time_us=500000; sleep 0.2; exit 3"
        self.app.hub.clients.append(object())
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: self.cam.state == "error"))
        self.assertGreater(self.cam.next_try, cameras.now_ms())
        self.cams.reconcile()
        self.assertIsNone(self.cam.proc)  # still inside the backoff
        self.cam.next_try = 0
        FakeCams.script = "echo out_time_us=500000; sleep 30"
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: self.cam.state == "live"))
        self.assertEqual(self.cam.fails, 0)

    def test_rec_off_and_hidden_box_means_not_running(self):
        lay = self.cams.active_layout()
        boxes = [dict(b, hidden=True) if b["id"] == "cam:laptop" else b for b in lay["boxes"]]
        db.update_layout(self.app.con, lay["id"], boxes=boxes)
        self.cam.record = False
        self.app.hub.clients.append(object())
        self.cams.reconcile()
        self.assertIsNone(self.cam.proc)

    def test_layout_reset_and_locked_edit_refused(self):
        lay = self.cams.active_layout()
        moved = [dict(b, x=0.5) if b["id"] == "timer" else b for b in lay["boxes"]]
        self.assertEqual(self.cams.route("PATCH", f"/api/layouts/{lay['id']}", {"boxes": moved}), ({"ok": True},))
        self.cams.route("PATCH", f"/api/layouts/{lay['id']}", {"reset": True})
        timer = next(b for b in self.cams.active_layout()["boxes"] if b["id"] == "timer")
        self.assertEqual(timer["x"], 0.02)
        self.cams.route("PATCH", f"/api/layouts/{lay['id']}", {"locked": True})
        res = self.cams.route("PATCH", f"/api/layouts/{lay['id']}", {"boxes": moved})
        self.assertEqual(res[1], 409)

    def test_viewfinder_report_is_stored(self):
        rep = {"fullscreen": True, "camera": True, "rect": [160, 0, 1280, 720], "screen": [1600, 720]}
        self.assertEqual(self.cams.route("POST", "/api/viewfinder", rep), ({"ok": True},))
        self.assertTrue(self.cams.vf_report["fullscreen"])
        self.assertGreater(self.cams.vf_report["at"], 0)

    def test_records_only_from_space_down(self):
        self.app.hub.clients.append(object())
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: self.cam.state == "live"))
        self.assertEqual(self.cam.takes, [])  # preview only: nothing written while idle
        self.cams.set_timer_state("holding")  # Space pressed down
        self.assertTrue(wait_for(lambda: self.cam.takes and self.cam.takes[-1]["end"] is None and self.cam.state == "live"))
        take = self.cam.takes[-1]
        self.cams.set_timer_state("idle")  # released too early: no solve, recording dropped
        self.assertTrue(wait_for(lambda: not self.cam.takes and self.cam.state == "live"))
        self.assertFalse(Path(take["path"]).exists())

    def test_recording_stops_after_post_roll(self):
        self.app.hub.clients.append(object())
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: self.cam.state == "live"))
        self.cams.set_timer_state("holding")
        self.cams.set_timer_state("running")
        self.assertTrue(wait_for(lambda: self.cam.takes and self.cam.takes[-1]["t0"]))
        old = cameras.POST_MS
        cameras.POST_MS = 200
        try:
            self.cams.set_timer_state("stopped")
            self.assertIsNone(self.cam.takes[-1]["end"])  # still filming the post-roll
            self.assertTrue(wait_for(lambda: not any(t["end"] is None for t in self.cam.takes) and self.cam.state == "live"))
        finally:
            cameras.POST_MS = old

    def test_camera_switched_off_stops_and_stays_off(self):
        self.app.hub.clients.append(object())
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: self.cam.state == "live"))
        self.assertEqual(self.cams.route("PATCH", "/api/cams/laptop", {"enabled": False}), ({"ok": True},))
        self.cams.reconcile()
        self.assertIsNone(self.cam.proc)
        self.assertFalse(self.cam.status()["enabled"])
        fresh = cameras.Cam(dict(self.app.con.execute("select * from cameras where id='laptop'").fetchone()))
        self.assertFalse(fresh.enabled)  # remembered across restarts
        self.cams.route("PATCH", "/api/cams/laptop", {"enabled": True})
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: self.cam.state == "live"))

    def test_rec_off_mid_solve_stops_that_cameras_recording(self):
        self.app.hub.clients.append(object())
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: self.cam.state == "live"))
        self.cams.set_timer_state("holding")
        self.cams.set_timer_state("running")
        self.assertTrue(wait_for(lambda: self.cam.takes and self.cam.takes[-1]["end"] is None and self.cam.state == "live"))
        self.assertEqual(self.cams.route("PATCH", "/api/cams/laptop", {"record": False}), ({"ok": True},))
        self.assertTrue(wait_for(lambda: not any(t["end"] is None for t in self.cam.takes) and self.cam.state == "live"))

    def test_new_layout_from_preset(self):
        names = self.cams.route("GET", "/api/layouts", {})[0]["presets"]
        self.assertIn("Grid", names)
        lid = self.cams.route("POST", "/api/layouts", {"preset": "Grid"})[0]["id"]
        lid2 = self.cams.route("POST", "/api/layouts", {"preset": "Grid"})[0]["id"]  # same preset twice: "Grid 2"
        lays = {l["id"]: l for l in self.cams.route("GET", "/api/layouts", {})[0]["layouts"]}
        self.assertEqual((lays[lid]["name"], lays[lid2]["name"]), ("Grid", "Grid 2"))
        self.assertEqual(self.cams.active_layout()["id"], lid2)

    def test_phone_that_does_not_answer_is_not_a_new_camera(self):
        calls = []

        def fake_adb(*args, serial=None, timeout=10):
            calls.append((serial, args))
            if args[:2] == ("devices", "-l"):
                return ("List of devices attached\nUSB1 device usb:1 product:E model:Phone_A\n"
                        "192.168.1.14:5555 device product:E model:Phone_A\n")
            if args[-1] == "ro.serialno":
                return "HW1\n" if serial == "USB1" else ""  # Wi-Fi link too slow to answer
            return ""
        old = cameras.adb
        cameras.adb = fake_adb
        try:
            self.cams.discover()
            self.cams.discover()
        finally:
            cameras.adb = old
        phones = [c for c in self.cams.cams if c.startswith("phone-")]
        self.assertEqual(phones, ["phone-HW1"])
        asked = [c for c in calls if c[1][-1] == "ro.serialno" and c[0] == "USB1"]
        self.assertEqual(len(asked), 1)  # serial remembered, not asked every loop
        dead = [c for c in calls if c[1][-1] == "ro.serialno" and c[0] == "192.168.1.14:5555"]
        self.assertEqual(len(dead), 1)  # a link that didn't answer is left alone for a while (it blocked the loop)
        self.assertIn((None, ("disconnect", "192.168.1.14:5555")), calls)

    def discover_new_phone(self, sdk, known=None):
        """One phone on USB answering getprop; returns the cameras.Cam that discover() made (or kept)."""
        def fake_adb(*args, serial=None, timeout=10):
            if args[:2] == ("devices", "-l"):
                return "List of devices attached\nUSB1 device usb:1 product:E model:Phone_A\n"
            return {"ro.serialno": "HW1\n", "ro.build.version.sdk": f"{sdk}\n", "service.adb.tcp.port": "5555\n"}.get(args[-1], "")
        if known:
            self.phone("phone-HW1", online=False).kind = known
        old = cameras.adb
        cameras.adb = fake_adb
        try:
            self.cams.discover()
        finally:
            cameras.adb = old
        return self.cams.cams["phone-HW1"]

    def test_new_phone_android_12_uses_camera_mode(self):
        cam = self.discover_new_phone(31)
        self.assertEqual((cam.kind, cam.loopback), ("scrcpy-camera", "/dev/video10"))
        row = self.app.con.execute("select kind, loopback from cameras where id='phone-HW1'").fetchone()
        self.assertEqual(tuple(row), ("scrcpy-camera", "/dev/video10"))

    def test_new_phone_android_10_uses_display_mode(self):
        cam = self.discover_new_phone(29)
        self.assertEqual((cam.kind, cam.loopback), ("scrcpy-display", "/dev/video11"))

    def test_known_phone_keeps_its_kind(self):
        self.assertEqual(self.discover_new_phone(34, known="scrcpy-display").kind, "scrcpy-display")

    def test_layout_routes_shared(self):
        steps = [("GET", "/api/layouts", {}), ("POST", "/api/layouts", {"preset": "Grid"}),
                 ("POST", "/api/layouts", {"name": "Mine", "boxes": []}), ("POST", "/api/layouts", {"name": ""}),
                 ("PATCH", "/api/layouts/2", {"locked": True}), ("PATCH", "/api/layouts/2", {"boxes": []}),
                 ("PATCH", "/api/layouts/2", {"locked": False, "reset": True, "active": True}),
                 ("DELETE", "/api/layouts/3", {}), ("DELETE", "/api/layouts/99", {}), ("PATCH", "/api/layouts/99", {"locked": True}),
                 ("GET", "/api/layouts", {})]
        via_cams = [self.cams.route(m, p, dict(b)) for m, p, b in steps]
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as d:
            app = server.App(Path(d))
            events = []
            app.hub.publish = lambda ev, data: events.append((ev, data))
            direct = [layoutapi.layout_routes(app, self.cams.cam_box_ids, m, p, dict(b)) for m, p, b in steps]
            app.con.close()
        self.assertEqual(via_cams, direct)
        # deleting an unknown id is a no-op, as before
        self.assertEqual([r[1] if len(r) > 1 else 200 for r in direct], [200, 200, 200, 400, 200, 409, 200, 200, 200, 400, 200])
        self.assertEqual(events, [e for e in self.events if e[0] == "layout"])
        self.assertEqual(len(events), 4)  # one per successful PATCH/DELETE
        self.assertIsNone(layoutapi.layout_routes(app, self.cams.cam_box_ids, "GET", "/api/cams", {}))

    def phone(self, cid="phone-m", online=True):
        cam = cameras.Cam({"id": cid, "name": "phone_a", "kind": "scrcpy-camera", "device": "M", "loopback": "/dev/video10",
                           "record": 1, "slot": "", "settings_json": "{}"})
        cam.online = online
        self.cams.cams[cid] = cam
        with self.app.lock:
            self.app.con.execute("insert into cameras(id,name,kind,device,loopback) values(?,'phone_a','scrcpy-camera','M','/dev/video10')", (cid,))
        return cam

    def test_phone_films_only_after_ok_on_the_phone(self):
        FakeCams.asks = 0
        cam = self.phone()
        self.app.hub.clients.append(object())
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: FakeCams.asks == 1))  # "Start camera?" put on the phone
        self.assertIsNone(cam.proc)
        self.assertEqual(cam.status()["approved"], False)
        self.cams.reconcile()
        self.assertIsNone(cam.proc)
        self.assertEqual(FakeCams.asks, 1)  # asked once, not every loop
        self.assertEqual(self.cams.route("POST", "/api/phone/phone-m", {"action": "start"})[0]["approved"], True)
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: cam.state == "live"))
        self.cams.route("POST", "/api/phone/phone-m", {"action": "stop"})  # cut the sending, from the phone
        self.cams.reconcile()
        self.assertIsNone(cam.proc)
        self.cams.reconcile()
        self.assertEqual(FakeCams.asks, 1)  # stopped on purpose: the question doesn't pop straight back up
        self.assertEqual(self.cams.route("POST", "/api/phone/phone-m", {"action": "fly"})[1], 400)
        self.assertIsNone(self.cams.route("GET", "/api/phone/laptop", {}))  # the laptop cam needs no OK

    def test_stop_on_phone_wins_over_a_recording_switch(self):
        cam = self.phone()
        cam.approved = True
        self.cams.start("phone-m")
        self.assertTrue(wait_for(lambda: cam.state == "live"))
        self.cams.route("POST", "/api/phone/phone-m", {"action": "stop"})
        self.cams.recording_wanted = True  # Space goes down before the loop's next tick
        self.cams.sync_recording()
        self.assertIsNone(cam.proc)  # stopped for the switch, and not started again without the OK

    def test_scan_runs_two_minutes_after_a_network_change_then_stops(self):
        on, off = self.phone("phone-a", online=False), self.phone("phone-b", online=False)
        off.settings["off"] = True
        scans = []
        old = cameras.adb, cameras.my_networks
        cameras.adb = lambda *a, serial=None, timeout=10: "List of devices attached\n" if a[:1] == ("devices",) else ""
        cameras.my_networks = lambda: "3: wlo1    inet 10.0.0.5/24 scope global wlo1\n"
        self.cams.scan_lan = lambda present: scans.append(1)
        self.app.hub.clients.append(object())
        try:
            self.cams.discover()
            self.assertEqual(len(scans), 1)  # new network: look now
            self.cams.discover()
            self.assertEqual(len(scans), 1)  # then every 15 s, not every pass
            self.cams.scan_due, self.cams.scan_until = 0, cameras.now_ms() - 1
            self.cams.discover()
            self.assertEqual(len(scans), 1)  # window over: no endless scanning on someone's network
            self.cams.reconnect(on)
            self.cams.discover()
            self.assertEqual(len(scans), 2)  # Reconnect opens a new window
            on.settings["off"] = True
            self.cams.scan_due = 0
            self.cams.discover()
            self.assertEqual(len(scans), 2)  # only switched-on phones are looked for
        finally:
            cameras.adb, cameras.my_networks = old

    def test_reconnect_asks_again_and_skips_backoff(self):
        FakeCams.asks = 0
        cam = self.phone()
        self.app.hub.clients.append(object())
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: FakeCams.asks == 1))
        cam.next_try, self.cams.scan_due = cameras.now_ms() + 30000, cameras.now_ms() + 15000
        self.assertEqual(self.cams.route("PATCH", "/api/cams/phone-m", {"reconnect": True}), ({"ok": True},))
        self.assertEqual((cam.next_try, self.cams.scan_due), (0, 0))
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: FakeCams.asks == 2))

    def test_hidden_phone_is_asked_but_not_started(self):
        FakeCams.asks = 0
        cam = self.phone()
        cam.record = False
        lay = self.cams.active_layout()
        boxes = [dict(b, hidden=True) if b["id"] == "cam:phone-m" else b for b in lay["boxes"]]
        with self.app.lock:
            self.app.con.execute("update layouts set boxes_json=? where id=?", (json.dumps(boxes), lay["id"]))
        self.app.hub.clients.append(object())
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: FakeCams.asks == 1))  # app open: asked even though hidden
        self.cams.route("PATCH", "/api/cams/phone-m", {"reconnect": True})
        self.assertTrue(wait_for(lambda: FakeCams.asks == 2))  # the button asks again
        self.cams.route("POST", "/api/phone/phone-m", {"action": "start"})
        self.cams.reconcile()
        self.assertIsNone(cam.proc)  # OK given, but hidden + REC off: nothing to film

    def test_lost_phone_found_on_a_new_network(self):
        cam = self.phone("phone-ZA1", online=False)
        cam.settings["wifi"] = "192.168.1.12"  # home Wi-Fi address; now on the hotspot
        calls, probed = [], []

        def fake_adb(*args, serial=None, timeout=10):
            calls.append((serial, args))
            if args[-1] == "ro.serialno":
                return {"10.0.0.7:5555": "ZA1\n"}.get(serial, "")  # .9 = someone else's device (refuses us)
            return ""
        old = cameras.adb, cameras.open_adb_port
        cameras.adb = fake_adb
        cameras.open_adb_port = lambda hosts: probed.append(hosts) or [h for h in ("10.0.0.7", "10.0.0.9") if h in hosts]
        self.cams.nets = "3: wlo1    inet 10.0.0.5/24 brd 10.0.0.255 scope global wlo1\n"
        try:
            self.cams.scan_lan(set())
            self.cams.scan_lan(set())
        finally:
            cameras.adb, cameras.open_adb_port = old
        self.assertEqual(cam.settings["wifi"], "10.0.0.7")  # remembered for next time
        self.assertIn((None, ("connect", "10.0.0.7:5555")), calls)
        self.assertIn((None, ("disconnect", "10.0.0.9:5555")), calls)
        self.assertNotIn((None, ("disconnect", "10.0.0.7:5555")), calls)
        self.assertEqual(len(probed[0]), 253)
        self.assertNotIn("10.0.0.9", probed[1])  # not ours: left alone on this network
        self.assertNotIn("10.0.0.5", probed[0])  # the laptop itself

    def test_front_camera_switch(self):
        phone_a = cameras.Cam({"id": "phone-m", "name": "phone_a", "kind": "scrcpy-camera", "device": "M", "loopback": "/dev/video10",
                            "record": 1, "slot": "", "settings_json": "{}"})
        self.cams.cams["phone-m"] = phone_a
        with self.app.lock:
            self.app.con.execute("insert into cameras(id,name,kind,device,loopback) values('phone-m','phone_a','scrcpy-camera','M','/dev/video10')")
        back = cameras.Cams._cmd(self.cams, phone_a, None)
        self.assertIn("--camera-facing=back", back)
        self.assertIn("--camera-size=1920x1080", back)
        self.assertEqual(self.cams.route("PATCH", "/api/cams/phone-m", {"facing": "front"}), ({"ok": True},))
        front = cameras.Cams._cmd(self.cams, phone_a, None)
        self.assertIn("--camera-facing=front", front)
        self.assertNotIn("--camera-size=1920x1080", front)  # front sensors rarely do exactly 1080p
        self.assertEqual(phone_a.status()["facing"], "front")
        row = dict(self.app.con.execute("select * from cameras where id='phone-m'").fetchone())
        self.assertEqual(cameras.Cam(row).facing, "front")  # remembered
        self.assertEqual(self.cams.route("PATCH", "/api/cams/phone-m", {"facing": "sideways"})[1], 400)

    def test_viewfinder_url_carries_facing(self):
        phone_b = cameras.Cam({"id": "phone-x", "name": "phone_b", "kind": "scrcpy-display", "device": "X", "loopback": "/dev/video11",
                           "record": 1, "slot": "", "settings_json": '{"facing": "front"}'})
        self.assertEqual(cameras.viewfinder_url(phone_b), "http://localhost:8765/web/viewfinder.html?facing=front&id=phone-x")

    def test_crop_saved_and_applied_to_the_clip(self):
        self.assertEqual(self.cams.route("PATCH", "/api/cams/laptop", {"crop": [0.25, 0.0, 0.5, 1.0]}), ({"ok": True},))
        self.assertEqual(self.cam.status()["crop"], [0.25, 0.0, 0.5, 1.0])
        row = dict(self.app.con.execute("select * from cameras where id='laptop'").fetchone())
        self.assertEqual(cameras.Cam(row).crop, [0.25, 0.0, 0.5, 1.0])  # remembered
        take = self.app.data / "takes" / "real.mkv"
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=30:duration=8",
                        "-c:v", "libx264", "-preset", "ultrafast", "-g", "30", "-f", "matroska", str(take)], check=True)
        tk = {"path": take, "t0": 0, "end": 1, "pending": 1}
        self.cam.takes.append(tk)
        sid = db.add_session(self.app.con, "Main")
        solve_id = db.add_solve(self.app.con, sid, 2000, "", "", 4000, 6000)
        clip_id = db.add_clip(self.app.con, solve_id, "laptop", "1/c.mp4")
        self.cams._cut(self.cam, tk, db.solve(self.app.con, solve_id), "1/c.mp4", clip_id, 1, crop=self.cam.crop)
        dims = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height", "-of", "csv=p=0",
                               str(self.app.data / "clips" / "1" / "c.mp4")], capture_output=True, text=True).stdout.strip()
        self.assertEqual(dims, "640,720")
        self.cams.route("PATCH", "/api/cams/laptop", {"crop": None})
        self.assertIsNone(self.cam.crop)

    def test_sleep_after_idle_and_wake(self):
        self.app.hub.clients.append(object())
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: self.cam.state == "live"))
        self.cams.last_activity -= cameras.IDLE_STOP_MS + 1
        self.cams.check()
        self.assertTrue(self.cams.sleeping)
        self.assertIsNone(self.cam.proc)
        self.cams.reconcile()
        self.assertIsNone(self.cam.proc)
        self.cams.wake()
        self.cams.reconcile()
        self.assertTrue(wait_for(lambda: self.cam.state == "live"))

    def test_crash_keeps_take_for_running_solve(self):
        FakeCams.script = "echo out_time_us=500000; sleep 0.3; exit 3"
        self.cams.set_timer_running(True)
        self.cams.start("laptop")
        self.assertTrue(wait_for(lambda: self.cam.state == "live"))
        take = self.cam.takes[0]
        self.assertTrue(wait_for(lambda: take["end"] is not None))
        self.assertTrue(Path(take["path"]).exists())

    def test_recording_camera_without_take_gets_failed_clip(self):
        self.cam.record, self.cam.state = True, "error"
        sid = db.add_session(self.app.con, "Main")
        solve_id = db.add_solve(self.app.con, sid, 5000, "", "", 1000, 6000)
        self.cams.on_solve(db.solve(self.app.con, solve_id))
        clips = db.solves(self.app.con, sid)[0]["clips"]
        self.assertEqual([(c["camera_id"], c["status"]) for c in clips], [("laptop", "failed")])

    def test_stale_timer_flag_expires(self):
        self.cams.set_timer_running(True)
        self.assertTrue(self.cams.timing())
        self.cams.timer_since -= 11 * 60 * 1000
        self.assertFalse(self.cams.timing())

    def test_disk_guard_runs_even_while_timing(self):
        self.cams.start("laptop")
        self.assertTrue(wait_for(lambda: self.cam.state == "live"))
        self.cams.set_timer_running(True)
        old = cameras.MIN_FREE
        cameras.MIN_FREE = 1 << 62
        try:
            self.cams.check()
        finally:
            cameras.MIN_FREE = old
        self.assertTrue(wait_for(lambda: self.cam.proc is None))

    def test_cut_exception_releases_take(self):
        tk = {"path": self.app.data / "takes" / "t.mkv", "t0": 0, "end": 1, "pending": 1}
        tk["path"].write_bytes(b"x")
        self.cam.takes.append(tk)
        sid = db.add_session(self.app.con, "Main")
        solve_id = db.add_solve(self.app.con, sid, 5000, "", "", 1000, 6000)
        clip_id = db.add_clip(self.app.con, solve_id, "laptop", "1/x.mp4")
        old = cameras.subprocess.run
        cameras.subprocess.run = lambda *a, **k: (_ for _ in ()).throw(OSError("no ffmpeg"))
        try:
            self.cams._cut(self.cam, tk, db.solve(self.app.con, solve_id), "1/x.mp4", clip_id, 1)
        finally:
            cameras.subprocess.run = old
        self.assertFalse(tk["path"].exists())
        self.assertEqual(db.solves(self.app.con, sid)[0]["clips"][0]["status"], "failed")


class Crop(unittest.TestCase):
    def test_landscape_video_area_in_natural_portrait_coords(self):
        rep = {"rect": [160, 0, 1280, 720], "screen": [1600, 720]}
        self.assertEqual(cameras.crop_arg(rep, natural=(720, 1600)), "720:1280:0:160")

    def test_no_crop_when_portrait_or_missing(self):
        self.assertIsNone(cameras.crop_arg({"rect": [0, 0, 720, 405], "screen": [720, 1600]}, natural=(720, 1600)))
        self.assertIsNone(cameras.crop_arg({}, natural=(720, 1600)))

    def test_css_rounding_tolerated(self):
        rep = {"rect": [160, 0, 1280, 719.25], "screen": [1599.5, 719.25]}
        self.assertEqual(cameras.crop_arg(rep, natural=(720, 1600)), "720:1280:0:160")

    def test_odd_sizes_rounded_even(self):
        rep = {"rect": [159.6, 0.4, 1280.9, 719.3], "screen": [1600, 720]}
        self.assertEqual(cameras.crop_arg(rep, natural=(720, 1600)), "718:1280:0:160")


class ClipStatus(unittest.TestCase):
    def test_take_started_after_first_move_is_short(self):
        self.assertEqual(cameras.clip_status(got=7.0, want=7.0, t0=11_000, started_at=10_000), "short")

    def test_preroll_trimmed_but_solve_whole_is_ok(self):
        self.assertEqual(cameras.clip_status(got=6.0, want=6.0, t0=9_000, started_at=10_000), "ok")

    def test_nothing_written_is_failed(self):
        self.assertEqual(cameras.clip_status(got=0.0, want=6.0, t0=0, started_at=10_000), "failed")


if __name__ == "__main__":
    unittest.main()
