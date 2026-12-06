"""Camera manager: one child process per camera writes an always-on take (.mkv) and feeds a
v4l2loopback device for the live preview. Each solve is stream-copied out of the takes.

Cameras run on their own: while a Cube Timer page is open, every connected camera whose REC is on
or whose box is visible in the active layout is kept running (restart with backoff). Phones seen
on USB are switched to adb over Wi-Fi automatically, so the cable can be pulled. A phone that drops
off is looked for on whatever network the laptop is on now (hotspot or home Wi-Fi), and a phone
only films after the user taps "Start camera" on the phone itself, once per app run."""
import json
import os
import pty
import re
import shutil
import signal
import socket
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import compose
import db
import layoutapi

ROOT = Path(__file__).resolve().parent
SCRCPY_DIR = ROOT / "vendor" / "scrcpy-linux-x86_64-v5.0.1"
SCRCPY = str(SCRCPY_DIR / "scrcpy")
ADB = str(SCRCPY_DIR / "adb")  # never /usr/bin/adb (v28, no pair/mdns, fights over the server port)
PRE_MS, POST_MS = 3000, 2000
CUT_DELAY_MS = POST_MS + 6000  # scrcpy's mkv muxer keeps a few seconds in memory; wait for it to hit disk
COMPOSE_DELAY_MS = CUT_DELAY_MS + 7000  # after a possible cut retry
IDLE_STOP_MS = 15 * 60 * 1000
PAGE_GONE_MS = 60 * 1000
MIN_FREE = 3 * 1024**3
PORT = 8765

WEBCAM = {"id": "laptop", "name": "Laptop cam", "kind": "webcam", "device": "/dev/video0",
          "loopback": "/dev/video12", "slot": ""}


def now_ms():
    return int(time.time() * 1000)


# ---------- pure helpers (unit tested)
def clip_window(t0, started_at, stopped_at, pre=PRE_MS, post=POST_MS):
    """Seconds into the take to start, and clip duration."""
    start = max(started_at - pre, t0)
    return (start - t0) / 1000, (stopped_at + post - start) / 1000


def clip_status(got, want, t0, started_at):
    """failed = nothing written; short = clip shorter than asked or take began after the first move."""
    if got <= 0:
        return "failed"
    return "short" if t0 > started_at or got < 0.8 * want else "ok"


def pick_take(takes, started_at, stopped_at):
    for tk in reversed(takes):
        if tk["t0"] is not None and tk["t0"] <= stopped_at and (tk["end"] is None or tk["end"] >= started_at):
            return tk
    return None


def wifi_ip(phone_addrs, laptop_addrs):
    """The phone's address on a network the laptop is on: its Wi-Fi, or its own hotspot (not wlan0 then),
    never mobile data. Both args are `ip -4 addr` output."""
    mine = {h.rsplit(".", 1)[0] for h in lan_hosts(laptop_addrs)}
    return next((ip for ip in re.findall(r"inet (\d+\.\d+\.\d+\.\d+)", phone_addrs) if ip.rsplit(".", 1)[0] in mine), None)


