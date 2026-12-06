"""Composed canvas video for one solve: each camera take placed and resized per the layout boxes,
all aligned to the same window [start - 3 s, stop + 2 s], timer burned in, stats/PB as text."""
import os
import shutil
import subprocess
from pathlib import Path

W, H, FPS = 1920, 1080, 30
ROOT = Path(__file__).resolve().parent
FONT_DIR = ROOT / "web" / "fonts"
FONT_FILE = "Geist-Light.ttf"  # bare name: run() sets cwd=FONT_DIR, so a Windows drive colon never enters the filter
# Windows: the app runs without a console (started from the shortcut), and there every ffmpeg or ffprobe run
# would open a console window of its own. Pass **QUIET to each subprocess call that starts one.
QUIET = {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}


def fmt(ms, avg=False):
    if ms is None:
        return "—"
    if ms == "DNF":
        return "DNF"
    cs = round(ms / 10) if avg else int(ms) // 10  # averages round, singles truncate
    m, s = divmod(cs, 6000)
    return f"{m}:{s // 100:02d}.{s % 100:02d}" if m else f"{s // 100}.{s % 100:02d}"


def texts(payload, solve_id):
    """Stats and PB lines burned into the composed video; payload is App.solves_payload of the solve's session."""
    row = next((r for r in payload["solves"] if r["id"] == solve_id), {})
    summary = payload["summary"]
    best = summary.get("pb_single", summary["best"])  # all-time PB when the server gives it
    return {"stats": f"ao5 {fmt(row.get('ao5'), avg=True)}   ao12 {fmt(row.get('ao12'), avg=True)}",
            "pb": ("NEW PB " if "single" in row.get("pb_now", []) else "PB ") + fmt(best)}


_drawtext = None


def has_drawtext():
    """Can this ffmpeg write text on video? Homebrew's plain ffmpeg on macOS cannot (built without freetype);
    its ffmpeg-full can. Asked once per run; a failed ask is asked again."""
    global _drawtext
    if _drawtext is None:
        try:
            out = subprocess.run(["ffmpeg", "-hide_banner", "-filters"], capture_output=True, text=True, timeout=20, **QUIET).stdout
        except (OSError, subprocess.SubprocessError):
            return False
        _drawtext = any(line.split()[1:2] == ["drawtext"] for line in out.splitlines())  # " T.C drawtext  V->V  Draw text..."
    return _drawtext


NO_TEXT = ("This ffmpeg cannot write text on video, so the combined video shows no time. "
           "On a Mac run: brew install ffmpeg-full. Then restart Cube Timer.")


def run(args, nice=False, timeout=600):
    """Runs ffmpeg_args() output in the font folder (drawtext finds FONT_FILE there); every other path must be absolute."""
    pre = ["nice", "-n", "10"] if nice and shutil.which("nice") else []
    return subprocess.run(pre + args, cwd=FONT_DIR, capture_output=True, text=True, timeout=timeout, **QUIET)


def crop_filter(crop):
    """[x, y, w, h] as fractions of the camera frame -> ffmpeg crop (even sizes for x264)."""
    x, y, w, h = crop
    return f"crop=trunc(iw*{w:g}/2)*2:trunc(ih*{h:g}/2)*2:trunc(iw*{x:g}):trunc(ih*{y:g})"


