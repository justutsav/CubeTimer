#!/usr/bin/env bash
# Start Cube Timer (if not already running) and open it as a Chrome app window.
# Linux only (google-chrome, pgrep, lsof). On any system "python3 cubetimer.py" does the same job.
cd "$(dirname "$0")"
URL=http://127.0.0.1:8765
DATA=$(python3 -c 'import os, cubetimer; print(cubetimer.data_dir(os.environ))')  # the folder the server uses
mkdir -p "$DATA"
if ! curl -s -o /dev/null "$URL/api/disk"; then
  nohup python3 server.py >> "$DATA/server.log" 2>&1 &
  for _ in $(seq 50); do curl -s -o /dev/null "$URL/api/disk" && break; sleep 0.1; done
fi
google-chrome --app="$URL" --user-data-dir="$HOME/.cache/cubetimer-chrome" \
  --autoplay-policy=no-user-gesture-required >/dev/null 2>&1
# Closing the app window stops the server, and its SIGTERM handler stops every camera; any other tab
# left on the page no longer keeps them on. Chrome returns at once when the window was already open
# (it only focuses it): then the window is still up, so the server stays.
if ! pgrep -f -- "--app=$URL" >/dev/null; then
  kill $(lsof -t -iTCP:8765 -sTCP:LISTEN) 2>/dev/null
fi
