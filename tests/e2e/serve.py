"""Server for the browser tests: temp data dir, never the native camera backend, never server.main().

Prints "PORT <n>" once it listens. CUBETIMER_PORT picks the port (default 0: the system chooses a free one);
CUBETIMER_E2E_DATA picks the data folder (default: a new temp folder, removed at exit)."""
import os
import shutil
import signal
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import browsercams  # noqa: E402
import server  # noqa: E402

given = os.environ.get("CUBETIMER_E2E_DATA")
data = given or tempfile.mkdtemp(prefix="cubetimer-e2e-")
httpd = server.make_server(data, port=int(os.environ.get("CUBETIMER_PORT", 0)))
port = httpd.server_address[1]
httpd.app.cams = browsercams.BrowserCams(httpd.app, port=port)
httpd.app.mode = "browser"


def _no_browser(url, *args, **kwargs):
    """Tests must never open a real browser window: "Open GitHub issue" lands in <data>/opened.txt instead."""
    with open(Path(data) / "opened.txt", "a", encoding="utf-8") as f:
        f.write(url + "\n")
    return True


server.webbrowser.open = _no_browser
signal.signal(signal.SIGTERM, lambda *_: (_ for _ in ()).throw(KeyboardInterrupt))  # the test helper stops us with SIGTERM
print(f"PORT {port}", flush=True)
try:
    httpd.serve_forever()
except KeyboardInterrupt:
    pass
finally:
    httpd.app.cams.shutdown()
    httpd.server_close()
    if not given:
        shutil.rmtree(data, ignore_errors=True)
