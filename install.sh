#!/usr/bin/env bash
# Install or update Cube Timer on macOS or Linux:
#   curl -fsSL https://raw.githubusercontent.com/justutsav/CubeTimer/main/install.sh | bash
# Code goes to ~/CubeTimer/app (replaced on every update); your solves and videos stay in ~/CubeTimer/data,
# which this script never touches. Uninstall: delete ~/CubeTimer and the app launcher.
# CUBETIMER_HOME overrides ~/CubeTimer. CUBETIMER_SRC=<folder> installs from a local copy instead of GitHub.
set -euo pipefail

TARBALL=https://github.com/justutsav/CubeTimer/archive/refs/heads/main.tar.gz

# Ask on the terminal, never on stdin: with "curl | bash" stdin is this script.
offer() { # $1 = install command, or empty when no package manager is known
  [ -n "$1" ] || { echo "  Install it with your system's package manager (on macOS first get Homebrew: https://brew.sh)."; return 1; }
  echo "  To install it, run:  $1"
  local ans=""
  printf "  Run it now? [y/N] "
  read -r ans 2>/dev/null </dev/tty || echo "(no terminal, skipped)"
  case $ans in [yY]*) bash -c "$1" </dev/tty ;; *) return 1 ;; esac
}

package_command() { # $1 = python | ffmpeg; prints nothing when no package manager is known
  if [ "$(uname)" = Darwin ]; then
    # ffmpeg-full: Homebrew's plain ffmpeg cannot write text on video (see ffmpeg_ready)
    if command -v brew >/dev/null; then local m=${1/python/python@3.12}; echo "brew install ${m/ffmpeg/ffmpeg-full}"; fi
  elif command -v apt-get >/dev/null; then echo "sudo apt-get install -y ${1/python/python3}"
  elif command -v dnf >/dev/null; then local x=${1/python/python3}; echo "sudo dnf install -y ${x/ffmpeg/ffmpeg-free}"
  elif command -v pacman >/dev/null; then echo "sudo pacman -S --needed $1"
  fi
}

# An ffmpeg that can write the time onto the combined video. On macOS Homebrew's plain ffmpeg cannot (it has
# no drawtext filter); its ffmpeg-full can, and Homebrew keeps that one off the PATH (the app looks there too).
ffmpeg_ready() {
  [ "$(uname)" = Darwin ] || { command -v ffmpeg >/dev/null; return; }
  local f filters
  for f in /opt/homebrew/opt/ffmpeg-full/bin/ffmpeg /usr/local/opt/ffmpeg-full/bin/ffmpeg "$(command -v ffmpeg || true)"; do
    [ -x "$f" ] || continue
    filters=$("$f" -hide_banner -filters 2>/dev/null) || continue
    case $filters in *" drawtext "*) return 0 ;; esac
  done
  return 1
}

find_python() {
  local name path
  for name in python3.13 python3.12 python3.11 python3.10 python3; do
    path=$(command -v "$name") || continue
    # Apple's /usr/bin/python3 is 3.9 at most and may pop up a developer-tools dialog: skip it
    [ "$(uname)" = Darwin ] && [ "$path" = /usr/bin/python3 ] && continue
    "$path" -c 'import sys; sys.exit(sys.version_info < (3, 10))' 2>/dev/null && { echo "$path"; return; }
  done
  return 1
}

