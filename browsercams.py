"""Browser camera backend: the page owns the cameras (getUserMedia, or a phone paired by QR over WebRTC) and
records each solve with MediaRecorder. This side keeps the camera list, takes each upload, remuxes it, and builds
the composed video once every expected clip has arrived (or the watchdog gave up on it). Stdlib only: runs on
Windows, macOS and Linux."""
import json
import os
import re
import secrets
import shutil
import subprocess
import threading
from pathlib import Path

import compose
import db
import layoutapi
import server

ID_RE = re.compile(r"[bp]-[0-9a-f]{8,32}")
KINDS = ("local", "phone")
MAX_BYTES = 2 * 1024**3
MAX_CAMS = 12  # with the timer, stats and PB boxes a layout stays well under layout.clean's limit
MIN_FREE = 3 * 1024**3
CHUNK = 64 * 1024
WATCHDOG_S = 60
_OWNER, _NAME = server.REPO.split("/")
PHONE_PAGE = f"https://{_OWNER}.github.io/{_NAME}/phone/"


def clean_crop(v):
    """Same rule as cameras.clean_crop (cameras.py is Linux-only and is not imported here):
    [x, y, w, h] in 0..1, or None for the full frame."""
    if v is None:
        return None
    if not isinstance(v, list) or len(v) != 4 or any(isinstance(n, bool) or not isinstance(n, (int, float)) for n in v):
        raise ValueError("crop must be [x, y, w, h]")
    x, y, w, h = (float(n) for n in v)
    if w < 0.05 or h < 0.05:
        raise ValueError("crop too small")
    w, h = min(w, 1.0), min(h, 1.0)
    x, y = min(max(x, 0.0), 1.0 - w), min(max(y, 0.0), 1.0 - h)
    out = [round(n, 4) for n in (x, y, w, h)]
    return None if out == [0, 0, 1, 1] else out


def duration(path):
    try:
        out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                             capture_output=True, text=True, timeout=20, **compose.QUIET).stdout.strip()
        return float(out)
    except (OSError, ValueError, subprocess.SubprocessError):
        return 0.0


def playable(path):
    """False only when ffprobe looked and found no video. Without ffprobe nothing can be checked, and an
    unchecked recording is kept: never delete what could not be looked at."""
    return not shutil.which("ffprobe") or duration(path) > 0


