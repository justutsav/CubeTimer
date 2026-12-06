import sys
import unittest

if not sys.platform.startswith("linux"):
    raise unittest.SkipTest("native cameras are Linux only")

from cameras import backoff_ms, clean_crop, clean_log, clip_window, lan_hosts, pick_take, wifi_ip


class ClipWindow(unittest.TestCase):
    def test_normal(self):
        self.assertEqual(clip_window(t0=10_000, started_at=20_000, stopped_at=32_000), (7.0, 17.0))

    def test_take_started_late_clamps_to_zero(self):
        self.assertEqual(clip_window(t0=10_000, started_at=11_000, stopped_at=15_000), (0.0, 7.0))


class PickTake(unittest.TestCase):
    takes = [{"path": "a", "t0": 0, "end": 50_000}, {"path": "b", "t0": 60_000, "end": None}]

    def test_active_take(self):
        self.assertEqual(pick_take(self.takes, 70_000, 80_000)["path"], "b")

    def test_finished_take(self):
        self.assertEqual(pick_take(self.takes, 10_000, 20_000)["path"], "a")

    def test_gap_has_no_take(self):
        self.assertIsNone(pick_take(self.takes, 52_000, 58_000))

    def test_take_without_t0_ignored(self):
        self.assertIsNone(pick_take([{"path": "c", "t0": None, "end": None}], 1, 2))


class WifiIp(unittest.TestCase):
    LAPTOP = "3: wlo1    inet 10.0.0.181/24 brd 10.0.0.255 scope global dynamic wlo1\n"

    def test_takes_wifi_not_mobile_data(self):
        out = """2: rmnet_data0    inet 10.0.0.9/30 scope global rmnet_data0
23: wlan0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc mq state UP group default qlen 3000
    inet 192.168.1.23/24 brd 192.168.1.255 scope global wlan0"""
        self.assertEqual(wifi_ip(out, "3: wlo1    inet 192.168.1.40/24 scope global wlo1\n"), "192.168.1.23")

    def test_phone_that_is_the_hotspot(self):
        out = """5: rmnet_data2    inet 100.64.3.8/29 scope global rmnet_data2
31: wlan2    inet 10.0.0.183/24 brd 10.0.0.255 scope global wlan2"""
        self.assertEqual(wifi_ip(out, self.LAPTOP), "10.0.0.183")

    def test_no_shared_network(self):
        self.assertIsNone(wifi_ip("2: rmnet_data0    inet 100.64.3.8/29 scope global rmnet_data0", self.LAPTOP))


class Crop(unittest.TestCase):
    def test_valid_crop_kept(self):
        self.assertEqual(clean_crop([0.1, 0.2, 0.5, 0.6]), [0.1, 0.2, 0.5, 0.6])

    def test_full_frame_or_none_means_no_crop(self):
        self.assertIsNone(clean_crop(None))
        self.assertIsNone(clean_crop([0, 0, 1, 1]))

    def test_clamped_into_frame(self):
        self.assertEqual(clean_crop([0.8, -0.2, 0.5, 0.5]), [0.5, 0.0, 0.5, 0.5])

    def test_garbage_rejected(self):
        for bad in ("x", [0.1, 0.2], [0, 0, 0.01, 0.5], [0, 0, True, 1]):
            with self.assertRaises(ValueError):
                clean_crop(bad)


class Log(unittest.TestCase):
    def test_ansi_codes_removed(self):
        self.assertEqual(clean_log("\x1b[48;5;0m\x1b[38;5;196m/dev/video0: busy\x1b[0m"), "/dev/video0: busy")


class Backoff(unittest.TestCase):
    def test_doubles_then_caps(self):
        self.assertEqual([backoff_ms(n) for n in (1, 2, 3, 4, 5, 9)], [3000, 6000, 12000, 24000, 30000, 30000])


class LanHosts(unittest.TestCase):
    def test_real_networks_only(self):
        out = ("1: lo    inet 127.0.0.1/8 scope host lo\n"
               "3: wlo1    inet 10.0.0.181/24 brd 10.0.0.255 scope global dynamic wlo1\n"
               "4: docker0    inet 172.17.0.1/16 scope global docker0\n"
               "5: tailscale0    inet 100.64.22.75/32 scope global tailscale0\n")
        hosts = lan_hosts(out)
        self.assertEqual(len(hosts), 253)
        self.assertEqual((hosts[0], hosts[-1]), ("10.0.0.1", "10.0.0.254"))
        self.assertNotIn("10.0.0.181", hosts)


if __name__ == "__main__":
    unittest.main()
