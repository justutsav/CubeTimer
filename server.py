"""Cube Timer server: JSON API, SSE, static files, camera manager. Python stdlib only."""
import collections
import json
import os
import queue
import re
import shutil
import socketserver
import sys
import threading
import time
import webbrowser
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

import cstimer
import cubetimer
import db
import report
import stats
from scramble import scramble

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
PHONE = ROOT / "docs" / "phone"
HOST, PORT = "127.0.0.1", 8765
VERSION = (ROOT / "VERSION").read_text().strip()
REPO = "justutsav/CubeTimer"
# explicit, not the OS registry: Windows can map .js to text/plain, which breaks ES modules
MIME = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
        ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml",
        ".json": "application/json", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2",
        ".ttf": "font/ttf", ".mp4": "video/mp4", ".webm": "video/webm", ".mkv": "video/x-matroska",
        ".txt": "text/plain; charset=utf-8"}
KEEPALIVE = 5  # s between SSE pings: a closed page is noticed within two of them
MAX_JSON = 1 << 20  # bytes a JSON request may carry
MAX_IMPORT = 64 << 20  # a csTimer export
THEMES = ("light", "dark", "system")


class Hub:
    """Server-sent events fan-out."""

    def __init__(self):
        self.clients, self.lock = [], threading.Lock()
        self.seen = False  # a page has connected at least once
        self.idle_since = None  # monotonic time the last page disconnected
        self.bye = None  # monotonic time a page said it is leaving; cleared when a page connects

    def subscribe(self):
        q = queue.Queue(maxsize=100)
        with self.lock:
            self.clients.append(q)
            self.seen, self.bye = True, None
        return q

    def unsubscribe(self, q):
        with self.lock:
            self.clients.remove(q)
            if not self.clients:
                self.idle_since = time.monotonic()

    def publish(self, event, data):
        msg = f"event: {event}\ndata: {json.dumps(data)}\n\n".encode()
        with self.lock:
            for q in self.clients:
                try:
                    q.put_nowait(msg)
                except queue.Full:
                    pass  # slow client drops events; it re-fetches state on reconnect


class NoCams:
    def on_solve(self, solve):
        pass

    def shutdown(self):
        pass

    def set_timer_running(self, running):
        pass

    def status(self):
        return []


class BadRequest(Exception):
    pass


def unlink_quiet(path):
    """Never raises: on Windows a file that a player or a virus scanner still holds cannot be removed right now."""
    try:
        path.unlink(missing_ok=True)
    except OSError as e:
        print("file not removed:", e, flush=True)


def num(body, key):
    v = body.get(key)
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise BadRequest(f"{key} must be a number")
    return int(v)


class App:
    def __init__(self, data_dir, cams=None):
        self.data = Path(data_dir).resolve()  # compose runs in the font folder: paths must be absolute
        (self.data / "clips").mkdir(parents=True, exist_ok=True)
        self.con = db.connect(str(self.data / "cube.db"))
        # a run that stopped while a video was still being made left it "pending": nothing will ever finish it
        self.con.execute("update clips set status='failed' where status='pending'")
        self.lock = threading.Lock()
        self.hub = Hub()
        self.cams = cams or NoCams()
        self.mode = "none"  # main() sets "native" or "browser"
        self.current = {}  # profile id -> this run's session id
        self.log = collections.deque(maxlen=300)  # last server output lines, for reports (main() tees stdout into it)

    def current_session(self, profile_id, create=False):
        """One session per profile per server run, made at its first solve (no solve, no session)."""
        with self.lock:
            sid = self.current.get(profile_id)
            if sid is None and create:
                d = datetime.now()
                sid = self.current[profile_id] = db.add_session(self.con, f"{d.day} {d:%b %Y}, {d:%H:%M}", profile_id)
            return sid

    def solves_payload(self, session_id, profile_id=None):
        """Annotates every solve of the profile (PB is all-time) and returns the rows of session_id (None = all).
        A known session decides the profile itself; an unknown one gives no rows but still the profile's pb_*."""
        with self.lock:
            if session_id is not None:
                r = self.con.execute("select profile_id from sessions where id=?", (session_id,)).fetchone()
                profile_id = r["profile_id"] if r else (-1 if profile_id is None else profile_id)
            rows = db.solves(self.con, None, profile_id)
        ann = stats.annotate(rows, session_id)
        for r, a in zip(rows, ann["rows"]):
            r.update(eff=a["eff"], ao5=a["ao5"], ao12=a["ao12"], pb_now=a["pb"])
        return {"solves": [r for r in rows if session_id is None or r["session_id"] == session_id], "summary": ann["summary"]}

    def add_solve(self, b):
        t, ms, stopped = num(b, "started_at"), num(b, "time_ms"), num(b, "stopped_at")
        pen = b.get("penalty", "")
        if pen not in db.PENALTIES or ms < 0:
            raise BadRequest("bad penalty or time")
        rec = b.get("recorded", [])
        if not isinstance(rec, list) or not all(isinstance(x, str) for x in rec):
            raise BadRequest("recorded must be a list of camera ids")
        # session_id wins (imports, tests, the old page); otherwise the profile's session of this run
        sid = num(b, "session_id") if "session_id" in b else self.current_session(num(b, "profile_id"), create=True)
        with self.lock:
            if not self.con.execute("select 1 from sessions where id=?", (sid,)).fetchone():
                raise BadRequest("no such session")
            new_id = db.add_solve(self.con, sid, ms, pen, str(b.get("scramble", "")), t, stopped)
        pb = next(r["pb_now"] for r in self.solves_payload(sid)["solves"] if r["id"] == new_id)
        with self.lock:
            db.set_pb(self.con, new_id, pb)
            if pb:
                db.set_star(self.con, new_id, True)
            row = db.solve(self.con, new_id)
        row["recorded"] = rec
        self.cams.on_solve(row)
        return {"id": new_id, "pb": pb, "session_id": sid}

    def remove_clip_files(self, rels):
        for rel in rels:
            if rel:  # a "failed" clip has no file ("" would point at clips/ itself)
                unlink_quiet(self.data / "clips" / rel)


