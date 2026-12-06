import tempfile
import unittest
from pathlib import Path

import db
import layout


class Boxes(unittest.TestCase):
    def test_default_puts_first_camera_in_main(self):
        boxes = layout.default_boxes(["cam:phone-a", "cam:phone-b", "cam:laptop"])
        by = {b["id"]: b for b in boxes}
        self.assertEqual((by["cam:phone-a"]["x"], by["cam:phone-a"]["w"]), (0.02, 0.66))
        self.assertEqual(by["cam:phone-b"]["x"], 0.70)
        self.assertEqual(by["cam:laptop"]["y"], 0.39)
        self.assertEqual({"timer", "stats", "pb"} <= set(by), True)

    def test_add_camera_takes_first_free_slot(self):
        boxes = layout.default_boxes(["cam:laptop"])  # laptop sits in main
        boxes = layout.add_camera(boxes, "cam:phone-b")
        by = {b["id"]: b for b in boxes}
        self.assertEqual((by["cam:phone-b"]["x"], by["cam:phone-b"]["y"]), (0.70, 0.03))

    def test_add_camera_is_idempotent(self):
        boxes = layout.default_boxes(["cam:a"])
        self.assertEqual(layout.add_camera(boxes, "cam:a"), boxes)

    def test_add_camera_when_slots_full_still_visible(self):
        boxes = layout.default_boxes(["cam:a", "cam:b", "cam:c"])
        boxes = layout.add_camera(boxes, "cam:d")
        d = next(b for b in boxes if b["id"] == "cam:d")
        self.assertFalse(d["hidden"])
        self.assertLessEqual(d["x"] + d["w"], 1.0)

    def test_clean_rejects_bad_input(self):
        with self.assertRaises(ValueError):
            layout.clean([{"id": "<script>", "x": 0, "y": 0, "w": 0.5, "h": 0.5}])
        with self.assertRaises(ValueError):
            layout.clean("nope")

    def test_clean_keeps_flips(self):
        b = layout.clean([{"id": "cam:a", "x": 0, "y": 0, "w": 0.5, "h": 0.5, "flipx": True, "flipy": "yes"}])[0]
        self.assertEqual((b["flipx"], b["flipy"]), (True, False))  # only real booleans count
        b = layout.clean([{"id": "timer", "x": 0, "y": 0, "w": 0.5, "h": 0.5}])[0]
        self.assertEqual((b["flipx"], b["flipy"]), (False, False))

    def test_clean_clamps_into_canvas(self):
        b = layout.clean([{"id": "timer", "x": -1, "y": 0.9, "w": 3, "h": 0.5, "z": 2, "fit": "cover"}])[0]
        self.assertEqual((b["x"], b["w"]), (0.0, 1.0))
        self.assertEqual(round(b["y"] + b["h"], 6), 1.0)
        self.assertEqual(b["fit"], "cover")


class Presets(unittest.TestCase):
    def test_every_preset_shows_all_cameras_and_timer_inside_canvas(self):
        cams = ["cam:a", "cam:b", "cam:c"]
        for name, make in layout.PRESETS.items():
            boxes = layout.clean(make(cams))
            shown = {b["id"] for b in boxes if not b["hidden"]}
            self.assertTrue(set(cams) | {"timer"} <= shown, name)
            for b in boxes:
                self.assertLessEqual(b["x"] + b["w"], 1.0 + 1e-9, name)
                self.assertLessEqual(b["y"] + b["h"], 1.0 + 1e-9, name)

    def test_presets_with_fewer_cameras(self):
        for name, make in layout.PRESETS.items():
            self.assertIn("cam:a", {b["id"] for b in make(["cam:a"])}, name)


class Store(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.con = db.connect(str(Path(self.tmp.name) / "t.db"))

    def tearDown(self):
        self.con.close()
        self.tmp.cleanup()

    def test_first_active_layout_is_default(self):
        lay = db.active_layout(self.con, ["cam:laptop"])
        self.assertEqual(lay["name"], "Default")
        self.assertIn("cam:laptop", [b["id"] for b in lay["boxes"]])

    def test_save_switch_lock_delete(self):
        a = db.active_layout(self.con, [])["id"]
        b = db.save_layout(self.con, "Wide", layout.default_boxes([]))
        db.set_active_layout(self.con, b)
        self.assertEqual(db.active_layout(self.con, [])["name"], "Wide")
        db.update_layout(self.con, b, locked=True)
        with self.assertRaises(ValueError):
            db.update_layout(self.con, b, boxes=layout.default_boxes([]))
        db.delete_layout(self.con, b)
        self.assertEqual(db.active_layout(self.con, [])["id"], a)
        with self.assertRaises(ValueError):
            db.delete_layout(self.con, a)  # never delete the last one

    def test_duplicate_name_rejected(self):
        db.active_layout(self.con, [])
        with self.assertRaises(ValueError):
            db.save_layout(self.con, "Default", [])


if __name__ == "__main__":
    unittest.main()
