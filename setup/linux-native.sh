#!/usr/bin/env bash
# Optional Linux extra: USB phones as cameras (native mode).
# Downloads scrcpy (with adb) into vendor/ and checks its SHA-256, then runs the two system setup scripts
# with sudo: v4l2loopback.sh (3 virtual webcams) and phones-udev.sh (USB access to the phone that is plugged in).
# Run as your normal user:  bash setup/linux-native.sh   (it asks for your password for the sudo steps)
set -euo pipefail
cd "$(dirname "$0")/.."

VER=v5.0.1
NAME=scrcpy-linux-x86_64-$VER
SHA256=9f969d30cc574816077edecda65719c1c70b0aee1df1ba5fa00779ac07b8fd6e
URL=https://github.com/Genymobile/scrcpy/releases/download/$VER/$NAME.tar.gz

[ "$(id -u)" != 0 ] || { echo "run as your normal user, not with sudo (vendor/ must stay yours)"; exit 1; }
[ "$(uname -m)" = x86_64 ] || { echo "the bundled scrcpy is for x86_64 only; this machine is $(uname -m)"; exit 1; }

mkdir -p vendor
if [ -x "vendor/$NAME/scrcpy" ]; then
  echo "scrcpy $VER already in vendor/"
else
  echo "Downloading $URL"
  curl -fL -o "vendor/$NAME.tar.gz.part" "$URL"
  echo "$SHA256  vendor/$NAME.tar.gz.part" | sha256sum -c - || { rm -f "vendor/$NAME.tar.gz.part"; echo "checksum mismatch: download removed"; exit 1; }
  mv "vendor/$NAME.tar.gz.part" "vendor/$NAME.tar.gz"
  tar -xzf "vendor/$NAME.tar.gz" -C vendor
  [ -x "vendor/$NAME/scrcpy" ] || { echo "vendor/$NAME/scrcpy not found after unpacking"; exit 1; }
fi

echo "Next: two system steps that need sudo."
sudo bash setup/v4l2loopback.sh
sudo bash setup/phones-udev.sh || echo "Phone access is not set yet. Later, with the phone plugged in:  sudo bash setup/phones-udev.sh"
echo "Done. Unplug and replug each phone, then start Cube Timer."
