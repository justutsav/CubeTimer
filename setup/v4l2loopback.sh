#!/usr/bin/env bash
# One-time setup of 3 virtual webcams for Cube Timer live previews.
# Ubuntu's v4l2loopback-dkms 0.12.7 fails to build on kernel 6.8 (strlcpy removed),
# so this installs upstream v0.15.4 through DKMS (rebuilds itself on kernel updates).
# Run: sudo bash setup/v4l2loopback.sh
set -euo pipefail
VER=0.15.4
COMMIT=0f9ee86760b7f2bea174b7e3e7a1d38845da0ab4  # the commit the tag v0.15.4 names: this code is built and loaded as root
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }

# 1. remove the broken Ubuntu package (half-configured)
apt-get purge -y v4l2loopback-dkms || true
dkms remove v4l2loopback/0.12.7 --all 2>/dev/null || true

# 2. upstream source into /usr/src, build + install with DKMS
rm -rf /usr/src/v4l2loopback-$VER
git clone --depth 1 --branch v$VER https://github.com/umlaeute/v4l2loopback /usr/src/v4l2loopback-$VER
got=$(git -C /usr/src/v4l2loopback-$VER rev-parse HEAD)
if [ "$got" != "$COMMIT" ]; then
  rm -rf /usr/src/v4l2loopback-$VER
  echo "v4l2loopback v$VER is not the source this script expects (got $got). Nothing was built."
  exit 1
fi
dkms add -m v4l2loopback -v $VER
dkms build -m v4l2loopback -v $VER
dkms install -m v4l2loopback -v $VER

# 3. 3 devices: /dev/video10 phone A, /dev/video11 phone B, /dev/video12 laptop cam
cat > /etc/modprobe.d/cubetimer-v4l2loopback.conf <<'EOF'
options v4l2loopback devices=3 video_nr=10,11,12 card_label="CubeCam A,CubeCam B,CubeCam Laptop" exclusive_caps=1,1,1
EOF
echo v4l2loopback > /etc/modules-load.d/cubetimer-v4l2loopback.conf

modprobe -r v4l2loopback 2>/dev/null || true
modprobe v4l2loopback
ls -l /dev/video10 /dev/video11 /dev/video12
echo "OK: v4l2loopback $VER loaded"
