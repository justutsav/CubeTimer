#!/usr/bin/env bash
# Let your user talk to an Android phone over USB (adb) in every USB mode of the phone.
# Linux knows many phones already; this adds a rule for the maker of yours, whichever it is.
# Run with the phone plugged in and USB debugging on:   sudo bash setup/phones-udev.sh
# or name the maker's 4-digit USB vendor id yourself:   sudo bash setup/phones-udev.sh 18d1
# (lsusb shows a phone as "ID 18d1:4ee7 ...": the vendor id is the part before the colon.)
# Then unplug and replug the phone. Running it again for another phone keeps the earlier ones.
set -euo pipefail
RULES=${CUBETIMER_UDEV_RULES:-/etc/udev/rules.d/51-cubetimer-phones.rules}  # the two variables are for tests
SYS=${CUBETIMER_SYSFS:-/sys}
[ -w "$(dirname "$RULES")" ] || { echo "run with sudo:  sudo bash setup/phones-udev.sh"; exit 1; }

ids=("$@")
if [ ${#ids[@]} = 0 ]; then
  # every plugged-in device that offers the adb interface: class ff, subclass 42, protocol 01
  for i in "$SYS"/bus/usb/devices/*:*; do
    [ "$(cat "$i/bInterfaceClass" "$i/bInterfaceSubClass" "$i/bInterfaceProtocol" 2>/dev/null | tr -d '\n')" = ff4201 ] || continue
    ids+=("$(cat "${i%:*}/idVendor")")
  done
fi
if [ ${#ids[@]} = 0 ]; then
  echo "No phone with USB debugging was found."
  echo "Plug the phone in, turn on USB debugging (the guide inside Cube Timer shows how) and run this again,"
  echo "or pass the maker's 4-digit USB vendor id:  sudo bash setup/phones-udev.sh 18d1"
  exit 1
fi
for id in "${ids[@]}"; do  # they go into a system file: nothing but four hex digits
  [[ $id =~ ^[0-9a-fA-F]{4}$ ]] || { echo "not a USB vendor id (4 hex digits such as 18d1): $id"; exit 1; }
done
old=$(grep -oE 'idVendor\}=="[0-9a-f]{4}"' "$RULES" 2>/dev/null | grep -oE '[0-9a-f]{4}' || true)
all=$(printf '%s\n' "${ids[@]}" $old | tr 'A-F' 'a-f' | sort -u)

{
  echo "# Written by Cube Timer's setup/phones-udev.sh: one line per phone maker, any product id / USB mode"
  for id in $all; do
    echo "SUBSYSTEM==\"usb\", ATTR{idVendor}==\"$id\", MODE=\"0660\", GROUP=\"plugdev\", TAG+=\"uaccess\""
  done
} > "$RULES"
if [ "$(id -u)" = 0 ]; then
  udevadm control --reload-rules
  udevadm trigger --subsystem-match=usb
fi
echo "OK: USB access set for vendor id(s) $(echo $all). Unplug and replug the phone."
