import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import compose
import layout

FFMPEG = unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg not installed")
# Homebrew's plain ffmpeg on macOS has no drawtext filter: the tests that look at the written text need one that has
TEXT = unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe") and compose.has_drawtext(), "this ffmpeg cannot write text")


def make_take(path, seconds, audio=False, color="testsrc"):
    src = ["-f", "lavfi", "-i", f"{color}=size=1280x720:rate=30:duration={seconds}"]
    if audio:
        src += ["-f", "lavfi", "-i", f"sine=frequency=440:duration={seconds}"]
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *src, "-c:v", "libx264", "-preset", "ultrafast",
                    "-g", "30", *(["-c:a", "aac"] if audio else []), "-f", "matroska", str(path)], check=True)


def region_mean(video, t, x, y, w, h):
    out = subprocess.run(["ffmpeg", "-hide_banner", "-ss", str(t), "-i", str(video), "-frames:v", "1",
                          "-vf", f"crop={w}:{h}:{x}:{y},signalstats,metadata=print:key=lavfi.signalstats.YAVG",
                          "-f", "null", "-"], capture_output=True, text=True).stderr
    return float(out.split("YAVG=")[-1].split()[0])


class Fmt(unittest.TestCase):
    def test_fmt(self):
        self.assertEqual(compose.fmt(12480), "12.48")
        self.assertEqual(compose.fmt(65740), "1:05.74")
        self.assertEqual(compose.fmt("DNF"), "DNF")
        self.assertEqual(compose.fmt(None), "—")
        self.assertEqual(compose.fmt(54117), "54.11")  # single: truncated
        self.assertEqual(compose.fmt(54117, avg=True), "54.12")  # average: rounded


class Texts(unittest.TestCase):
    def test_pb_line_uses_all_time_pb(self):
        payload = {"solves": [{"id": 7, "ao5": 12346, "ao12": None, "pb_now": []}], "summary": {"best": 11000, "pb_single": 9000}}
        self.assertEqual(compose.texts(payload, 7), {"stats": "ao5 12.35   ao12 —", "pb": "PB 9.00"})
        payload = {"solves": [{"id": 7, "pb_now": ["single"]}], "summary": {"best": 8000}}  # no pb_single: session best
        self.assertEqual(compose.texts(payload, 7)["pb"], "NEW PB 8.00")

    def test_new_pb_is_shown_only_after_the_stop(self):
        solve = {"started_at": 5000, "stopped_at": 9000}
        boxes = layout.default_boxes([])

        def pb_draw(line, **kw):  # the drawtext step that writes the PB line
            args = compose.ffmpeg_args([], boxes, {"stats": "", "pb": line}, solve, "o.mp4", **kw)
            return next(c for c in args[args.index("-filter_complex") + 1].split(";") if line in c)

        self.assertIn("enable='gte(t,7.000)'", pb_draw("NEW PB 4.00"))  # 3 s lead + 4 s solve
        self.assertIn("enable='gte(t,5.200)'", pb_draw("NEW PB 4.00", pre=1200))
        self.assertNotIn("enable=", pb_draw("PB 3.90"))  # an old PB is no news: shown from the first frame


class WithoutDrawtext(unittest.TestCase):
    """An ffmpeg that cannot write text (Homebrew's plain ffmpeg on macOS) still gives a combined video, without text."""

    def test_filter_list_decides(self):
        with_it = " ... crop              V->V       Crop the input video.\n T.C drawtext          V->V       Draw text on top of video frames.\n"
        without = " ... crop              V->V       Crop the input video.\n ... drawbox           V->V       Draw a colored box.\n"
        try:
            for listing, want in ((with_it, True), (without, False)):
                compose._drawtext = None
                with mock.patch.object(compose.subprocess, "run", return_value=mock.Mock(stdout=listing)):
                    self.assertIs(compose.has_drawtext(), want)
            compose._drawtext = None
            with mock.patch.object(compose.subprocess, "run", side_effect=FileNotFoundError("ffmpeg")):
                self.assertIs(compose.has_drawtext(), False)  # no ffmpeg at all
            self.assertIsNone(compose._drawtext)  # and asked again next time: it may be installed by then
        finally:
            compose._drawtext = None

    def test_text_left_out(self):
        solve = {"started_at": 5000, "stopped_at": 9000}
        boxes = layout.default_boxes([])

        def graph(**kw):
            args = compose.ffmpeg_args([], boxes, {"stats": "ao5 1.00", "pb": "PB 1.00"}, solve, "o.mp4", **kw)
            return args[args.index("-filter_complex") + 1]

        self.assertIn("drawtext", graph())
        self.assertNotIn("drawtext", graph(text=False))

    @FFMPEG
    def test_video_without_text_is_made(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            tmp = Path(tmp)
            make_take(tmp / "a.mkv", 8)
            solve = {"started_at": 3000, "stopped_at": 5000}
            inputs = [{"box": "cam:a", "path": str(tmp / "a.mkv"), "t0": 1000, "audio": False}]
            out = tmp / "c.mp4"
            r = compose.run(compose.ffmpeg_args(inputs, layout.default_boxes(["cam:a"]), {"stats": "x", "pb": "PB 1.00"}, solve,
                                                str(out), pre=2000, text=False))
            self.assertEqual(r.returncode, 0, r.stderr[-800:])
            info = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=width,height:format=duration", "-of", "compact",
                                   str(out)], capture_output=True, text=True).stdout
            self.assertIn("width=1920|height=1080", info)
            self.assertAlmostEqual(float(info.split("duration=")[1].split()[0]), 6.0, delta=0.15)  # 2 s before + 2 s + 2 s after


