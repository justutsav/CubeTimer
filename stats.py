"""WCA-style averages. Internally DNF = math.inf; JSON form: "DNF", missing = None."""
from math import ceil, inf


def eff(time_ms, penalty):
    if penalty == "DNF":
        return inf
    return time_ms + (2000 if penalty == "+2" else 0)


def ao(vals, n):
    if len(vals) < n:
        return None
    t = ceil(n * 0.05)
    kept = sorted(vals[-n:])[t:n - t]
    return inf if inf in kept else sum(kept) / len(kept)


def mo(vals, n):
    if len(vals) < n:
        return None
    w = vals[-n:]
    return inf if inf in w else sum(w) / n


def to_json(x):
    if x is None:
        return None
    return "DNF" if x == inf else round(x)


def annotate(solves, scope=None):
    """solves: dicts with id, time_ms, penalty, session_id, ordered oldest first; a missing session_id counts as one session.
    PB flags are all-time over the whole list; ao5/ao12 never span two sessions (a new session starts its averages over).
    summary is about the rows of session `scope` (None = all rows), plus all-time pb_single, pb_ao5, pb_ao12."""
    by_session, curs, rows = {}, [], []
    best = {"single": inf, "ao5": inf, "ao12": inf}
    for s in solves:
        effs = by_session.setdefault(s.get("session_id"), [])
        effs.append(eff(s["time_ms"], s["penalty"]))
        cur = {"single": effs[-1], "ao5": ao(effs, 5), "ao12": ao(effs, 12)}
        pb = []
        for k, v in cur.items():
            if v is not None and v < best[k]:
                best[k] = v
                pb.append(k)
        curs.append(cur)
        rows.append({"id": s["id"], "eff": to_json(cur["single"]), "ao5": to_json(cur["ao5"]),
                     "ao12": to_json(cur["ao12"]), "pb": pb})
    mine = [(s, c) for s, c in zip(solves, curs) if scope is None or s.get("session_id") == scope]
    effs = [c["single"] for _, c in mine]
    ok = [e for e in effs if e != inf]
    none_if_inf = lambda v: None if v == inf else v  # no PB yet
    low = lambda k: to_json(none_if_inf(min((c[k] for _, c in mine if c[k] is not None), default=inf)))
    latest = by_session[mine[-1][0].get("session_id")] if mine else []  # "current" averages: the newest session in scope
    summary = {
        "count": len(effs),
        "mean": to_json(sum(ok) / len(ok)) if ok else None,
        "best": low("single"),
        "best_ao5": low("ao5"),
        "best_ao12": low("ao12"),
        "ao5": to_json(ao(latest, 5)),
        "ao12": to_json(ao(latest, 12)),
        "ao100": to_json(ao(latest, 100)),
        "pb_single": to_json(none_if_inf(best["single"])),
        "pb_ao5": to_json(none_if_inf(best["ao5"])),
        "pb_ao12": to_json(none_if_inf(best["ao12"])),
    }
    return {"rows": rows, "summary": summary}
