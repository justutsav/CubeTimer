"""'Report a problem': builds the report text the user sees and the pre-filled GitHub issue link."""
import ipaddress
import json
import re
from pathlib import Path
from urllib.parse import quote_plus

# never names, device labels, Wi-Fi names or devices: a camera's label can be "Sam's iPhone Camera"
CAM_KEYS = ("id", "kind", "state", "error", "enabled", "record", "online")


def _ipv6(m):
    try:
        ipaddress.IPv6Address(m[1])
    except ValueError:
        return m[0]  # a time such as 12:34:56, a Windows drive, a C++ name
    return "x:x"


def redact(text, home, secrets):
    """Each secret (the pair id) -> ..., home folder -> ~ (any letter case, with / or \\ or doubled \\\\ as Python
    prints paths in errors), IPv4 -> x.x.x.x, IPv6 -> x:x, MAC address -> xx:xx, phone-<serial> -> phone-..."""
    for s in secrets:
        if s:  # an empty string would match everywhere
            text = text.replace(s, "…")
    home = str(home)
    if home.strip("/\\"):  # never replace a bare "/"
        for h in sorted({home, home.replace("\\", "/"), home.replace("\\", "\\\\")}, key=len, reverse=True):
            text = re.sub(re.escape(h), "~", text, flags=re.I)
    text = re.sub(r"\b\d{1,3}(?:\.\d{1,3}){3}\b", "x.x.x.x", text)
    text = re.sub(r"(?<![\w:])([0-9a-f]*:[0-9a-f:]+)(%\w+)?(?![\w:])", _ipv6, text, flags=re.I)
    text = re.sub(r"\b[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}\b", "xx:xx", text, flags=re.I)
    return re.sub(r"phone-[\w:.\-]+", "phone-…", text)


def build(info, cams, log_lines, description, browser, secrets=()):
    """Markdown report, redacted. The description comes first: its first line becomes the issue title."""
    cam_lines = [f"- {json.dumps({k: c[k] for k in CAM_KEYS if k in c})}" for c in cams] or ["- none"]
    text = "\n".join([
        description.strip() or "No description given.",
        "",
        "### App",
        f"- Version: {info.get('version')}",
        f"- Camera mode: {info.get('mode')}",
        f"- System: {info.get('platform')}",
        f"- Browser: {browser or 'unknown'}",
        "",
        "### Cameras",
        *cam_lines,
        "",
        "### Last server log lines",
        "```text",
        *log_lines,
        "```",
    ])
    return redact(text, Path.home(), secrets)


def issue_url(repo, body, limit=6000):
    """Pre-filled new-issue link. The template carries the from-app label (GitHub ignores labels= for most users).
    The encoded body is cut to `limit` characters, whole characters only, so the link stays short enough to open."""
    title = body.strip().split("\n", 1)[0][:60] if body.strip() else "Problem report"
    out, n = [], 0
    for ch in body:
        e = quote_plus(ch)
        if n + len(e) > limit:
            break
        out.append(e)
        n += len(e)
    return (f"https://github.com/{repo}/issues/new?template=app-report.md"
            f"&title={quote_plus('[app] ' + title)}&body={''.join(out)}")