def clean_log(line):
    return re.sub(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07?|\[K", "", line).strip()


def clean_crop(v):
    """The user's crop of a camera frame: [x, y, w, h] in 0..1, or None for the full frame."""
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


def viewfinder_url(cam):
    return f"http://localhost:{PORT}/web/viewfinder.html?facing={cam.facing}&id={cam.id}"


def phone_url(cam):
    """The phone's own page: 'Start camera' / 'Stop sending' (reached through adb reverse, as localhost)."""
    return f"http://localhost:{PORT}/web/phone.html?id={cam.id}"


SKIP_IFACES = ("lo", "docker", "br-", "veth", "virbr", "tailscale", "tun", "wg")


def lan_hosts(ip_addr_out):
    """Every other address on the laptop's real networks, from `ip -4 -o addr show`.
    shortcut: scans only the laptop's own /24 even on a bigger subnet; phone hotspots and home routers use /24."""
    out = []
    for m in re.finditer(r"^\d+:\s+(\S+)\s+inet (\d+\.\d+\.\d+)\.(\d+)/(\d+)", ip_addr_out, re.M):
        if m[1].startswith(SKIP_IFACES) or int(m[4]) > 30:
            continue
        out += [f"{m[2]}.{h}" for h in range(1, 255) if h != int(m[3])]
    return out


def my_networks():
    try:
        return subprocess.run(["ip", "-4", "-o", "addr", "show"], capture_output=True, text=True, timeout=5).stdout
    except (subprocess.TimeoutExpired, OSError):
        return ""


def open_adb_port(hosts, timeout=0.4):
    """Hosts answering on adb's Wi-Fi port 5555 (about 2 s for a /24)."""
    def probe(h):
        with socket.socket() as sk:
            sk.settimeout(timeout)
            return h if sk.connect_ex((h, 5555)) == 0 else None
    with ThreadPoolExecutor(64) as ex:
        return [h for h in ex.map(probe, hosts) if h]


def backoff_ms(fails):
    return min(3000 * 2 ** max(fails - 1, 0), 30000)


def loopback_label(dev):
    try:
        return Path(f"/sys/devices/virtual/video4linux/{Path(dev).name}/name").read_text().strip()
    except OSError:
        return ""


def adb(*args, serial=None, timeout=10):
    cmd = [ADB] + (["-s", serial] if serial else []) + list(args)
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout).stdout
    except (subprocess.TimeoutExpired, OSError):
        return ""


def crop_arg(report, natural):
    """scrcpy --crop for the viewfinder's video area, so bars and browser bits never get recorded.
    report: {rect: [x, y, w, h], screen: [w, h]} in landscape device px; natural: (w, h) portrait size.
    scrcpy wants natural-orientation coords; the video is centred, so the mapping is a plain swap."""
    try:
        x, y, w, h = report["rect"]
        sw, sh = report["screen"]
    except (KeyError, TypeError, ValueError):
        return None
    nw, nh = natural
    if not (sw > sh and nw < nh and abs(sw - nh) <= 6 and abs(sh - nw) <= 6):  # CSS px * dpr rounds a little
        return None
    fx, fy = nh / sw, nw / sh
    x, w, y, h = x * fx, w * fx, y * fy, h * fy
    even = lambda v: max(2, int(v) // 2 * 2)
    cw, ch = min(even(h), nw), min(even(w), nh)
    cx, cy = min(max(round(y), 0), nw - cw), min(max(round(x), 0), nh - ch)
    return f"{cw}:{ch}:{cx}:{cy}"


def probe_duration(path):
    try:
        out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                             capture_output=True, text=True, timeout=20).stdout.strip()
        return float(out)
    except (ValueError, subprocess.TimeoutExpired):
        return 0.0


class PhoneLocked(Exception):
    pass


class Cam:
    def __init__(self, row):
        self.id, self.name, self.kind = row["id"], row["name"], row["kind"]
        self.device, self.loopback = row["device"], row["loopback"]
        self.record = bool(row["record"])
        self.settings = json.loads(row.get("settings_json") or "{}")  # {"wifi": "192.168.1.14"}
        self.proc, self.state, self.error = None, "off", ""
        self.takes, self.want = [], False  # want: the reconcile loop wants it running
        self.fails, self.next_try = 0, 0
        self.screen_crop = None  # screen capture: scrcpy --crop to the viewfinder video area
        self.started = 0  # id of the current run; the page reopens its preview when it changes
        self.skip_viewfinder = False  # restart only to switch recording on/off: the phone page is already up
        self.wifi_tried = 0
        self.online = self.kind == "webcam"
        self.approved = self.kind == "webcam"  # phones: only after "Start camera" is tapped on the phone, per app run
        self.asked = 0  # when the "Start camera?" page was last put on the phone
        self.android = ""
        self.lock = threading.Lock()

    @property
    def enabled(self):  # the user's "Camera on/off" switch; off = not running at all
        return not self.settings.get("off", False)

    @property
    def crop(self):
        return self.settings.get("crop")

    @property
    def facing(self):  # phones: "back" (default) or "front"
        return "front" if self.settings.get("facing") == "front" else "back"

    def status(self):
        active = bool(self.takes and self.takes[-1]["end"] is None and self.takes[-1]["t0"])
        return {"id": self.id, "name": self.name, "kind": self.kind, "record": self.record, "enabled": self.enabled,
                "facing": self.facing, "crop": self.crop, "state": self.state, "approved": self.approved, "asked": bool(self.asked),
                "error": self.error, "online": self.online, "recording": active, "label": loopback_label(self.loopback),
                "android": self.android, "wifi": self.settings.get("wifi", ""), "run": self.started,
                "link": "" if self.kind == "webcam" else ("wifi" if ":" in self.device else "usb"),
                "retry_in": max(0, self.next_try - now_ms()) // 1000 if self.state == "error" else 0}


class Cams:
    def __init__(self, app, discover=True, loop=True):
        self.app = app
        self.data = app.data
        self.takes_dir = self.data / "takes"
        shutil.rmtree(self.takes_dir, ignore_errors=True)  # leftovers from a crash: their solves are gone
        self.takes_dir.mkdir(parents=True, exist_ok=True)
        self.timer_since = None  # epoch ms the timer started; None when not running
        self.last_activity = now_ms()
        self.sleeping = False
        self.page_seen = 0
        self.discover_enabled = discover
        self.last_connect = 0
        self.scan_due = 0  # next look for lost phones on the current network
        self.scan_until = 0  # scans run for 2 min after the network changes, the app opens or Reconnect; never nonstop
        self.nets = None  # `ip addr` output last seen: a change = new network (hotspot <-> home Wi-Fi)
        self.not_ours = set()  # addresses on this network that answered on 5555 but aren't our phones
        self.vf_report = {}  # last state the phone viewfinder page reported
        self.hw_by_serial = {}  # adb serial -> phone serial number, asked once per connection
        self.no_answer = {}  # adb serial -> when it last failed to answer (left alone for 20 s)
        self.recording_wanted = False  # the user's rule: nothing is written before Space goes down
        self.rec_off_timer = None
        self.sync_lock = threading.Lock()
        with app.lock:
            if not app.con.execute("select 1 from cameras where id=?", (WEBCAM["id"],)).fetchone():
                app.con.execute("insert into cameras(id,name,kind,device,loopback,slot) values(:id,:name,:kind,:device,:loopback,:slot)", WEBCAM)
            rows = [dict(r) for r in app.con.execute("select * from cameras order by id")]
        self.cams = {r["id"]: Cam(r) for r in rows}
        self.alive = True
        if loop:
            threading.Thread(target=self._loop, daemon=True).start()
            if discover:  # own thread: slow adb never delays a camera restart or the disk guard
                threading.Thread(target=self._discover_loop, daemon=True).start()

    # ---------- state out
    def status(self):
        return [c.status() for c in list(self.cams.values())]

    def publish(self):
        self.app.hub.publish("cams", {"cams": self.status(), "sleeping": self.sleeping})

    def banner(self, message):
        self.app.hub.publish("banner", {"message": message})

    def cam_box_ids(self):
        return [f"cam:{cid}" for cid in self._ordered_ids()]

    def _ordered_ids(self):
        rank = {"scrcpy-camera": 0, "scrcpy-display": 1, "webcam": 2}  # best angle first -> main slot
        return [c.id for c in sorted(self.cams.values(), key=lambda c: (rank.get(c.kind, 3), c.id))]

    def active_layout(self):
        with self.app.lock:
            return db.active_layout(self.app.con, self.cam_box_ids())

    # ---------- process control
    def _cmd(self, cam, take):
        if cam.kind == "webcam":
            src = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostats", "-progress", "pipe:1",
                   "-f", "v4l2", "-input_format", "mjpeg", "-video_size", "1280x720", "-framerate", "30", "-i", cam.device]
            if not take:
                return src + ["-pix_fmt", "yuv420p", "-f", "v4l2", cam.loopback]
            return src + ["-filter_complex", "[0:v]format=yuv420p,split=2[r][p]",
                          "-map", "[r]", "-c:v", "libx264", "-preset", "veryfast", "-g", "30",
                          "-flush_packets", "1", "-cluster_time_limit", "1000", "-f", "matroska", str(take),
                          "-map", "[p]", "-f", "v4l2", cam.loopback]
        cmd = [SCRCPY, "-s", cam.device, "--no-window", "--v4l2-sink", cam.loopback,
               "--video-codec-options=i-frame-interval:int=1"]
        if cam.kind == "scrcpy-camera":
            # front sensors rarely do exactly 1920x1080: largest 16:9 size up to 1920 wide instead
            size = ["--camera-size=1920x1080"] if cam.facing == "back" else ["--camera-ar=16:9", "--max-size=1920"]
            cmd += ["--video-source=camera", f"--camera-facing={cam.facing}", *size, "--camera-fps=30",
                    "--video-bit-rate=8M", "--audio-source=mic", "--audio-codec=aac", "--no-audio-playback"]
        else:  # scrcpy-display: mirror the phone screen showing /viewfinder; -S powers the flickering panel off
            # '@': frame size fixed for the whole run; a size change mid-stream turns the v4l2 preview into noise.
            # Screen stays on (the user's pick): the user sees what it films; the page's wake lock keeps it awake.
            cmd += ["--video-source=display", "--video-bit-rate=8M", "--no-audio", "--stay-awake",
                    "--max-fps=30", "--capture-orientation=@"] + (["--crop", cam.screen_crop] if cam.screen_crop else [])
        if take:
            cmd += ["--record", str(take), "--record-format=mkv"]
        return cmd

    def start(self, cam_id):
        cam = self.cams.get(cam_id)
        if not cam:
            return "no such camera"
        cam.want = True
        return self._start(cam)

    def _start(self, cam):
        if cam.proc and cam.proc.poll() is None:
            return None
        if not cam.online:
            return f"{cam.name} is not connected"
        if cam.record and shutil.disk_usage(self.data).free < MIN_FREE:
            self.banner("Disk below 3 GB free: recording refused.")
            return "disk below 3 GB"
        if cam.kind == "scrcpy-display" and cam.skip_viewfinder:
            cam.skip_viewfinder = False
        elif cam.kind == "scrcpy-display":
            try:
                self._open_viewfinder(cam)  # slow (adb + waits): outside the lock so solves never wait on it
            except PhoneLocked as e:  # locked phone or page not ready: show it on the box, look again in 5 s
                cam.state, cam.error, cam.next_try = "error", str(e), now_ms() + 5000
                self.publish()
                return str(e)
        with cam.lock:
            if cam.proc and cam.proc.poll() is None:
                return None
            if not cam.approved:  # every caller (loop, REC switch, Space) stops here until the phone says OK
                return "waiting for OK on the phone"
            take = self.takes_dir / f"{cam.id}_{now_ms()}.mkv" if cam.record and self.recording_wanted else None
            master, slave = pty.openpty()  # a tty makes scrcpy/ffmpeg flush each log line (a pipe buffers them)
            try:
                cam.proc = subprocess.Popen(self._cmd(cam, take), stdout=slave, stderr=slave, stdin=subprocess.DEVNULL,
                                            start_new_session=True, env={**os.environ, "ADB": ADB})
            except OSError as e:
                os.close(master)
                cam.state, cam.error = "error", str(e)
                cam.fails += 1
                cam.next_try = now_ms() + backoff_ms(cam.fails)
                return str(e)
            finally:
                os.close(slave)
            cam.proc.out = os.fdopen(master, "r", errors="replace")
            cam.proc.stopping = False
            cam.started = now_ms()
            if take:
                cam.takes.append({"path": take, "t0": None, "end": None, "pending": 0})
            cam.state, cam.error = "starting", ""
            cam.proc.reader = threading.Thread(target=self._reader, args=(cam, cam.proc, take), daemon=True)
            cam.proc.reader.start()
        self.publish()
        return None

    def _open_viewfinder(self, cam):
        """Phone held horizontal (the user's setup): lock the screen to landscape, open the viewfinder page, tap it
        fullscreen, and only return once the page says camera + fullscreen are up and Chrome's
        'localhost - to exit full screen' notice has faded, so none of that gets recorded."""
        d = cam.device
        adb("shell", "input", "keyevent", "KEYCODE_WAKEUP", serial=d)
        adb("shell", "wm", "dismiss-keyguard", serial=d)  # works only without a PIN/pattern lock
        time.sleep(0.5)
        if "isKeyguardShowing=true" in adb("shell", "dumpsys", "window", serial=d):
            raise PhoneLocked("phone is locked: unlock it")  # the user's password lock: only the user can open it
        self._lock_landscape(cam)
        adb("reverse", f"tcp:{PORT}", f"tcp:{PORT}", serial=d)
        opened = now_ms()
        adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", viewfinder_url(cam),
            "--es", "com.android.browser.application_id", "cubetimer", "com.android.chrome", serial=d)  # same tab every time
        size = re.search(r"(\d+)x(\d+)", adb("shell", "wm", "size", serial=d))
        natural = (int(size[1]), int(size[2])) if size else (720, 1600)
        ready = lambda: self.vf_report.get("at", 0) > opened and self.vf_report.get("camera") and self.vf_report.get("fullscreen")
        deadline = now_ms() + 20000
        while now_ms() < deadline and not ready():
            time.sleep(2)
            if not self.vf_report.get("fullscreen"):  # a tap is the user gesture fullscreen needs
                adb("shell", "input", "tap", str(natural[1] // 2), str(natural[0] // 2), serial=d)
        if not ready():  # never record Chrome's own bars: try the whole thing again after the backoff
            print(f"viewfinder not ready after 20 s: {self.vf_report}", flush=True)
            raise PhoneLocked("camera page not ready on the phone, retrying")
        time.sleep(4.5)  # Chrome's fullscreen notice
        cam.screen_crop = crop_arg(self.vf_report, natural)

    def _lock_landscape(self, cam):
        """Always the same landscape side, whatever way the phone is turned (the user flips it in the app).
        `cmd window set-user-rotation lock` is atomic; plain `settings put` got overwritten by Android."""
        d = cam.device
        if "rotation" not in cam.settings:  # remember the user's own setting once; restored when cameras stop
            cam.settings["rotation"] = [adb("shell", "settings", "get", "system", k, serial=d).strip() or v
                                        for k, v in (("accelerometer_rotation", "1"), ("user_rotation", "0"))]
            self._save_settings(cam)
        adb("shell", "cmd", "window", "set-fix-to-user-rotation", "enabled", serial=d)  # apps (Chrome) can't turn it
        adb("shell", "cmd", "window", "set-user-rotation", "lock", "1", serial=d)

    def _unlock_rotation(self, cam):
        saved = cam.settings.pop("rotation", None)
        if saved and cam.online:
            adb("shell", "cmd", "window", "set-fix-to-user-rotation", "disabled", serial=cam.device)
            if saved[0] == "1":
                adb("shell", "cmd", "window", "set-user-rotation", "free", serial=cam.device)
            else:
                adb("shell", "cmd", "window", "set-user-rotation", "lock", saved[1], serial=cam.device)
        if saved:
            self._save_settings(cam)

    def _save_settings(self, cam):
        with self.app.lock:
            self.app.con.execute("update cameras set settings_json=? where id=?", (json.dumps(cam.settings), cam.id))

    def _reader(self, cam, proc, take):
        tail = []
        while True:
            try:
                line = proc.out.readline()
            except OSError:  # EIO once the child closes the tty
                break
            if not line:
                break
            line = clean_log(line)
            tail = (tail + [line])[-15:]
            if cam.state != "live":
                m = re.match(r"out_time_us=(\d+)", line)
                if m and int(m[1]) > 0:  # ffmpeg: t0 = now minus media time already written
                    self._went_live(cam, take, now_ms() - int(m[1]) // 1000)
                elif "Recording started" in line:
                    self._went_live(cam, take, now_ms())
                elif "v4l2 sink started" in line and not take:
                    self._went_live(cam, None, None)
        proc.out.close()
        proc.wait()
        intentional = proc.stopping
        with cam.lock:
            tk = next((t for t in cam.takes if t["path"] == take), None)
            if tk:
                tk["end"] = now_ms()
                if intentional:
                    self._maybe_delete(tk, cam)
                else:  # crash: a solve in progress may still need this footage
                    threading.Timer(CUT_DELAY_MS / 1000 + 60, self._maybe_delete_locked, args=(tk, cam)).start()
            if cam.proc is proc:
                cam.proc = None
                cam.state = "off" if intentional else "error"
            if not intentional:
                cam.error = next((l for l in reversed(tail) if "ERROR" in l or "rror" in l), tail[-1] if tail else "exited")
                cam.fails += 1
                cam.next_try = now_ms() + backoff_ms(cam.fails)  # the reconcile loop restarts it after this
                print(f"camera {cam.id} exited: {' | '.join(tail[-5:])}", flush=True)
        self.publish()

    def _went_live(self, cam, take, t0):
        with cam.lock:
            cam.state = "live"
            cam.fails = 0
            tk = next((t for t in cam.takes if t["path"] == take), None) if take else None
            if tk:
                tk["t0"] = t0
        self.publish()

    def stop(self, cam_id):
        cam = self.cams.get(cam_id)
        if not cam:
            return "no such camera"
        cam.want = False
        proc = cam.proc
        if proc:
            proc.stopping = True
            try:
                os.killpg(proc.pid, signal.SIGINT)  # SIGINT lets ffmpeg/scrcpy finalise the mkv
                proc.wait(timeout=6)
            except subprocess.TimeoutExpired:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait(timeout=5)
            except ProcessLookupError:
                pass
            proc.reader.join(timeout=5)  # take bookkeeping done before any restart
        self.publish()
        return None

    def stop_all(self):
        for c in list(self.cams.values()):
            self.stop(c.id)

    def shutdown(self):
        self.alive = False
        self.stop_all()
        for cam in list(self.cams.values()):
            if cam.kind == "scrcpy-display":
                self._unlock_rotation(cam)

    # ---------- the "everything comes live on its own" loop
    def page_open(self):
        if self.app.hub.clients:
            self.page_seen = now_ms()
        return now_ms() - self.page_seen < PAGE_GONE_MS

    def reconcile(self):
        """Start what should run, stop what shouldn't. Called every 2 s."""
        boxes = {b["id"]: b for b in self.active_layout()["boxes"]}
        page = self.page_open()
        for cam in list(self.cams.values()):
            box = boxes.get(f"cam:{cam.id}")
            ready = page and not self.sleeping and cam.online and cam.enabled
            wanted = ready and (cam.record or bool(box and not box["hidden"]))
            if ready and not cam.approved:  # every phone gets 'Start camera?' when the app opens, shown or not
                if not cam.asked:
                    cam.asked = now_ms()
                    threading.Thread(target=self._ask, args=(cam,), daemon=True).start()
                wanted = False
            running = cam.proc is not None and cam.proc.poll() is None
            if wanted and not running and now_ms() >= cam.next_try:
                cam.want = True
                self._start(cam)
            elif not wanted and running:
                self.stop(cam.id)
                if cam.kind == "scrcpy-display":
                    self._unlock_rotation(cam)  # session over: the user's auto-rotate back
        self.sync_recording(wait=False)  # catch a switch that failed

    def wake(self):
        self.last_activity = now_ms()
        if self.sleeping:
            self.sleeping = False
            self.publish()

    def _loop(self):
        while self.alive:
            try:
                self.check()
                self.reconcile()
            except Exception as e:  # the loop (disk guard included) must outlive any one bad tick
                print("camera loop:", e, flush=True)
            time.sleep(1)

    def _discover_loop(self):
        while self.alive:
            try:
                self.discover()
            except Exception as e:
                print("discover:", e, flush=True)
            time.sleep(3)

    # ---------- settings
    def set_record(self, cam_id, record):
        """Any time, even mid-solve: REC off ends that camera's recording now (live view stays)."""
        with self.app.lock:
            self.app.con.execute("update cameras set record=? where id=?", (1 if record else 0, cam_id))
        self.cams[cam_id].record = record
        threading.Thread(target=self.sync_recording, daemon=True).start()
        self.publish()
        return None

    def set_facing(self, cam_id, facing):
        cam = self.cams[cam_id]
        cam.settings["facing"] = facing
        self._save_settings(cam)
        if cam.proc and cam.proc.poll() is None:
            cam.skip_viewfinder = False  # phone page must reload with the other camera
            self.stop(cam_id)  # the loop starts it again with the new camera within 2 s
        self.publish()

    def set_enabled(self, cam_id, on):
        cam = self.cams[cam_id]
        cam.settings.pop("off", None) if on else cam.settings.update(off=True)
        self._save_settings(cam)
        self.publish()  # the loop starts/stops it within 2 s

    def set_timer_running(self, running):  # older pages
        self.set_timer_state("running" if running else "stopped")

    def set_timer_state(self, state):
        """holding = Space down (recording starts now), running, idle = released early, stopped = solve done."""
        self.wake()
        if self.rec_off_timer:
            self.rec_off_timer.cancel()
            self.rec_off_timer = None
        self.timer_since = now_ms() if state == "running" else None
        if state in ("holding", "running"):
            self.recording_wanted = True
        elif state == "idle":
            self.recording_wanted = False
        elif state == "stopped":  # keep filming the post-roll, then back to preview only
            self.rec_off_timer = threading.Timer(POST_MS / 1000 + 0.5, self._recording_off)
            self.rec_off_timer.start()
            return
        threading.Thread(target=self.sync_recording, daemon=True).start()

    def _recording_off(self):
        self.recording_wanted = False
        self.sync_recording()

    def sync_recording(self, wait=True):
        """Restart running cameras whose recording state is wrong (scrcpy can't start/stop --record live)."""
        if not self.sync_lock.acquire(blocking=wait):
            return
        try:
            for cam in list(self.cams.values()):
                running = cam.proc is not None and cam.proc.poll() is None
                has_take = bool(cam.takes and cam.takes[-1]["end"] is None)
                if running and (cam.record and self.recording_wanted) != has_take:
                    cam.skip_viewfinder = True
                    self.stop(cam.id)
                    cam.want = True
                    self._start(cam)
        finally:
            self.sync_lock.release()

    def timing(self):
        # a page closed mid-solve never sends running:false; no real solve lasts 10 min
        return self.timer_since is not None and now_ms() - self.timer_since < 10 * 60 * 1000

    # ---------- clips
    def on_solve(self, solve):
        self.wake()
        sources = []
        for cam in list(self.cams.values()):
            with cam.lock:
                tk = pick_take(cam.takes, solve["started_at"], solve["stopped_at"])
                if tk:
                    tk["pending"] += 2  # one per-camera clip + the composed video
            if not tk:
                if cam.record and cam.state != "off":  # should have been recording: say so instead of "no video"
                    with self.app.lock:
                        db.set_clip(self.app.con, db.add_clip(self.app.con, solve["id"], cam.id, ""), "failed")
                continue
            sources.append((cam, tk, cam.crop))
            rel = f"{solve['session_id']}/{solve['id']}_{cam.id}.mp4"
            with self.app.lock:
                clip_id = db.add_clip(self.app.con, solve["id"], cam.id, rel)
            delay = max(0, solve["stopped_at"] + CUT_DELAY_MS - now_ms()) / 1000
            threading.Timer(delay, self._cut, args=(cam, tk, solve, rel, clip_id, 0), kwargs={"crop": cam.crop}).start()
        if sources:
            rel = f"{solve['session_id']}/{solve['id']}_canvas.mp4"
            with self.app.lock:
                clip_id = db.add_clip(self.app.con, solve["id"], "canvas", rel)
            snapshot = {"boxes": self.active_layout()["boxes"], "texts": self._texts(solve)}
            delay = max(0, solve["stopped_at"] + COMPOSE_DELAY_MS - now_ms()) / 1000
            threading.Timer(delay, self._compose, args=(sources, solve, rel, clip_id, snapshot)).start()

    def _texts(self, solve):
        return compose.texts(self.app.solves_payload(solve["session_id"]), solve["id"])

    def _cut(self, cam, tk, solve, rel, clip_id, attempt, crop=None):
        out = self.data / "clips" / rel
        try:
            ss, dur = clip_window(tk["t0"], solve["started_at"], solve["stopped_at"])
            out.parent.mkdir(parents=True, exist_ok=True)
            # no crop: stream copy (no quality loss, no CPU); crop: re-encode just this clip
            codec = (["-vf", compose.crop_filter(crop), "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "copy"]
                     if crop else ["-c", "copy", "-avoid_negative_ts", "make_zero"])
            r = subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-ss", f"{ss:.3f}", "-i", str(tk["path"]),
                                "-t", f"{dur:.3f}", *codec, "-movflags", "+faststart", str(out)], capture_output=True, text=True)
            got = probe_duration(out) if r.returncode == 0 else 0.0
            if got < 0.8 * dur and attempt == 0 and tk["end"] is None:
                threading.Timer(6, self._cut, args=(cam, tk, solve, rel, clip_id, 1), kwargs={"crop": crop}).start()
                return
            status = clip_status(got, dur, tk["t0"], solve["started_at"])
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            print("cut failed:", e, flush=True)
            status = "failed"
        self._finish(clip_id, solve, out, status, [(cam, tk)], cam.id)

    def _compose(self, sources, solve, rel, clip_id, snapshot):
        out = self.data / "clips" / rel
        try:
            out.parent.mkdir(parents=True, exist_ok=True)
            inputs = [{"box": f"cam:{cam.id}", "path": str(tk["path"]), "t0": tk["t0"], "audio": cam.kind == "scrcpy-camera",
                       "crop": crop} for cam, tk, crop in sources]
            text = compose.has_drawtext()
            if not text:
                print(compose.NO_TEXT, flush=True)
            args = compose.ffmpeg_args(inputs, snapshot["boxes"], snapshot["texts"], solve, str(out), text=text)
            r = compose.run(args, nice=True)
            if r.returncode:
                print("compose failed:", r.stderr[-500:], flush=True)
            status = "ok" if r.returncode == 0 and probe_duration(out) > 0 else "failed"
        except (OSError, ValueError, subprocess.SubprocessError) as e:
            print("compose failed:", e, flush=True)
            status = "failed"
        self._finish(clip_id, solve, out, status, [(cam, tk) for cam, tk, _ in sources], "canvas")

    def _finish(self, clip_id, solve, out, status, sources, camera_id):
        with self.app.lock:
            if db.clip_exists(self.app.con, clip_id):
                db.set_clip(self.app.con, clip_id, status, out.stat().st_size if out.exists() else 0)
            else:
                out.unlink(missing_ok=True)  # solve or its video deleted while we were cutting
        for cam, tk in sources:
            with cam.lock:
                tk["pending"] -= 1
                self._maybe_delete(tk, cam)
        self.app.hub.publish("clip", {"solve_id": solve["id"], "camera_id": camera_id, "status": status})

    def _maybe_delete(self, tk, cam):
        if tk["end"] is not None and tk["pending"] == 0 and tk in cam.takes:
            Path(tk["path"]).unlink(missing_ok=True)
            cam.takes.remove(tk)

    def _maybe_delete_locked(self, tk, cam):
        with cam.lock:
            self._maybe_delete(tk, cam)

    # ---------- disk + idle guard
    def check(self):
        free = shutil.disk_usage(self.data).free
        if now_ms() - getattr(self, "disk_sent", 0) > 10000:
            self.disk_sent = now_ms()
            self.app.hub.publish("disk", {"free_bytes": free})
        running = [c for c in list(self.cams.values()) if c.proc and c.proc.poll() is None]
        if not running:
            return
        if free < MIN_FREE and any(c.record for c in running):  # even mid-solve: a full disk loses everything
            self.banner("Disk below 3 GB free: cameras stopped.")
            self.sleeping = True
            self.stop_all()
        elif not self.timing() and now_ms() - self.last_activity > IDLE_STOP_MS and not self.sleeping:
            self.sleeping = True  # any key on the page wakes them (POST /api/wake)
            self.stop_all()

    # ---------- phones: find, name, move to Wi-Fi
    def discover(self):
        seen, links = {}, {}  # hw serial -> (adb serial, devices -l line); hw -> all its adb serials
        present = set()
        for line in adb("devices", "-l").splitlines()[1:]:
            parts = line.split()
            if len(parts) >= 2 and parts[1] == "offline" and ":" in parts[0]:
                adb("disconnect", parts[0], timeout=4)  # stale Wi-Fi link; reconnected below
            if len(parts) >= 2 and parts[1] == "device":
                present.add(parts[0])
                hw = self.hw_by_serial.get(parts[0])
                if not hw:
                    if now_ms() - self.no_answer.get(parts[0], 0) < 20000:
                        continue  # didn't answer lately: a dead Wi-Fi link held the whole loop for 10 s a pass
                    hw = re.sub(r"[^\w.\-]", "", adb("shell", "getprop", "ro.serialno", serial=parts[0], timeout=5).strip())
                    if not hw:  # no answer: never invent an id (that made a duplicate camera)
                        self.no_answer[parts[0]] = now_ms()
                        if ":" in parts[0]:
                            adb("disconnect", parts[0], timeout=4)  # the known-IP reconnect brings it back when it's up
                        continue
                    self.no_answer.pop(parts[0], None)
                    self.hw_by_serial[parts[0]] = hw
                links.setdefault(hw, []).append(parts[0])
                if hw not in seen or ":" not in parts[0]:  # prefer USB over Wi-Fi when both are up
                    seen[hw] = (parts[0], line)
        for serial in list(self.hw_by_serial):
            if serial not in present:
                del self.hw_by_serial[serial]
        changed = False
        for hw, (serial, line) in seen.items():
            cid = f"phone-{hw}"
            if cid not in self.cams:
                model = (re.search(r"model:(\S+)", line) or [None, serial])[1].replace("_", " ")
                sdk = adb("shell", "getprop", "ro.build.version.sdk", serial=serial).strip()
                # Android 12 (SDK 31) or newer: scrcpy camera mode; older: the screen-viewfinder path
                kind = "scrcpy-camera" if sdk.isdigit() and int(sdk) >= 31 else "scrcpy-display"
                taken = {c.loopback for c in self.cams.values()}
                loop = next((d for d in (["/dev/video10", "/dev/video11"] if kind == "scrcpy-camera" else ["/dev/video11", "/dev/video10"])
                             if d not in taken), "")
                row = {"id": cid, "name": model, "kind": kind,
                       "device": serial, "loopback": loop, "record": 1, "slot": ""}
                with self.app.lock:
                    self.app.con.execute("insert into cameras(id,name,kind,device,loopback,record,slot) "
                                         "values(:id,:name,:kind,:device,:loopback,:record,:slot)", row)
                self.cams[cid] = Cam(row)
                changed = True
            cam = self.cams[cid]
            if not cam.online or cam.device != serial:
                cam.online, cam.device, changed = True, serial, True
                cam.android = adb("shell", "getprop", "ro.build.version.release", serial=serial).strip()
                with self.app.lock:
                    self.app.con.execute("update cameras set device=? where id=?", (serial, cid))
            recording = bool(cam.takes and cam.takes[-1]["end"] is None)
            if (":" not in serial and not any(":" in s for s in links[hw]) and not recording and not self.timing()
                    and now_ms() - cam.wifi_tried > 30000):  # on USB only: add Wi-Fi while not filming
                cam.wifi_tried = now_ms()
                self._enable_wifi(cam, serial)
        for cam in list(self.cams.values()):
            if cam.kind != "webcam" and cam.online and cam.id[6:] not in seen:
                cam.online, changed = False, True
                cam.asked = 0  # back later without an OK: ask on the phone again
        lost = [c for c in list(self.cams.values()) if c.kind != "webcam" and not c.online and c.enabled]
        if lost and now_ms() - self.last_connect > 10000:  # known phones that dropped off: last address first
            self.last_connect = now_ms()
            for cam in lost:
                if cam.settings.get("wifi"):
                    adb("connect", f"{cam.settings['wifi']}:5555", timeout=4)
        nets = my_networks()
        if nets != self.nets:  # new network (hotspot <-> home Wi-Fi): phones have new addresses
            self.nets, self.not_ours, self.scan_until, self.scan_due = nets, set(), now_ms() + 120000, 0
        if lost and self.page_open() and now_ms() < self.scan_until and now_ms() >= self.scan_due:
            self.scan_due = now_ms() + 15000
            self.scan_lan(present)
        if changed:
            self.publish()

    def scan_lan(self, present):
        """Find known phones on whatever network the laptop is on now; the next discover() pass picks them
        up from `adb devices`. Anything else answering on 5555 is disconnected and left alone for 10 min.
        A phone that was rebooted has adb Wi-Fi off again: it needs USB once (discover turns it back on)."""
        hosts = [h for h in lan_hosts(self.nets or "") if f"{h}:5555" not in present and h not in self.not_ours]
        for h in open_adb_port(hosts):
            serial = f"{h}:5555"
            adb("connect", serial, timeout=4)
            hw = re.sub(r"[^\w.\-]", "", adb("shell", "getprop", "ro.serialno", serial=serial, timeout=4).strip())
            cam = self.cams.get(f"phone-{hw}") if hw else None
            if not cam or cam.kind == "webcam":
                adb("disconnect", serial, timeout=4)  # not one of ours (or it refused us): never again on this network
                self.not_ours.add(h)
                continue
            if cam.settings.get("wifi") != h:
                cam.settings["wifi"] = h
                self._save_settings(cam)

    def _ask(self, cam):
        """Put the 'Start camera?' page on the phone (screen woken; it shows once the user unlocks)."""
        d = cam.device
        adb("shell", "input", "keyevent", "KEYCODE_WAKEUP", serial=d)
        adb("reverse", f"tcp:{PORT}", f"tcp:{PORT}", serial=d)
        adb("shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", phone_url(cam),
            "--es", "com.android.browser.application_id", "cubetimer", "com.android.chrome", serial=d)  # same tab as the viewfinder
        self.publish()

    def phone_action(self, cam, action):
        """From the phone's page: start = OK to film, stop = cut the sending (the loop stops it within 1 s)."""
        print(f"phone {cam.id}: {action}", flush=True)
        if action == "start":
            cam.approved, cam.fails, cam.next_try = True, 0, 0
        elif action == "stop":
            cam.approved = False
            cam.asked = cam.asked or now_ms()  # don't pop the question straight back up
        else:
            self.reconnect(cam)
        self.publish()

    def reconnect(self, cam):
        """'Reconnect' (laptop or phone): retry now instead of after the backoff, look for the phone on this
        network now, and put the 'Start camera?' page back on the phone if it has no OK."""
        cam.fails, cam.next_try = 0, 0
        self.scan_due = self.last_connect = 0
        self.scan_until, self.not_ours = now_ms() + 120000, set()
        if not cam.approved and cam.online:
            cam.asked = now_ms()  # ask now, even if this layout hides it: the user pressed the button
            threading.Thread(target=self._ask, args=(cam,), daemon=True).start()
        elif not cam.approved:
            cam.asked = 0  # offline: the loop asks once it's back
        if cam.proc and cam.proc.poll() is None and cam.state != "live":
            self.stop(cam.id)  # stuck starting: the loop starts it fresh

    def _enable_wifi(self, cam, serial):
        """Once per phone boot, before its camera starts: adbd restart kills a running scrcpy."""
        if adb("shell", "getprop", "service.adb.tcp.port", serial=serial).strip() == "5555":
            pass
        else:
            adb("tcpip", "5555", serial=serial)
            time.sleep(3)  # adbd restarts; the USB link comes back by itself
        ip = wifi_ip(adb("shell", "ip", "-4", "addr", "show", serial=serial), my_networks())
        if ip and cam.settings.get("wifi") != ip:
            cam.settings["wifi"] = ip
            self._save_settings(cam)
        if ip:
            adb("connect", f"{ip}:5555", timeout=4)

    # ---------- HTTP routes (called by server.Handler)
    def route(self, method, path, body):
        if path == "/api/cams" and method == "GET":
            return ({"cams": self.status(), "sleeping": self.sleeping},)
        if path == "/api/viewfinder" and method == "POST":  # the phone's viewfinder page reporting in
            self.vf_report = {"fullscreen": bool(body.get("fullscreen")), "camera": bool(body.get("camera")),
                              "rect": body.get("rect"), "screen": body.get("screen"), "at": now_ms()}
            return ({"ok": True},)
        if path == "/api/wake" and method == "POST":
            self.wake()
            return ({"ok": True},)
        res = layoutapi.layout_routes(self.app, self.cam_box_ids, method, path, body)
        if res is not None:
            return res
        m = re.fullmatch(r"/api/phone/([\w.\-]+)", path)
        if m and m[1] in self.cams and self.cams[m[1]].kind != "webcam" and method in ("GET", "POST"):
            cam = self.cams[m[1]]
            if method == "POST":
                if body.get("action") not in ("start", "stop", "restart"):
                    return ({"error": "action must be start, stop or restart"}, 400)
                self.phone_action(cam, body["action"])
            return (cam.status(),)
        m = re.fullmatch(r"/api/cams/([\w.\-]+)", path)
        if m and m[1] in self.cams and method == "PATCH" and body.get("reconnect"):
            self.reconnect(self.cams[m[1]])
            self.publish()
            return ({"ok": True},)
        if m and m[1] in self.cams and method == "PATCH" and "crop" in body:
            try:
                crop = clean_crop(body["crop"])
            except ValueError as e:
                return ({"error": str(e)}, 400)
            cam = self.cams[m[1]]
            cam.settings.pop("crop", None) if crop is None else cam.settings.update(crop=crop)
            self._save_settings(cam)
            self.publish()
            return ({"ok": True},)
        if m and m[1] in self.cams and method == "PATCH" and "facing" in body:
            if body["facing"] not in ("front", "back") or self.cams[m[1]].kind == "webcam":
                return ({"error": "facing must be front or back (phones only)"}, 400)
            self.set_facing(m[1], body["facing"])
            return ({"ok": True},)
        if m and m[1] in self.cams and method == "PATCH" and ("record" in body or "enabled" in body):
            if "enabled" in body:
                self.set_enabled(m[1], bool(body["enabled"]))
            if "record" in body:
                self.set_record(m[1], bool(body["record"]))
            return ({"ok": True},)
        return None
