import os
import signal
import socket
import subprocess
import sys
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path

if not sys.platform.startswith("linux"):
    raise unittest.SkipTest("native cameras are Linux only")

ROOT = Path(__file__).resolve().parent.parent


class Shutdown(unittest.TestCase):
    def test_sigterm_runs_camera_shutdown(self):
        with socket.socket() as sock:  # a free port; fixed ones collide with other local servers
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            env = {**os.environ, "CUBETIMER_DATA": tmp, "CUBETIMER_PORT": str(port), "CUBETIMER_NO_DISCOVER": "1", "CUBETIMER_CAMERAS": "browser"}
            p = subprocess.Popen([sys.executable, "server.py"], cwd=ROOT, env=env, stdout=subprocess.PIPE, text=True)
            for _ in range(50):
                try:
                    urllib.request.urlopen(f"http://127.0.0.1:{port}/api/disk")
                    break
                except OSError:
                    time.sleep(0.1)
            p.send_signal(signal.SIGTERM)
            out, _ = p.communicate(timeout=15)
            self.assertIn("cameras stopped", out)
            self.assertEqual(p.returncode, 0)


if __name__ == "__main__":
    unittest.main()
