import json
import os
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import cubetimer

ROOT = Path(__file__).resolve().parent.parent
ODD = "José O'Neil dir"  # space, apostrophe and a non-ASCII letter

# Stands in for server.py: answers /api/app and notes its pid and the env it got, one line per start.
STUB_SERVER = """
import json, os, socketserver
from http.server import BaseHTTPRequestHandler, HTTPServer
print("stub: started", flush=True)
with open(os.path.join(os.environ["CUBETIMER_DATA"], "starts.txt"), "a") as f:
    f.write(json.dumps([os.getpid(), os.environ.get("CUBETIMER_EXIT_WHEN_IDLE")]) + "\\n")
class H(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.end_headers(); self.wfile.write(b"{}")
    def log_message(self, *a): pass
class S(HTTPServer):
    server_bind = socketserver.TCPServer.server_bind  # as server.py: no look-up of this machine's name
httpd = S(("127.0.0.1", int(os.environ["CUBETIMER_PORT"])), H)
print("stub: listening", flush=True)
httpd.serve_forever()
"""


class FindBrowser(unittest.TestCase):
    def test_find_browser_windows_edge(self):
        env = {"ProgramFiles": r"C:\Program Files", "ProgramFiles(x86)": r"C:\Program Files (x86)",
               "LOCALAPPDATA": r"C:\Users\a\AppData\Local"}
        edge = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
        self.assertEqual(cubetimer.find_browser("win32", env, lambda n: None, lambda p: p == edge), edge)

    def test_find_browser_macos_chrome(self):
        chrome = "/Users/a/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        found = cubetimer.find_browser("darwin", {"HOME": "/Users/a"}, lambda n: None, lambda p: p == chrome)
        self.assertEqual(found, chrome)

    def test_find_browser_linux_which(self):
        which = {"chromium-browser": "/usr/bin/chromium-browser"}.get
        self.assertEqual(cubetimer.find_browser("linux", {}, which, lambda p: True), "/usr/bin/chromium-browser")

    def test_find_browser_none(self):
        for platform in ("win32", "darwin", "linux"):
            env = {"ProgramFiles": r"C:\Program Files", "HOME": "/home/a"}
            self.assertIsNone(cubetimer.find_browser(platform, env, lambda n: None, lambda p: False))