class BrowserCams:
    sleeping = False  # the page releases its own cameras when idle

    def __init__(self, app, port=None):
        self.app = app
        self.data = Path(app.data).resolve()  # compose runs in the font folder: every path it gets must be absolute
        self.port = port or int(os.environ.get("CUBETIMER_PORT", server.PORT))
        self.jobs = {}  # solve id -> {"solve", "snapshot", "canvas", "timer", "cams": {cam id: {"clip", "state", "crop", ...}}}
        self.ffmpeg_warned = False
        self.text_warned = False
        with app.lock:  # own table: the native backend never sees browser cameras
            app.con.execute("create table if not exists browser_cameras(id text primary key, name text, kind text, "
                            "record integer default 1, settings_json text default '{}')")
        for part in (self.data / "clips").rglob("*.part"):  # uploads a previous run never finished
            server.unlink_quiet(part)

    # ---------- state out
    def _rows(self):
        with self.app.lock:
            return [dict(r) for r in self.app.con.execute("select * from browser_cameras order by id")]

    def status(self):
        out = []
        for r in self._rows():
            s = json.loads(r["settings_json"] or "{}")
            out.append({"id": r["id"], "name": r["name"], "kind": r["kind"], "record": bool(r["record"]),
                        "enabled": not s.get("off", False), "facing": "front" if s.get("facing") == "front" else "back",
                        "crop": s.get("crop"), "label": s.get("label", "")})
        return out

    def pair_id(self):
        with self.app.lock:
            pid = db.get_setting(self.app.con, "pair_id")
            if not pid:
                pid = secrets.token_hex(16)  # 128 random bits: whoever has the QR can send video here, nobody else
                db.set_setting(self.app.con, "pair_id", pid)
        return pid

    def payload(self):
        pid = self.pair_id()
        return {"mode": "browser", "cams": self.status(), "sleeping": self.sleeping,
                "pair": {"id": pid, "url": f"{PHONE_PAGE}#{pid}", "local_url": f"http://localhost:{self.port}/phone/#{pid}"}}

    def publish(self):
        self.app.hub.publish("cams", self.payload())

    def banner(self, message):
        self.app.hub.publish("banner", {"message": message})

    def cam_box_ids(self):
        return [f"cam:{r['id']}" for r in self._rows()]

    def active_layout(self):
        ids = self.cam_box_ids()
        with self.app.lock:
            return db.active_layout(self.app.con, ids)

    # ---------- timer (the page starts and stops its own recorders)
    def set_timer_state(self, state):
        pass

    def set_timer_running(self, running):
        pass

    def shutdown(self):
        with self.app.lock:
            jobs = list(self.jobs.values())
        for job in jobs:
            job["timer"].cancel()

    def busy(self):
        """A solve's videos are still arriving or being combined: the server waits for that before it stops."""
        with self.app.lock:
            return bool(self.jobs)

    # ---------- clips
    def on_solve(self, solve):
        """solve["recorded"]: the camera ids the page recorded; each gets a pending clip it must upload."""
        rows = {r["id"]: json.loads(r["settings_json"] or "{}") for r in self._rows()}
        rec = solve.get("recorded")
        rec = list(dict.fromkeys(c for c in rec if isinstance(c, str) and c in rows)) if isinstance(rec, list) else []
        if not rec:
            return
        sid, ses = solve["id"], solve["session_id"]
        snapshot = {"boxes": self.active_layout()["boxes"], "texts": compose.texts(self.app.solves_payload(ses), sid)}
        job = {"solve": solve, "snapshot": snapshot, "canvas": None, "cams": {},
               "timer": threading.Timer(WATCHDOG_S, self._watchdog, args=(sid,))}
        job["timer"].daemon = True
        with self.app.lock:
            for c in rec:  # path ext is fixed by the upload (mp4 or webm)
                job["cams"][c] = {"clip": db.add_clip(self.app.con, sid, c, f"{ses}/{sid}_{c}.mp4"), "state": "pending",
                                  "crop": rows[c].get("crop")}
            if shutil.which("ffmpeg"):  # without ffmpeg there is no composed video: no row that could only fail
                job["canvas"] = db.add_clip(self.app.con, sid, "canvas", f"{ses}/{sid}_canvas.mp4")
            self.jobs[sid] = job
        job["timer"].start()

    def upload(self, solve_id, cam_id, qs, length, rfile):
        """One camera's recording of one solve. Returns a (payload[, status]) tuple for server.send_json."""
        with self.app.lock:
            solve = db.solve(self.app.con, solve_id)
            job = self.jobs.get(solve_id)
            st = job["cams"].get(cam_id) if job else None
            if not solve:
                return ({"error": "no such solve"}, 404)
            if not st or st["state"] != "pending":  # unknown camera, not recorded, repeated, or given up on
                return ({"error": "no recording expected from this camera for this solve"}, 409)
            st["state"] = "uploading"  # a second upload of the same clip now gets 409
        t0, ext = qs.get("t0", [""])[0], qs.get("ext", ["mp4"])[0]
        err = None
        if not t0.isdigit():
            err = ({"error": "t0 (epoch ms of the first frame) required"}, 400)
        elif ext not in ("mp4", "webm"):
            err = ({"error": "ext must be mp4 or webm"}, 400)
        elif not length:
            err = ({"error": "Content-Length required"}, 411)
        elif length > MAX_BYTES:
            err = ({"error": "recording over 2 GB"}, 413)
        elif shutil.disk_usage(self.data).free < MIN_FREE:
            self.banner("Disk below 3 GB free: a recording was not saved.")
            err = ({"error": "disk below 3 GB free"}, 507)
        if err:
            self._clip_done(solve_id, cam_id, st, "failed")
            return err
        rel = f"{solve['session_id']}/{solve_id}_{cam_id}.{ext}"
        out = self.data / "clips" / rel
        part = out.with_name(out.name + ".part")
        left = length
        try:
            out.parent.mkdir(parents=True, exist_ok=True)
            with open(part, "wb") as f:
                while left:  # shortcut: no read timeout (the page uploads over localhost); add one if a stalled upload is ever seen
                    chunk = rfile.read(min(CHUNK, left))
                    if not chunk:
                        break
                    f.write(chunk)
                    left -= len(chunk)
            status = "failed" if left else self._remux(part, out, ext)
        except Exception as e:  # connection dropped, disk full, ffmpeg hung: never leave the clip "uploading" for ever
            print("upload failed:", e, flush=True)
            status = "failed"
        server.unlink_quiet(part)
        if status == "failed":
            server.unlink_quiet(out)
        st.update(path=str(out), t0=int(t0))
        self._clip_done(solve_id, cam_id, st, status, rel, out)
        if left:
            return ({"error": "recording cut short"}, 400)
        return ({"ok": True, "status": status},)

    def _remux(self, part, out, ext):
        """MediaRecorder files are not seekable: copy the streams into a proper file (no re-encode)."""
        if not shutil.which("ffmpeg"):
            if not self.ffmpeg_warned:
                self.ffmpeg_warned = True
                self.banner("Install ffmpeg to get the combined video")
            part.replace(out)  # kept as recorded
            return "ok"
        r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(part), "-c", "copy",
                            *(["-movflags", "+faststart"] if ext == "mp4" else []), str(out)],
                           capture_output=True, text=True, timeout=300, **compose.QUIET)
        if r.returncode:
            print("remux failed:", r.stderr[-500:], flush=True)
        return "ok" if r.returncode == 0 and playable(out) else "failed"

    def _clip_done(self, solve_id, cam_id, st, status, rel=None, out=None):
        with self.app.lock:
            st["state"] = status
            if db.clip_exists(self.app.con, st["clip"]):
                if rel:
                    self.app.con.execute("update clips set path=? where id=?", (rel, st["clip"]))
                db.set_clip(self.app.con, st["clip"], status, out.stat().st_size if out and out.exists() else 0)
            elif out:
                server.unlink_quiet(out)  # solve or its video deleted while uploading
        self.app.hub.publish("clip", {"solve_id": solve_id, "camera_id": cam_id, "status": status})
        threading.Thread(target=self._maybe_compose, args=(solve_id,), daemon=True).start()

    def _watchdog(self, solve_id):
        """A camera that never uploaded (page closed, phone dropped): fail its clip, compose with what arrived."""
        with self.app.lock:
            job = self.jobs.get(solve_id)
            late = [(c, st) for c, st in job["cams"].items() if st["state"] == "pending"] if job else []
            for _, st in late:
                st["state"] = "failed"  # now, under the lock: a late upload gets 409 instead of racing the compose
        for c, st in late:
            self._clip_done(solve_id, c, st, "failed")

    def _maybe_compose(self, solve_id):
        with self.app.lock:
            job = self.jobs.get(solve_id)
            if not job or job.get("composing") or any(st["state"] in ("pending", "uploading") for st in job["cams"].values()):
                return
            job["composing"] = True  # the job stays listed until its video is made: busy() keeps the server up
            canvas = job["canvas"] if job["canvas"] and db.clip_exists(self.app.con, job["canvas"]) else None
        job["timer"].cancel()
        try:
            if canvas is not None:
                self._compose(solve_id, job, canvas)
        finally:
            with self.app.lock:
                self.jobs.pop(solve_id, None)

    def _compose(self, solve_id, job, canvas):
        solve, snap = job["solve"], job["snapshot"]
        out = self.data / "clips" / f"{solve['session_id']}/{solve_id}_canvas.mp4"
        inputs = [{"box": f"cam:{c}", "path": st["path"], "t0": st["t0"], "audio": False, "crop": st["crop"]}
                  for c, st in job["cams"].items() if st["state"] == "ok"]
        status = "failed"
        if inputs:
            try:
                out.parent.mkdir(parents=True, exist_ok=True)
                # the video begins when the first camera does (Space going down), at most 3 s before the solve:
                # a fixed 3 s lead would open on black, because nothing is filmed before the hold
                pre = max(0, min(3000, solve["started_at"] - min(i["t0"] for i in inputs)))
                text = compose.has_drawtext()
                if not text and not self.text_warned:  # said once per run
                    self.text_warned = True
                    self.banner(compose.NO_TEXT)
                r = compose.run(compose.ffmpeg_args(inputs, snap["boxes"], snap["texts"], solve, str(out), pre=pre, text=text), nice=True)
                if r.returncode:
                    print("compose failed:", r.stderr[-500:], flush=True)
                status = "ok" if r.returncode == 0 and playable(out) else "failed"
            except (OSError, ValueError, subprocess.SubprocessError) as e:
                print("compose failed:", e, flush=True)
        with self.app.lock:
            if db.clip_exists(self.app.con, canvas):
                db.set_clip(self.app.con, canvas, status, out.stat().st_size if out.exists() else 0)
            else:
                server.unlink_quiet(out)
        self.app.hub.publish("clip", {"solve_id": solve_id, "camera_id": "canvas", "status": status})

    # ---------- HTTP routes (called by server.Handler)
    def route(self, method, path, body):
        if path == "/api/cams" and method == "GET":
            return (self.payload(),)
        if path == "/api/cams" and method == "POST":
            return self._register(body)
        if path == "/api/pair/reset" and method == "POST":
            with self.app.lock:
                db.set_setting(self.app.con, "pair_id", secrets.token_hex(16))
            self.publish()
            return (self.payload(),)
        if path == "/api/wake" and method == "POST":
            return ({"ok": True},)
        res = layoutapi.layout_routes(self.app, self.cam_box_ids, method, path, body)
        if res is not None:
            return res
        m = re.fullmatch(r"/api/cams/([\w.\-]+)", path)
        if m and method in ("PATCH", "DELETE"):
            return self._change(m[1], method, body)
        return None

    def _register(self, body):
        """Add a camera, or update the name/label of one the page already knows (record, crop... are kept)."""
        cid, kind = body.get("id"), body.get("kind")
        if not isinstance(cid, str) or not ID_RE.fullmatch(cid):
            return ({"error": "id must be b- or p- and 8 to 32 hex digits"}, 400)
        if kind not in KINDS:
            return ({"error": "kind must be local or phone"}, 400)
        name = str(body.get("name") or "").strip()[:40]
        with self.app.lock:
            r = self.app.con.execute("select * from browser_cameras where id=?", (cid,)).fetchone()
            if not r and self.app.con.execute("select count(*) from browser_cameras").fetchone()[0] >= MAX_CAMS:
                return ({"error": f"{MAX_CAMS} cameras is the most Cube Timer keeps: remove one first"}, 409)
            s = json.loads(r["settings_json"] or "{}") if r else {}
            if "label" in body:
                s["label"] = str(body["label"])[:100]
            name = name or (r["name"] if r else "Phone" if kind == "phone" else "Camera")
            self.app.con.execute("insert into browser_cameras(id, name, kind, settings_json) values(?,?,?,?) on conflict(id) "
                                 "do update set name=excluded.name, kind=excluded.kind, settings_json=excluded.settings_json",
                                 (cid, name, kind, json.dumps(s)))
        self.publish()
        return ({"ok": True},)

    def _change(self, cid, method, body):
        name = str(body["name"]).strip()[:40] if "name" in body else None
        if name == "":
            return ({"error": "name required"}, 400)
        if "crop" in body:
            try:
                crop = clean_crop(body["crop"])
            except ValueError as e:
                return ({"error": str(e)}, 400)
        if "facing" in body and body["facing"] not in ("front", "back"):
            return ({"error": "facing must be front or back"}, 400)
        with self.app.lock:
            r = self.app.con.execute("select * from browser_cameras where id=?", (cid,)).fetchone()
            if not r:
                return ({"error": "no such camera"}, 404)
            if method == "DELETE":
                self.app.con.execute("delete from browser_cameras where id=?", (cid,))
                db.drop_box(self.app.con, f"cam:{cid}")  # or every removed camera would leave a box behind for ever
            else:
                s = json.loads(r["settings_json"] or "{}")
                if "enabled" in body:
                    s.pop("off", None) if body["enabled"] else s.update(off=True)
                if "crop" in body:
                    s.pop("crop", None) if crop is None else s.update(crop=crop)
                if "facing" in body:
                    s["facing"] = body["facing"]
                self.app.con.execute("update browser_cameras set name=?, record=?, settings_json=? where id=?",
                                     (name or r["name"], (1 if body["record"] else 0) if "record" in body else r["record"],
                                      json.dumps(s), cid))
        self.publish()
        return ({"ok": True},)
