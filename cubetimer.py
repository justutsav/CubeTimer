#!/usr/bin/env python3
"""Start Cube Timer and open it in its own browser window (Windows, macOS, Linux).

Starts server.py in the background if nothing answers on the port yet, then opens Chrome, Edge,
Chromium or Brave as an app window with its own profile. Returns at once. The server stops by itself
when the last page closes (CUBETIMER_EXIT_WHEN_IDLE=1); this launcher never stops a server.
"""
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SERVER = ROOT / "server.py"

WINDOWS_BROWSERS = [
    r"Google\Chrome\Application\chrome.exe",
    r"Microsoft\Edge\Application\msedge.exe",
    r"Chromium\Application\chrome.exe",
    r"BraveSoftware\Brave-Browser\Application\brave.exe",
]
MAC_BROWSERS = [
    "Google Chrome.app/Contents/MacOS/Google Chrome",
    "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "Chromium.app/Contents/MacOS/Chromium",
    "Brave Browser.app/Contents/MacOS/Brave Browser",
]
LINUX_BROWSERS = ["google-chrome", "google-chrome-stable", "microsoft-edge", "microsoft-edge-stable",
                  "chromium", "chromium-browser", "brave-browser"]


def find_browser(platform, env, which, exists):
    """Path of a Chromium-family browser, or None. platform is a sys.platform value."""
    if platform.startswith("win"):
        bases = [env.get(k) for k in ("ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA")]
        candidates = [base + "\\" + rel for rel in WINDOWS_BROWSERS for base in bases if base]
    elif platform == "darwin":
        bases = ["/Applications", env.get("HOME", "") + "/Applications"]
        candidates = [base + "/" + rel for rel in MAC_BROWSERS for base in bases]
    else:
        return next(filter(None, map(which, LINUX_BROWSERS)), None)
    return next((p for p in candidates if exists(p)), None)


def default_data(root=ROOT):
    """An installed copy is <home>/app with <home>/data beside it (the installer makes both), and an update
    replaces app/: data must never sit inside it. A plain download keeps its data in its own folder."""
    beside = root.parent / "data"
    return beside if root.name == "app" and beside.is_dir() else root / "data"


def data_dir(env):
    return Path(env.get("CUBETIMER_DATA") or default_data())


def browser_command(browser, url, data):
    # its own profile folder: a clean window with no extensions, and the camera permission is remembered there
    return [browser, f"--app={url}", f"--user-data-dir={Path(data) / 'chrome-profile'}",
            "--autoplay-policy=no-user-gesture-required", "--no-first-run", "--no-default-browser-check"]


def tell(message):
    """Says it on the terminal; started from a Windows shortcut (pythonw: no terminal) it shows a message box."""
    print(message)
    if os.name == "nt" and sys.stdout is None:
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, message, "Cube Timer", 0x30)


def server_answers(url):
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # never ask a proxy for 127.0.0.1
    try:
        opener.open(url + "/api/app", timeout=1).close()
    except urllib.error.HTTPError:
        return True  # something answered (an older server without /api/app still counts)
    except OSError:
        return False
    return True


def start_server(data):
    env = dict(os.environ, CUBETIMER_DATA=str(data), CUBETIMER_EXIT_WHEN_IDLE="1")
    if os.name == "nt":
        detach = {"creationflags": subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP}
    else:
        detach = {"start_new_session": True}
    with open(data / "server.log", "ab") as log:
        # cwd is the data folder, so Windows does not lock the app folder that an update replaces
        subprocess.Popen([sys.executable, str(SERVER)], cwd=data, env=env, stdin=subprocess.DEVNULL,
                         stdout=log, stderr=subprocess.STDOUT, **detach)


def main():
    data = data_dir(os.environ)
    url = f"http://127.0.0.1:{os.environ.get('CUBETIMER_PORT') or 8765}"
    if not server_answers(url):
        data.mkdir(parents=True, exist_ok=True)
        start_server(data)
        deadline = time.monotonic() + 30  # a first start on a slow or busy computer can take long
        while not server_answers(url):
            if time.monotonic() > deadline:
                tell(f"Cube Timer did not start. Details are in {data / 'server.log'}")
                return 1
            time.sleep(0.2)
    browser = find_browser(sys.platform, os.environ, shutil.which, os.path.exists)
    if browser:
        subprocess.Popen(browser_command(browser, url, data), stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    else:
        print("Chrome, Edge, Chromium or Brave was not found, so Cube Timer opens in your default browser.\n"
              "Cameras and recording work best in Chrome or Edge.")
        webbrowser.open(url)
    return 0


if __name__ == "__main__":
    sys.exit(main())