class Launcher(unittest.TestCase):
    def test_data_dir_env_and_default(self):
        self.assertEqual(cubetimer.data_dir({}), ROOT / "data")
        self.assertEqual(cubetimer.data_dir({"CUBETIMER_DATA": ""}), ROOT / "data")
        self.assertEqual(cubetimer.data_dir({"CUBETIMER_DATA": "/tmp/x y"}), Path("/tmp/x y"))

    def test_installed_copy_keeps_data_beside_the_app_folder(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            app = Path(tmp) / "CubeTimer" / "app"
            app.mkdir(parents=True)
            self.assertEqual(cubetimer.default_data(app), app / "data")  # a plain download that happens to be called app
            (app.parent / "data").mkdir()
            self.assertEqual(cubetimer.default_data(app), app.parent / "data")  # installed: an update replaces app/
            self.assertEqual(cubetimer.default_data(app.parent), app.parent / "data")

    def test_paths_with_spaces_quoted(self):
        data = Path(tempfile.gettempdir()) / ODD
        cmd = cubetimer.browser_command("/opt/My Browser/chrome", "http://127.0.0.1:8765", data)
        self.assertEqual(cmd[0], "/opt/My Browser/chrome")
        self.assertIn(f"--user-data-dir={data / 'chrome-profile'}", cmd)
        self.assertEqual(len(cmd), 6)
        # the list survives a round trip through a shell command line as the same arguments
        self.assertEqual(shlex.split(shlex.join(cmd)), cmd)

    def test_main_starts_server_once(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            tmp = Path(tmp)
            stub = tmp / "stub.py"
            stub.write_text(STUB_SERVER, encoding="utf-8")
            data = tmp / ODD
            env = {"CUBETIMER_DATA": str(data), "CUBETIMER_PORT": "8848", "CUBETIMER_CAMERAS": "browser"}
            with mock.patch.dict(os.environ, env), mock.patch.object(cubetimer, "SERVER", stub), \
                    mock.patch.object(cubetimer, "find_browser", return_value=None), \
                    mock.patch("webbrowser.open") as opened:
                def log():  # what the stub wrote: shown when it did not come up
                    path = data / "server.log"
                    return "server.log: " + (path.read_text(errors="replace") if path.exists() else "(none)")

                try:
                    self.assertEqual(cubetimer.main(), 0, log())
                    self.assertEqual(cubetimer.main(), 0, log())  # second run finds the server and starts none
                finally:
                    starts = (data / "starts.txt").read_text().splitlines() if (data / "starts.txt").exists() else []
                    for line in starts:
                        os.kill(json.loads(line)[0], signal.SIGTERM)
                    time.sleep(0.3)
            self.assertEqual(len(starts), 1)
            self.assertEqual(json.loads(starts[0])[1], "1")  # CUBETIMER_EXIT_WHEN_IDLE
            self.assertEqual(opened.call_args_list, [mock.call("http://127.0.0.1:8848")] * 2)
            self.assertIn("stub: listening", (data / "server.log").read_text())


@unittest.skipIf(os.name == "nt" or not shutil.which("bash"), "install.sh is for macOS and Linux")
class InstallSh(unittest.TestCase):
    def install(self, home, ct_home):
        env = dict(os.environ, HOME=str(home), CUBETIMER_HOME=str(ct_home), CUBETIMER_SRC=str(ROOT))
        # own session: no terminal, so a missing-package offer is skipped instead of waiting for an answer
        return subprocess.run(["bash", str(ROOT / "install.sh")], env=env, stdin=subprocess.DEVNULL,
                              capture_output=True, text=True, timeout=120, start_new_session=True)

    def test_install_sh_local_source(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            home = Path(tmp) / "home"
            ct = home / ODD / "CubeTimer"
            first = self.install(home, ct)
            self.assertEqual(first.returncode, 0, first.stdout + first.stderr)
            (ct / "data" / "cubetimer.db").write_text("keep me")
            (ct / "app" / "stale.txt").write_text("from the old version")
            second = self.install(home, ct)
            self.assertEqual(second.returncode, 0, second.stdout + second.stderr)

            self.assertEqual((ct / "data" / "cubetimer.db").read_text(), "keep me")
            self.assertTrue((ct / "app" / "cubetimer.py").exists())
            self.assertFalse((ct / "app" / "stale.txt").exists())  # update replaces the whole app folder
            for absent in ("data", "vendor", ".git"):
                self.assertFalse((ct / "app" / absent).exists(), absent)
            self.assertEqual(sorted(p.name for p in ct.iterdir()), ["app", "data"])  # no leftovers

            # solves that ended up inside the app folder (a copy started by hand) survive the update too
            (ct / "app" / "data").mkdir()
            (ct / "app" / "data" / "cube.db").write_text("inside app")
            third = self.install(home, ct)
            self.assertEqual(third.returncode, 0, third.stdout + third.stderr)
            kept = [p for p in ct.iterdir() if p.name.startswith("data-from-app-")]
            self.assertEqual(len(kept), 1, sorted(p.name for p in ct.iterdir()))
            self.assertEqual((kept[0] / "cube.db").read_text(), "inside app")
            self.assertEqual((ct / "data" / "cubetimer.db").read_text(), "keep me")
            self.assertFalse((ct / "app" / "data").exists())

            if sys.platform == "darwin":
                script = home / "Applications" / "Cube Timer.app" / "Contents" / "MacOS" / "cubetimer"
                self.assertIn("CUBETIMER_DATA=", script.read_text())
                self.assertEqual(subprocess.run(["bash", "-n", str(script)]).returncode, 0)
            else:
                entry = (home / ".local/share/applications/cubetimer.desktop").read_text(encoding="utf-8")
                exec_line = next(line for line in entry.splitlines() if line.startswith("Exec="))
                args = shlex.split(exec_line[len("Exec="):].replace("%%", "%"))
                self.assertEqual(args[:2], ["env", f"CUBETIMER_DATA={ct / 'data'}"])
                self.assertEqual(args[3], str(ct / "app" / "cubetimer.py"))
                self.assertTrue(os.access(args[2], os.X_OK), args[2])


@unittest.skipIf(os.name == "nt" or not shutil.which("bash"), "the USB phone setup is for Linux")
class PhonesUdev(unittest.TestCase):
    def run_script(self, tmp, *ids):
        env = dict(os.environ, CUBETIMER_UDEV_RULES=str(tmp / "rules.d" / "51-test.rules"), CUBETIMER_SYSFS=str(tmp / "sys"))
        return subprocess.run(["bash", str(ROOT / "setup" / "phones-udev.sh"), *ids], env=env, capture_output=True, text=True, timeout=30)

    def device(self, tmp, name, vendor, interface):
        dev = tmp / "sys" / "bus" / "usb" / "devices" / name
        (dev.parent / f"{name}:1.0").mkdir(parents=True)
        dev.mkdir()
        (dev / "idVendor").write_text(vendor + "\n")
        for key, value in zip(("bInterfaceClass", "bInterfaceSubClass", "bInterfaceProtocol"), interface):
            (dev.parent / f"{name}:1.0" / key).write_text(value + "\n")

    def test_rule_for_the_plugged_in_phone_only(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            tmp = Path(tmp)
            (tmp / "rules.d").mkdir()
            rules = tmp / "rules.d" / "51-test.rules"
            self.device(tmp, "3-2", "046d", ("03", "01", "01"))  # a keyboard: never touched
            none = self.run_script(tmp)
            self.assertEqual(none.returncode, 1)
            self.assertIn("No phone with USB debugging was found", none.stdout)
            self.assertFalse(rules.exists())

            self.device(tmp, "1-4", "18d1", ("ff", "42", "01"))  # the adb interface
            found = self.run_script(tmp)
            self.assertEqual(found.returncode, 0, found.stdout + found.stderr)
            lines = [line for line in rules.read_text().splitlines() if not line.startswith("#")]
            self.assertEqual(lines, ['SUBSYSTEM=="usb", ATTR{idVendor}=="18d1", MODE="0660", GROUP="plugdev", TAG+="uaccess"'])

            self.assertEqual(self.run_script(tmp, "04E8").returncode, 0)  # a second maker by id: the first one stays
            text = rules.read_text()
            self.assertIn('"04e8"', text)
            self.assertIn('"18d1"', text)
            self.assertNotIn("046d", text)

            bad = self.run_script(tmp, '18d1", RUN+="/bin/sh')  # goes into a root-owned file: hex digits or nothing
            self.assertEqual(bad.returncode, 1)
            self.assertEqual(rules.read_text(), text)


if __name__ == "__main__":
    unittest.main()