def _px(b):
    return round(b["x"] * W), round(b["y"] * H), max(2, round(b["w"] * W) // 2 * 2), max(2, round(b["h"] * H) // 2 * 2)


def _text(label, b, size_frac, text, enable=None, expand=False):
    x, y, w, h = _px(b)
    size = max(12, int(h * size_frac))
    text = text.replace("\\", "").replace("'", "").replace(":", "\\:")  # drawtext splits its options on ':'
    opts = [f"fontfile='{FONT_FILE}'", f"text='{text}'", f"fontsize={size}", "fontcolor=white",
            f"x={x}+({w}-text_w)/2", f"y={y}+({h}-text_h)/2", f"expansion={'normal' if expand else 'none'}"]
    if enable:
        opts.append(f"enable='{enable}'")
    return "drawtext=" + ":".join(opts)


def ffmpeg_args(inputs, boxes, texts, solve, out, pre=3000, post=2000, text=True):
    """inputs: [{box, path, t0 (epoch ms of the take's first frame), audio (take has a usable track)}].
    text=False leaves the timer, stats and PB out: for an ffmpeg that has no drawtext filter (has_drawtext())."""
    win = solve["started_at"] - pre
    dur = (solve["stopped_at"] + post - win) / 1000
    run = (solve["stopped_at"] - solve["started_at"]) / 1000
    lead = pre / 1000
    vis = {b["id"]: b for b in boxes if not b["hidden"]}
    args = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y"]
    used = []
    for i in inputs:
        if i["box"] not in vis or i["t0"] is None:
            continue
        off = (win - i["t0"]) / 1000  # >0: seek into the take; <0: take began late -> black until it starts
        args += (["-ss", f"{off:.3f}"] if off > 0 else []) + ["-t", f"{dur + min(off, 0):.3f}", "-i", i["path"]]
        used.append((i, max(-off, 0)))
    chains = [f"color=c=black:s={W}x{H}:r={FPS}:d={dur:.3f}[base]"]
    layers = sorted([(vis[i["box"]]["z"], n, ("cam", i, pad)) for n, (i, pad) in enumerate(used)] +
                    [(b["z"], 100 + k, ("text", bid, None)) for k, (bid, b) in enumerate(vis.items())
                     if text and bid in ("timer", "stats", "pb")])
    last = "base"
    for step, (_, _, (kind, item, pad)) in enumerate(layers):
        if kind == "cam":
            n = used.index(next(u for u in used if u[0] is item))
            b = vis[item["box"]]
            x, y, w, h = _px(b)
            fit = (f"scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}" if b["fit"] == "cover" else
                   f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:black")
            flips = "".join(f + "," for f, on in (("hflip", b.get("flipx")), ("vflip", b.get("flipy"))) if on)
            crop = crop_filter(item["crop"]) + "," if item.get("crop") else ""
            chains.append(f"[{n}:v]setpts=PTS-STARTPTS,fps={FPS},{crop}{flips}tpad=start_duration={pad:.3f}:color=black,{fit}[c{step}]")
            chains.append(f"[{last}][c{step}]overlay={x}:{y}:eof_action=pass[l{step}]")
        else:
            b = vis[item]
            if item == "timer":
                e = f"clip(t-{lead:.3f},0,{run:.3f})+0.0005"  # +0.0005: 12.48*100 must not truncate to 1247
                secs = f"%{{eif:trunc({e}):d}}.%{{eif:mod(trunc(({e})*100),100):d:2}}"
                mins = f"%{{eif:trunc(({e})/60):d}}:%{{eif:mod(trunc({e}),60):d:2}}.%{{eif:mod(trunc(({e})*100),100):d:2}}"
                flip = lead + 60
                draw = ",".join([_text("timer", b, 0.75, secs, f"lt(t,{flip:.3f})", True),
                                 _text("timer", b, 0.75, mins, f"gte(t,{flip:.3f})", True)])
            else:
                line = texts.get(item, "").replace("'", "")
                # a new PB is news only once the solve has ended: the video must not give it away from its first frame
                draw = _text(item, b, 0.5, line, f"gte(t,{lead + run:.3f})" if item == "pb" and line.startswith("NEW PB") else None)
            chains.append(f"[{last}]{draw}[l{step}]")
        last = f"l{step}"
    aud = next(((n, pad) for n, (i, pad) in enumerate(used) if i["audio"]), None)
    if aud:
        chains.append(f"[{aud[0]}:a]asetpts=PTS-STARTPTS,adelay=delays={int(aud[1] * 1000)}:all=1[a]")
    args += ["-filter_complex", ";".join(chains), "-map", f"[{last}]"]
    if aud:
        args += ["-map", "[a]", "-c:a", "aac"]
    args += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", str(FPS),
             "-t", f"{dur:.3f}", "-movflags", "+faststart", out]
    return args
