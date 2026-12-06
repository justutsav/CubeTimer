"""Layout routes shared by both camera backends (native cameras.Cams and browsercams.BrowserCams)."""
import re

import db
import layout


def layout_routes(app, cam_box_ids, method, path, body):
    """GET/POST /api/layouts, PATCH/DELETE /api/layouts/<id>. cam_box_ids() lists the "cam:<id>" boxes of the
    backend's cameras; it is called outside app.lock (it may take the lock itself).
    Returns a (payload[, status]) tuple, or None when the path is not a layout route."""
    if path == "/api/layouts" and method == "GET":
        ids = cam_box_ids()
        with app.lock:
            active = db.active_layout(app.con, ids)
            return ({"layouts": db.layouts(app.con), "active_id": active["id"], "presets": list(layout.PRESETS)},)
    if path == "/api/layouts" and method == "POST":
        ids = cam_box_ids()
        try:
            with app.lock:
                if body.get("preset") in layout.PRESETS:  # new layout from a premade scene, then the user's to edit
                    taken = {l["name"] for l in db.layouts(app.con)}
                    name = next(n for n in [body["preset"]] + [f"{body['preset']} {k}" for k in range(2, 100)] if n not in taken)
                    lid = db.save_layout(app.con, name, layout.PRESETS[body["preset"]](ids))
                else:
                    lid = db.save_layout(app.con, body.get("name", ""), body.get("boxes", []))
                db.set_active_layout(app.con, lid)
        except ValueError as e:
            return ({"error": str(e)}, 400)
        return ({"id": lid},)
    m = re.fullmatch(r"/api/layouts/(\d+)", path)
    if m and method in ("PATCH", "DELETE"):
        lid, ids = int(m[1]), cam_box_ids()
        try:
            with app.lock:
                if method == "DELETE":
                    db.delete_layout(app.con, lid)
                else:
                    if body.get("reset"):
                        body["boxes"] = layout.default_boxes(ids)
                    if "locked" in body or "boxes" in body:
                        db.update_layout(app.con, lid, boxes=body.get("boxes"),
                                         locked=body["locked"] if "locked" in body else None)
                    if body.get("active"):
                        db.set_active_layout(app.con, lid)
        except ValueError as e:
            return ({"error": str(e)}, 409 if "locked" in str(e) else 400)
        app.hub.publish("layout", {"id": lid})
        return ({"ok": True},)
    return None
