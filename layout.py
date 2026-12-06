"""Canvas layouts: boxes in 0..1 canvas units (16:9 canvas, rendered 1920x1080)."""
import re

# The user's default: main camera big left, two stacked right, timer under main, stats + PB small
CAM_SLOTS = [(0.02, 0.03, 0.66, 0.70), (0.70, 0.03, 0.28, 0.34), (0.70, 0.39, 0.28, 0.34)]
TEXT_BOXES = {"timer": (0.02, 0.76, 0.66, 0.21), "stats": (0.70, 0.76, 0.28, 0.10), "pb": (0.70, 0.87, 0.28, 0.10)}
ID_RE = re.compile(r"(cam:[\w.\-]{1,80}|timer|stats|pb)")


def box(bid, x, y, w, h, z=0, fit="contain"):
    return {"id": bid, "x": x, "y": y, "w": w, "h": h, "z": z, "hidden": False, "fit": fit, "flipx": False, "flipy": False}


def default_boxes(cam_ids):
    boxes = [box(bid, *xywh, z=1) for bid, xywh in TEXT_BOXES.items()]
    for cid in cam_ids:
        boxes = add_camera(boxes, cid)
    return boxes


def add_camera(boxes, cam_id):
    """New camera -> first free camera slot, else a small box in the top-left area (always visible)."""
    if any(b["id"] == cam_id for b in boxes):
        return boxes
    used = {(b["x"], b["y"]) for b in boxes if b["id"].startswith("cam:") and not b["hidden"]}
    free = [s for s in CAM_SLOTS if (s[0], s[1]) not in used]
    n = sum(b["id"].startswith("cam:") for b in boxes)
    xywh = free[0] if free else (min(0.04 + 0.03 * n, 0.7), min(0.05 + 0.03 * n, 0.7), 0.25, 0.25)
    return boxes + [box(cam_id, *xywh, z=2 if not free else 0)]


def clean(boxes):
    """Validate boxes coming from the browser (trust boundary)."""
    if not isinstance(boxes, list) or len(boxes) > 32:
        raise ValueError("boxes must be a list")
    out = []
    for b in boxes:
        if not isinstance(b, dict) or not isinstance(b.get("id"), str) or not ID_RE.fullmatch(b["id"]):
            raise ValueError("bad box id")
        num = lambda k, d: float(b[k]) if isinstance(b.get(k), (int, float)) and not isinstance(b.get(k), bool) else d
        w = min(max(num("w", 0.2), 0.02), 1.0)
        h = min(max(num("h", 0.2), 0.02), 1.0)
        x = min(max(num("x", 0.0), 0.0), 1.0 - w)
        y = min(max(num("y", 0.0), 0.0), 1.0 - h)
        out.append({"id": b["id"], "x": x, "y": y, "w": w, "h": h, "z": int(num("z", 0)),
                    "hidden": bool(b.get("hidden", False)), "fit": "cover" if b.get("fit") == "cover" else "contain",
                    "flipx": b.get("flipx") is True, "flipy": b.get("flipy") is True})
    return out


def _scene(cam_slots, texts, extra=(0.04, 0.05, 0.25, 0.25)):
    """cam_slots: (x, y, w, h, z) per camera in order; spare cameras get small boxes so none is lost."""
    def make(cam_ids):
        boxes = [box(bid, *xywh, z=z) for bid, (*xywh, z) in texts.items()]
        for n, cid in enumerate(cam_ids):
            x, y, w, h, z = cam_slots[n] if n < len(cam_slots) else (extra[0] + 0.03 * n, extra[1] + 0.03 * n, extra[2], extra[3], 5)
            boxes.append(box(cid, x, y, w, h, z=z))
        return boxes
    return make


# Premade scenes (the user asked for "multiple premade scenes ready"); each becomes an editable layout
PRESETS = {
    "Main + sides": default_boxes,
    "Side by side": _scene(
        [(0.01, 0.02, 0.485, 0.70, 0), (0.505, 0.02, 0.485, 0.70, 0), (0.39, 0.55, 0.22, 0.20, 2)],
        {"timer": (0.25, 0.76, 0.50, 0.22, 1), "stats": (0.01, 0.80, 0.23, 0.08, 1), "pb": (0.76, 0.80, 0.23, 0.08, 1)}),
    "Grid": _scene(
        [(0.005, 0.005, 0.49, 0.49, 0), (0.505, 0.005, 0.49, 0.49, 0), (0.005, 0.505, 0.49, 0.49, 0)],
        {"timer": (0.505, 0.53, 0.49, 0.26, 1), "stats": (0.505, 0.80, 0.49, 0.08, 1), "pb": (0.505, 0.89, 0.49, 0.08, 1)}),
    "Solo + picture-in-picture": _scene(
        [(0.0, 0.0, 1.0, 1.0, 0), (0.72, 0.64, 0.26, 0.30, 2), (0.02, 0.64, 0.26, 0.30, 2)],
        {"timer": (0.35, 0.02, 0.30, 0.14, 3), "stats": (0.02, 0.02, 0.28, 0.07, 3), "pb": (0.70, 0.02, 0.28, 0.07, 3)}),
    "Timer focus": _scene(
        [(0.005, 0.60, 0.325, 0.38, 0), (0.3375, 0.60, 0.325, 0.38, 0), (0.67, 0.60, 0.325, 0.38, 0)],
        {"timer": (0.10, 0.04, 0.80, 0.44, 1), "stats": (0.10, 0.49, 0.40, 0.08, 1), "pb": (0.50, 0.49, 0.40, 0.08, 1)}),
}
