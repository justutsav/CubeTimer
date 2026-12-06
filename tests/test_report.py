import unittest
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import report


class Report(unittest.TestCase):
    def test_report_redacts_home_ip_serial_pair(self):
        pair = "0123456789abcdef0123456789abcdef"
        text = (f"saved /home/sam/CubeTimer/data/clips/1.mp4\nC:\\Users\\sam\\CubeTimer\nphone-ZY22ABC9 joined from 10.0.0.7:5555\n"
                f"https://example.github.io/CubeTimer/phone/#{pair}\nversion 1.0.0")
        out = report.redact(text, "/home/sam", [pair, ""])
        self.assertEqual(out, "saved ~/CubeTimer/data/clips/1.mp4\nC:\\Users\\sam\\CubeTimer\nphone-… joined from x.x.x.x:5555\n"
                              "https://example.github.io/CubeTimer/phone/#…\nversion 1.0.0")
        self.assertEqual(report.redact("C:\\Users\\sam\\x and C:/Users/sam/y", "C:\\Users\\sam", []), "~\\x and ~/y")
        self.assertEqual(report.redact("/usr/bin", "/", []), "/usr/bin")  # a bare / home is not replaced

    def test_redacts_windows_error_paths_in_any_case(self):
        home = "C:\\Users\\Sam"
        line = f"upload failed: {OSError(28, 'No space left on device', home + chr(92) + 'CubeTimer' + chr(92) + 'x.mp4.part')}"
        self.assertIn("C:\\\\Users\\\\Sam", line)  # Python prints the path of an error with doubled backslashes
        out = report.redact(line + "\nc:\\users\\sam\\y and C:/USERS/SAM/z", home, [])
        self.assertNotIn("sam", out.lower())
        self.assertIn("~\\\\CubeTimer\\\\x.mp4.part", out)
        self.assertTrue(out.endswith("~\\y and ~/z"))

    def test_redacts_ipv6_and_mac_but_not_times(self):
        text = "fe80::1c2b:3aff:fe4d:5e6f%wlo1 via ac:de:48:00:11:22 at 12:34:56, 2001:db8:0:0:0:0:0:1 and ::1 AC-DE-48-00-11-22"
        self.assertEqual(report.redact(text, "/home/sam", []), "x:x via xx:xx at 12:34:56, x:x and x:x xx:xx")
        same = "std::string C:\\x stream 0:0 took 1:02.45 [mp4 @ 0x55d0] Errno 28: at 07:47:12"
        self.assertEqual(report.redact(same, "/home/sam", []), same)
        self.assertEqual(report.redact("[::ffff:192.0.2.9]:5555", "/home/sam", []), "[::ffff:x.x.x.x]:5555")

    def test_build_has_app_cameras_log_and_no_private_fields(self):
        cams = [{"id": "phone-ZY22ABC9", "name": "Sam's phone", "kind": "scrcpy-camera", "state": "error",
                 "error": "unplugged", "wifi": "HomeNet", "label": "Sam's iPhone Camera"}]
        text = report.build({"version": "1.0.0", "mode": "native", "platform": "linux"}, cams,
                            [f"{Path.home()}/x failed", "ok"], "  Clip is missing\nafter solve 3", "Chrome 156", ["s3cr3t"])
        self.assertTrue(text.startswith("Clip is missing\nafter solve 3\n"))
        for want in ("- Version: 1.0.0", "- Camera mode: native", "- Browser: Chrome 156", '"state": "error"', "~/x failed"):
            self.assertIn(want, text)
        for gone in ("Sam's phone", "HomeNet", "ZY22ABC9", "iPhone", str(Path.home())):
            self.assertNotIn(gone, text)
        self.assertIn("- none", report.build({}, [], [], "", ""))

    def test_issue_url_capped_and_labelled(self):
        body = "Clip missing after a long solve with a much longer first line than any title should carry\n" + "é" * 5000
        url = report.issue_url("owner/CubeTimer", body)
        u = urlparse(url)
        self.assertEqual((u.netloc, u.path), ("github.com", "/owner/CubeTimer/issues/new"))
        self.assertIn("?template=app-report.md&title=%5Bapp%5D+Clip+missing", url)
        q = parse_qs(u.query)
        self.assertEqual(q["template"], ["app-report.md"])
        self.assertEqual(q["title"], ["[app] " + body[:60]])
        self.assertLessEqual(len(url.split("&body=")[1]), 6000)
        self.assertTrue(body.startswith(q["body"][0]))  # cut on a whole character: no broken é at the end
        self.assertLess(len(q["body"][0]), len(body))
        short = report.issue_url("owner/CubeTimer", "Hi & bye")
        self.assertEqual(parse_qs(urlparse(short).query)["body"], ["Hi & bye"])


if __name__ == "__main__":
    unittest.main()