main() {
  local ct_home=${CUBETIMER_HOME:-$HOME/CubeTimer}
  local app="$ct_home/app" data="$ct_home/data" py

  echo "Cube Timer installer"
  if ! py=$(find_python); then
    echo "Cube Timer needs Python 3.10 or newer."
    offer "$(package_command python)" || true
    py=$(find_python) || { echo "Python 3.10+ still not found. Install it from https://www.python.org and run this again."; exit 1; }
  fi
  echo "  Python: $py"
  if ! ffmpeg_ready; then
    if command -v ffmpeg >/dev/null; then
      echo "The ffmpeg on this Mac cannot write text on video: the combined video would show no time."
    else
      echo "ffmpeg is missing. Without it Cube Timer keeps each camera's video but cannot build the combined video."
    fi
    offer "$(package_command ffmpeg)" || echo "  Continuing without it."
  fi

  mkdir -p "$ct_home" "$data"
  # tmp is global on purpose: the EXIT trap runs after main has returned
  tmp=$(mktemp -d "$ct_home/.download.XXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  if [ -n "${CUBETIMER_SRC:-}" ]; then
    echo "  Copying from $CUBETIMER_SRC"
    "$py" - "$CUBETIMER_SRC" "$tmp/new" <<'PY'
import os, shutil, sys
src, dst = sys.argv[1], sys.argv[2]
skip = {"data", "vendor", ".git", "node_modules", ".superpowers", ".claude", "graphify-out", "test-results", "playwright-report"}
# top-level skips only: data/ and vendor/ of a checkout are never read
shutil.copytree(src, dst, ignore=lambda d, names: [n for n in names if n == "__pycache__" or (os.path.samefile(d, src) and n in skip)])
PY
  else
    echo "  Downloading $TARBALL"
    mkdir "$tmp/x"
    curl -fsSL "$TARBALL" | tar -xz -C "$tmp/x"
    mv "$tmp/x/CubeTimer-main" "$tmp/new"
  fi
  [ -f "$tmp/new/cubetimer.py" ] || { echo "The download looks incomplete (no cubetimer.py). Nothing was changed."; exit 1; }

  # Solves kept inside the app folder (a copy that was started by hand with its data there) must survive:
  # move them out before the folder is replaced. Never delete them.
  if [ -e "$app/data" ]; then
    if [ -z "$(ls -A "$data")" ]; then
      rmdir "$data"
      mv "$app/data" "$data"
      echo "  Moved your solves from $app/data to $data"
    else
      local keep="$ct_home/data-from-app-$(date +%Y%m%d-%H%M%S)"
      mv "$app/data" "$keep"
      echo "  Found solves inside the app folder. They are kept in $keep"
    fi
  fi

  # swap in only after a full download
  rm -rf "$app.old"
  [ -d "$app" ] && mv "$app" "$app.old"
  mv "$tmp/new" "$app"
  rm -rf "$app.old"

  if [ "$(uname)" = Darwin ]; then
    local bundle="$HOME/Applications/Cube Timer.app"
    mkdir -p "$bundle/Contents/MacOS"
    {
      echo '#!/bin/bash'
      echo '# apps opened from Finder get a bare PATH: add Homebrew so the server finds ffmpeg'
      echo 'export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"'
      printf 'export CUBETIMER_DATA=%q\n' "$data"
      printf 'exec %q %q\n' "$py" "$app/cubetimer.py"
    } > "$bundle/Contents/MacOS/cubetimer"
    chmod +x "$bundle/Contents/MacOS/cubetimer"
    cat > "$bundle/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>Cube Timer</string>
  <key>CFBundleIdentifier</key><string>io.github.justutsav.cubetimer</string>
  <key>CFBundleExecutable</key><string>cubetimer</string>
  <key>CFBundlePackageType</key><string>APPL</string>
</dict>
</plist>
PLIST
    touch "$bundle"
    echo "Done. Open Cube Timer from ~/Applications (or Launchpad)."
  else
    local entries="$HOME/.local/share/applications"
    mkdir -p "$entries"
    # .desktop Exec: double-quote each argument, escape " ` $ with a backslash and % as %%.
    # shortcut: a backslash inside a path is not escaped, fine unless a folder name contains one.
    dq() { local s=${1//\"/\\\"}; s=${s//\`/\\\`}; s=${s//\$/\\\$}; printf '"%s"' "${s//%/%%}"; }
    cat > "$entries/cubetimer.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Cube Timer
Comment=Speedcubing timer that records your solves
Exec=env $(dq "CUBETIMER_DATA=$data") $(dq "$py") $(dq "$app/cubetimer.py")
Icon=$app/web/icon-192.png
Terminal=false
Categories=Utility;
EOF
    echo "Done. Open Cube Timer from your app menu."
  fi
  echo "Or run:  CUBETIMER_DATA=$(printf %q "$data") $(printf %q "$py") $(printf %q "$app/cubetimer.py")"
}

main "$@"