class Handler(BaseHTTPRequestHandler):
    app: App = None
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    # ---------- helpers
    def send_json(self, obj, status=200):
        raw = json.dumps(obj).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def body(self, limit=MAX_JSON):
        n = self.headers.get("Content-Length") or "0"
        n = int(n) if n.isdigit() else -1
        if not 0 <= n <= limit:
            self.close_connection = True  # the body stays unread: never parse it as the next request
            raise BadRequest("request too large" if n > limit else "bad Content-Length")
        return self.rfile.read(n) if n else b""

    def json_body(self):
        try:
            b = json.loads(self.body() or b"{}")
        except json.JSONDecodeError:
            raise BadRequest("invalid JSON")
        if not isinstance(b, dict):
            raise BadRequest("expected object")
        return b

    def send_file(self, root, rel):
        root = root.resolve()
        p = (root / unquote(rel)).resolve()
        if not p.is_relative_to(root) or not p.is_file():
            return self.send_json({"error": "not found"}, 404)
        size = p.stat().st_size
        start, end = 0, size - 1
        m = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range", ""))
        if m and (m[1] or m[2]):
            if m[1]:
                start, end = int(m[1]), min(int(m[2]) if m[2] else size - 1, size - 1)
            else:
                start = max(size - int(m[2]), 0)
            if start > end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.send_header("Content-Length", "0")
                self.end_headers()
                return
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        else:
            self.send_response(200)
        self.send_header("Content-Type", MIME.get(p.suffix.lower(), "application/octet-stream"))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        with open(p, "rb") as f:
            f.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = f.read(min(1 << 16, left))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)

    def sse(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        q = self.app.hub.subscribe()
        try:
            cams = self.app.cams
            first = cams.payload() if hasattr(cams, "payload") else {"cams": cams.status(), "sleeping": getattr(cams, "sleeping", False)}
            self.wfile.write(f"event: cams\ndata: {json.dumps(first)}\n\n".encode())
            while True:
                try:
                    msg = q.get(timeout=KEEPALIVE)
                except queue.Empty:
                    msg = b": keepalive\n\n"
                self.wfile.write(msg)
                self.wfile.flush()
        except ConnectionError:  # the page went away (Windows reports it as ConnectionAbortedError)
            pass
        finally:
            self.app.hub.unsubscribe(q)
            self.close_connection = True

    # ---------- routing
    def dispatch(self, method):
        u = urlparse(self.path)
        path, qs = u.path, parse_qs(u.query)
        a = self.app
        # only this machine's own pages (and the phone via adb reverse, as localhost) may talk to us:
        # blocks other websites (CSRF) and DNS-rebinding reads of the clips
        port = self.server.server_address[1]
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        # browsers say where a request comes from: another site may not even embed a clip or the event stream.
        # Following a link to the app's front page is fine. No header (curl, old browsers): the rules above decide.
        site = self.headers.get("Sec-Fetch-Site")
        foreign = site not in (None, "same-origin", "none") and not (
            method == "GET" and path == "/" and self.headers.get("Sec-Fetch-Mode") == "navigate")
        if (self.headers.get("Host") not in hosts or foreign
                or (method != "GET" and origin and origin not in {f"http://{h}" for h in hosts})):
            self.close_connection = True  # the body stays unread: a hostile page could send gigabytes
            return self.send_json({"error": "forbidden"}, 403)
        try:
            if method == "GET":
                if path == "/":
                    return self.send_file(WEB, "index.html")
                if path.startswith("/web/"):
                    return self.send_file(WEB, path[5:])
                if path.startswith("/phone/"):  # the phone camera page, also served by GitHub Pages
                    return self.send_file(PHONE, path[7:] or "index.html")
                if path.startswith("/clips/"):
                    return self.send_file(a.data / "clips", path[7:])
                if path == "/events":
                    return self.sse()
                if path == "/api/sessions":
                    with a.lock:
                        return self.send_json({"sessions": db.sessions(a.con)})
                if path == "/api/profiles":
                    with a.lock:
                        return self.send_json({"profiles": db.profiles(a.con), "main_id": db.MAIN_PROFILE})
                if path == "/api/solves":
                    sid, pid = qs.get("session", ["0"])[0], qs.get("profile", [None])[0]
                    pid = None if pid is None else int(pid)
                    if sid == "current":
                        cur = a.current_session(db.MAIN_PROFILE if pid is None else pid)
                        # before the first solve: no rows, but the summary still has the all-time pb_*
                        res = a.solves_payload(-1 if cur is None else cur, db.MAIN_PROFILE if pid is None else pid)
                        return self.send_json({**res, "session_id": cur})
                    return self.send_json(a.solves_payload(None if sid == "all" else int(sid), pid))
                if path == "/api/prefs":
                    with a.lock:
                        return self.send_json(json.loads(db.get_setting(a.con, "prefs", "{}")))
                if path == "/api/scramble":
                    return self.send_json({"scramble": scramble()})
                if path == "/api/app":
                    return self.send_json({"version": VERSION, "mode": a.mode, "platform": sys.platform, "repo": REPO})
                if path == "/api/disk":
                    return self.send_json({"free_bytes": shutil.disk_usage(a.data).free})
            if method == "POST":
                if path == "/api/sessions":
                    b = self.json_body()
                    name = str(b.get("name", "")).strip()[:60]
                    if not name:
                        raise BadRequest("name required")
                    with a.lock:
                        return self.send_json({"id": db.add_session(a.con, name, num(b, "profile_id") if "profile_id" in b else db.MAIN_PROFILE)})
                if path == "/api/profiles":
                    name = str(self.json_body().get("name", "")).strip()[:40]
                    if not name:
                        raise BadRequest("name required")
                    with a.lock:
                        return self.send_json({"id": db.add_profile(a.con, name)})
                if path == "/api/solves":
                    return self.send_json(a.add_solve(self.json_body()))
                if path == "/api/import":
                    try:
                        parsed = cstimer.parse(self.body(MAX_IMPORT).decode("utf-8", "replace"))
                    except ValueError as e:
                        raise BadRequest(str(e))
                    pid = qs.get("profile", [str(db.MAIN_PROFILE)])[0]
                    with a.lock:
                        ids = db.import_sessions(a.con, parsed, int(pid) if pid.isdigit() else -1)
                    return self.send_json({"session_ids": ids, "solves": sum(len(s["solves"]) for s in parsed)})
                if path == "/api/bye":  # a page is leaving (closed or reloading)
                    self.body()
                    with a.hub.lock:
                        a.hub.bye = time.monotonic()
                    return self.send_json({"ok": True})
                if path == "/api/report":
                    b = self.json_body()
                    desc, browser = b.get("description", ""), b.get("browser", "")
                    if not isinstance(desc, str) or not isinstance(browser, str):
                        raise BadRequest("description and browser must be text")
                    with a.lock:
                        pair = db.get_setting(a.con, "pair_id", "")
                    info = {"version": VERSION, "mode": a.mode, "platform": sys.platform}
                    text = report.build(info, a.cams.status(), list(a.log), desc[:4000], browser[:200], [pair])
                    url = report.issue_url(REPO, text)
                    if b.get("open") is True:
                        webbrowser.open(url)  # the user's default browser, where they are logged in to GitHub
                    return self.send_json({"text": text, "url": url})
                if path == "/api/timer":
                    b = self.json_body()
                    if b.get("state") in ("holding", "running", "idle", "stopped") and hasattr(a.cams, "set_timer_state"):
                        a.cams.set_timer_state(b["state"])
                    else:
                        a.cams.set_timer_running(bool(b.get("running")))
                    return self.send_json({"ok": True})
            m = re.fullmatch(r"/api/solves/(\d+)/clips", path)
            if m and method == "DELETE":  # delete the video, keep the solve
                with a.lock:
                    if not db.solve(a.con, int(m[1])):
                        return self.send_json({"error": "not found"}, 404)
                    a.remove_clip_files(db.delete_clips(a.con, int(m[1])))
                return self.send_json({"ok": True})
            m = re.fullmatch(r"/api/solves/(\d+)/clips/([\w.\-]+)", path)
            if m and method == "POST":  # a browser camera's recording; the cams object reads the body itself
                n = self.headers.get("Content-Length", "")
                try:
                    res = (a.cams.upload(int(m[1]), m[2], qs, int(n) if n.isdigit() else None, self.rfile)
                           if hasattr(a.cams, "upload") else ({"error": "not found"}, 404))
                except Exception:
                    self.close_connection = True
                    raise
                if len(res) > 1 and res[1] >= 400:
                    self.close_connection = True  # the body may be partly unread: never parse it as the next request
                return self.send_json(*res)
            if path == "/api/prefs" and method == "PATCH":
                b = self.json_body()
                for k, v in b.items():
                    if not (k in ("onboarded", "tour_done") and isinstance(v, bool) or k == "theme" and v in THEMES):
                        raise BadRequest(f"bad pref {k!r}")
                with a.lock:
                    prefs = {**json.loads(db.get_setting(a.con, "prefs", "{}")), **b}
                    db.set_setting(a.con, "prefs", json.dumps(prefs))
                return self.send_json(prefs)
            m = re.fullmatch(r"/api/profiles/(\d+)", path)
            if m and method == "PATCH":
                name = self.json_body().get("name")
                if not isinstance(name, str) or not 1 <= len(name.strip()) <= 40:
                    raise BadRequest("name must be 1 to 40 characters")
                with a.lock:
                    if not db.rename_profile(a.con, int(m[1]), name.strip()):
                        return self.send_json({"error": "not found"}, 404)
                return self.send_json({"ok": True})
            m = re.fullmatch(r"/api/solves/(\d+)", path)
            if m and method in ("PATCH", "DELETE"):
                sid = int(m[1])
                with a.lock:
                    if not db.solve(a.con, sid):
                        return self.send_json({"error": "not found"}, 404)
                    if method == "DELETE":
                        a.remove_clip_files(db.delete_solve(a.con, sid))
                        return self.send_json({"ok": True})
                    b = self.json_body()
                    try:
                        if "penalty" in b:
                            db.set_penalty(a.con, sid, b["penalty"])
                        if "starred" in b:
                            db.set_star(a.con, sid, bool(b["starred"]))
                        if "session_id" in b:
                            db.move_solve(a.con, sid, num(b, "session_id"))
                    except ValueError as e:
                        raise BadRequest(str(e))
                    return self.send_json({"ok": True})
            if hasattr(a.cams, "route"):
                res = a.cams.route(method, path, self.json_body() if method in ("POST", "PATCH") else {})
                if res is not None:
                    return self.send_json(*res)
            return self.send_json({"error": "not found"}, 404)
        except (BadRequest, ValueError) as e:
            return self.send_json({"error": str(e)}, 400)
        except ConnectionError:  # the page went away mid-answer
            pass

    def do_GET(self):
        self.dispatch("GET")

    def do_POST(self):
        self.dispatch("POST")

    def do_PATCH(self):
        self.dispatch("PATCH")

    def do_DELETE(self):
        self.dispatch("DELETE")


class Server(ThreadingHTTPServer):
    daemon_threads = True
    # On Windows SO_REUSEADDR lets a second process listen on a port that is already taken: a double launch
    # would run two servers on one database. Elsewhere it only skips the wait after a restart.
    allow_reuse_address = os.name != "nt"

    def server_bind(self):
        # HTTPServer.server_bind also looks up this machine's full name (socket.getfqdn). Where that look-up is
        # slow, the app would open late. Nothing here uses that name.
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = self.server_address[:2]


def make_server(data_dir, port=PORT, cams=None):
    app = App(data_dir, cams)
    handler = type("BoundHandler", (Handler,), {"app": app})
    httpd = Server((HOST, port), handler)
    httpd.app = app
    return httpd


class LogTee:
    """Wraps a stream (sys.stdout): writes pass through, finished lines also go into `lines` (a bounded deque)."""

    def __init__(self, stream, lines):
        self.stream, self.lines, self.part, self.lock = stream, lines, "", threading.Lock()

    def write(self, s):
        with self.lock:
            n = self.stream.write(s)
            *done, self.part = (self.part + s).split("\n")
            self.lines.extend(done)
        return n

    def flush(self):
        self.stream.flush()

    def __getattr__(self, name):
        return getattr(self.stream, name)


def watch_idle(httpd, bye_wait=8, lone_wait=45):
    """Stops the server once a page has been seen and then none is connected: bye_wait s after a page said bye,
    lone_wait s without one (a crashed or killed page). A video still being made is finished first.
    Runs in a daemon thread."""
    hub = httpd.app.hub

    def run():
        while True:
            time.sleep(0.5)
            now = time.monotonic()
            with hub.lock:
                lone = hub.seen and not hub.clients
                quiet = lone and (hub.bye is not None and now - hub.bye >= bye_wait or now - hub.idle_since >= lone_wait)
            if quiet and getattr(httpd.app.cams, "busy", lambda: False)():
                continue  # bounded: the camera backend gives up on a missing upload after its own watchdog
            if quiet:
                print("no page open: stopping", flush=True)
                return httpd.shutdown()

    t = threading.Thread(target=run, daemon=True)
    t.start()
    return t


def prefer_full_ffmpeg(env, platform, isdir=os.path.isdir):
    """macOS: Homebrew's plain ffmpeg cannot write text on video. Its ffmpeg-full can, but Homebrew keeps that one
    off the PATH: put its folder first, so every ffmpeg and ffprobe call of this run finds it."""
    if platform != "darwin":
        return
    found = [d for d in ("/opt/homebrew/opt/ffmpeg-full/bin", "/usr/local/opt/ffmpeg-full/bin") if isdir(d)]
    if found:
        env["PATH"] = os.pathsep.join(found + [env.get("PATH", "")])


def native_ready():
    """The Linux camera setup is in place: v4l2loopback devices and the vendored scrcpy (same path as cameras.SCRCPY)."""
    return (sys.platform.startswith("linux") and Path("/dev/video12").exists()
            and (ROOT / "vendor" / "scrcpy-linux-x86_64-v5.0.1" / "scrcpy").is_file())


def pick_backend(env, con, platform, ready):
    """Returns "native" or "browser". The env var wins and is not stored; otherwise the choice is sticky: a stored
    choice, then a database that already has native camera rows, then a one-time detection that is stored."""
    forced = env.get("CUBETIMER_CAMERAS")
    if forced in ("native", "browser"):
        return forced
    stored = db.get_setting(con, "backend")
    if stored in ("native", "browser"):
        return stored
    if con.execute("select 1 from cameras").fetchone():
        mode = "native"  # an existing native setup never silently flips
    else:
        mode = "native" if platform.startswith("linux") and ready else "browser"
    db.set_setting(con, "backend", mode)
    return mode


def _sigterm(*_):
    raise KeyboardInterrupt  # kill/pkill must stop the camera children too (they run in their own sessions)


def main():
    import signal
    data = cubetimer.data_dir(os.environ)  # tests/demos point it elsewhere with CUBETIMER_DATA
    prefer_full_ffmpeg(os.environ, sys.platform)
    port = int(os.environ.get("CUBETIMER_PORT") or PORT)
    httpd = make_server(data, port=port)
    # run.sh starts us in the background, where bash hands us SIGINT ignored; scrcpy inherited that, so every
    # camera stop sat 6 s and ended in SIGKILL (mkv never finalised). A Python handler resets to default on exec.
    signal.signal(signal.SIGINT, signal.default_int_handler)
    app = httpd.app
    # stderr has the tracebacks. Started without a console (Windows pythonw) both streams can be None.
    sys.stdout, sys.stderr = (LogTee(s or open(os.devnull, "w"), app.log) for s in (sys.stdout, sys.stderr))
    with app.lock:
        app.mode = pick_backend(os.environ, app.con, sys.platform, native_ready())
    if app.mode == "native":
        from cameras import Cams  # Linux only: imported only in native mode
        app.cams = Cams(app, discover=not os.environ.get("CUBETIMER_NO_DISCOVER"))
    else:
        try:
            from browsercams import BrowserCams
            app.cams = BrowserCams(app)
        except ModuleNotFoundError as e:
            if e.name != "browsercams":
                raise
            print("browser cameras not available yet: running without cameras", flush=True)
    signal.signal(signal.SIGTERM, _sigterm)
    if os.environ.get("CUBETIMER_EXIT_WHEN_IDLE") == "1":  # set by the launcher: the server ends with the app window
        watch_idle(httpd)
    print(f"Cube Timer on http://{HOST}:{port}", flush=True)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.app.cams.shutdown()
        print("cameras stopped", flush=True)


if __name__ == "__main__":
    sys.exit(main())
