"""Parse a csTimer export (.txt containing JSON)."""
import json
import re

PEN = {0: "", 2000: "+2", -1: "DNF"}


def parse(text):
    try:
        data = json.loads(text)
    except json.JSONDecodeError as e:
        raise ValueError(f"not a csTimer export: {e}") from None
    if not isinstance(data, dict):
        raise ValueError("not a csTimer export")
    try:
        meta = json.loads(data.get("properties", {}).get("sessionData", "{}"))
    except (TypeError, json.JSONDecodeError):
        meta = {}
    out = []
    keys = sorted((k for k in data if re.fullmatch(r"session\d+", k)), key=lambda k: int(k[7:]))
    for k in keys:
        n = k[7:]
        rows = data[k]
        if not rows:
            continue
        name = str((meta.get(n) or {}).get("name", f"csTimer {n}"))
        solves = []
        for (pen, ms), scr, comment, ts, *_ in rows:
            if pen not in PEN:
                raise ValueError(f"unknown csTimer penalty {pen}")
            solves.append({"time_ms": int(ms), "penalty": PEN[pen], "scramble": scr, "started_at": int(ts) * 1000,
                           "note": str(comment or "")})
        out.append({"name": name, "solves": solves})
    return out