class Render(unittest.TestCase):
    @TEXT
    def test_two_cameras_placed_synced_with_audio(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            tmp = Path(tmp)
            make_take(tmp / "a.mkv", 12, audio=True)
            make_take(tmp / "b.mkv", 12)
            # take a started at t=1000, take b at t=3000 (later than the window start -> padded)
            solve = {"started_at": 5000, "stopped_at": 9000}
            inputs = [{"box": "cam:a", "path": str(tmp / "a.mkv"), "t0": 1000, "audio": True},
                      {"box": "cam:b", "path": str(tmp / "b.mkv"), "t0": 3000, "audio": False}]
            boxes = layout.default_boxes(["cam:a", "cam:b"])
            out = tmp / "c.mp4"
            r = compose.run(compose.ffmpeg_args(inputs, boxes, {"stats": "ao5 —   ao12 —", "pb": "NEW PB 4.00"}, solve, str(out)))
            self.assertEqual(r.returncode, 0, r.stderr[-800:])
            info = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "stream=codec_type,width,height:format=duration",
                                   "-of", "compact", str(out)], capture_output=True, text=True).stdout
            self.assertIn("width=1920|height=1080", info)
            self.assertIn("codec_type=audio", info)
            dur = float(info.split("duration=")[1].split()[0])
            self.assertAlmostEqual(dur, 9.0, delta=0.15)  # 4 s solve + 3 s before + 2 s after
            main = next(b for b in boxes if b["id"] == "cam:a")
            px = lambda b: (int(b["x"] * 1920) + 20, int(b["y"] * 1080) + 20, 200, 120)
            self.assertGreater(region_mean(out, 4, *px(main)), 25)  # camera a drawn in its box
            self.assertLess(region_mean(out, 4, 1880, 5, 30, 20), 25)  # canvas outside boxes stays black
            side = next(b for b in boxes if b["id"] == "cam:b")
            self.assertLess(region_mean(out, 0.5, *px(side)), 25)  # b's take starts 2 s into the window: black first
            self.assertGreater(region_mean(out, 4, *px(side)), 25)

    def test_flips_applied_to_that_camera_only(self):
        boxes = [dict(b, flipx=True, flipy=True) if b["id"] == "cam:a" else b for b in layout.default_boxes(["cam:a", "cam:b"])]
        ins = [{"box": "cam:a", "path": "/a.mkv", "t0": 0, "audio": False}, {"box": "cam:b", "path": "/b.mkv", "t0": 0, "audio": False}]
        graph = compose.ffmpeg_args(ins, boxes, {"stats": "", "pb": ""}, {"started_at": 5000, "stopped_at": 6000}, "/o.mp4")
        graph = graph[graph.index("-filter_complex") + 1]
        a = next(c for c in graph.split(";") if c.startswith("[0:v]"))
        b = next(c for c in graph.split(";") if c.startswith("[1:v]"))
        self.assertIn("hflip,vflip", a)
        self.assertNotIn("flip", b)

    @TEXT
    def test_flipped_pixels_really_move(self):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            tmp = Path(tmp)
            # left half white, right half black
            subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i",
                            "color=white:size=1280x720:rate=30:duration=6", "-vf", "drawbox=x=640:y=0:w=640:h=720:color=black:t=fill",
                            "-c:v", "libx264", "-preset", "ultrafast", "-f", "matroska", str(tmp / "a.mkv")], check=True)
            boxes = [dict(b, flipx=True) if b["id"] == "cam:a" else b for b in layout.default_boxes(["cam:a"])]
            out = tmp / "o.mp4"
            r = compose.run(compose.ffmpeg_args([{"box": "cam:a", "path": str(tmp / "a.mkv"), "t0": 0, "audio": False}], boxes,
                                                {"stats": "", "pb": ""}, {"started_at": 4000, "stopped_at": 5000}, str(out)))
            self.assertEqual(r.returncode, 0, r.stderr[-500:])
            m = next(b for b in boxes if b["id"] == "cam:a")
            x, y, w, h = int(m["x"] * 1920), int(m["y"] * 1080), int(m["w"] * 1920), int(m["h"] * 1080)
            self.assertLess(region_mean(out, 2, x + 40, y + h // 2, 100, 50), 40)  # left of box now black
            self.assertGreater(region_mean(out, 2, x + w - 140, y + h // 2, 100, 50), 200)  # right now white

    def test_crop_applied_before_placing(self):
        boxes = layout.default_boxes(["cam:a"])
        args = compose.ffmpeg_args([{"box": "cam:a", "path": "/a.mkv", "t0": 0, "audio": False, "crop": [0.25, 0.1, 0.5, 0.8]}],
                                   boxes, {"stats": "", "pb": ""}, {"started_at": 5000, "stopped_at": 6000}, "/o.mp4")
        chain = next(c for c in args[args.index("-filter_complex") + 1].split(";") if c.startswith("[0:v]"))
        self.assertIn("crop=trunc(iw*0.5/2)*2:trunc(ih*0.8/2)*2:trunc(iw*0.25):trunc(ih*0.1)", chain)
        self.assertLess(chain.index("crop=trunc"), chain.index("scale="))

    def test_hidden_box_not_rendered(self):
        boxes = [dict(b, hidden=True) if b["id"] == "cam:a" else b for b in layout.default_boxes(["cam:a"])]
        args = compose.ffmpeg_args([{"box": "cam:a", "path": "/x.mkv", "t0": 0, "audio": False}], boxes,
                                   {"stats": "", "pb": ""}, {"started_at": 5000, "stopped_at": 6000}, "/o.mp4")
        self.assertNotIn("/x.mkv", args)


if __name__ == "__main__":
    unittest.main()
