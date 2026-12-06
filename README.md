# Cube Timer

A Rubik's cube timer that runs on your own computer and films every solve with your cameras.

![Cube Timer on the Timer tab: a scramble, the time 14.66, averages, and a camera box on the black picture area. The green picture is a test camera.](docs/assets/timer-light.png)

Landing page: https://justutsav.github.io/CubeTimer/

## What you get

- A timer with scrambles, and the WCA-style averages ao5, ao12 and ao100.
- Every solve filmed from this computer's camera and from phones.
- A layout you arrange yourself, with one combined video per solve.
- Sessions made for you, stats, and personal bests (PBs).
- A built-in guide, with a 3D lesson on cube notation.

Everything stays on your computer. There are no accounts. See [Privacy](#privacy).

## Install

Cube Timer needs three things:

- **Python 3.10 or newer.** It runs the app.
- **ffmpeg.** It builds the combined video of each solve. It is optional: without it you still get each camera's own video.
- **A Chromium-family browser:** Chrome, Edge, Brave or Chromium. Cube Timer opens in its own window in one of these. It is built and tested in Chrome. Firefox and Safari are not tested.

The installer checks for Python and ffmpeg. If one is missing, it shows the command that installs it and asks "Run it now? [y/N]". Type `y` and press Enter to accept. The installer does not install a browser. Windows 10 and 11 come with Edge. On macOS, install Chrome, Edge or Brave first. On Linux, install Chromium or Chrome.

The installer never deletes your solves and videos.

### How to open a terminal

A terminal is a window where you paste a command and press Enter.

- **Windows:** press the Windows key, type `PowerShell`, press Enter.
- **macOS:** press Command and Space, type `Terminal`, press Enter.
- **Linux:** search your app menu for `Terminal`. On many systems Ctrl, Alt and T open it.

Paste the command with Ctrl+V (Command+V on macOS, Ctrl+Shift+V in most Linux terminals), then press Enter.

### Windows

Needs: Python 3.10 or newer, ffmpeg (optional), and Chrome, Edge, Brave or Chromium.

The installer offers to install Python and ffmpeg for you with `winget`, the package tool that comes with recent Windows. If `winget` is missing, it tells you to download them from https://www.python.org and https://ffmpeg.org instead.

In PowerShell, run:

```powershell
irm https://raw.githubusercontent.com/justutsav/CubeTimer/main/install.ps1 | iex
```

Afterwards, open **Cube Timer** from the Start menu or from the shortcut on your desktop.

### macOS

Needs: Python 3.10 or newer, ffmpeg (optional), and Chrome, Edge, Brave or Chromium.

The installer offers to install Python and ffmpeg for you with Homebrew. If you do not have Homebrew, it points you to https://brew.sh. The Python that comes with macOS is too old, and the installer skips it.

For ffmpeg the installer offers Homebrew's `ffmpeg-full`. Homebrew's plain `ffmpeg` cannot write text on video: with it the combined video is still made, but it shows no time.

In Terminal, run:

```bash
curl -fsSL https://raw.githubusercontent.com/justutsav/CubeTimer/main/install.sh | bash
```

Afterwards, open **Cube Timer** from the `Applications` folder inside your home folder (`~/Applications`), or from Launchpad.

### Linux

Needs: Python 3.10 or newer, ffmpeg (optional), and Chrome, Edge, Brave or Chromium. The command below also needs `curl` and `tar`.

The installer offers to install Python and ffmpeg for you with `apt-get` (Ubuntu, Debian), `dnf` (Fedora) or `pacman` (Arch). Each of these needs your password.

In a terminal, run:

```bash
curl -fsSL https://raw.githubusercontent.com/justutsav/CubeTimer/main/install.sh | bash
```

Afterwards, open **Cube Timer** from your app menu. The installer also prints a command you can paste into a terminal.

### Without the installer

1. Get the code. Either click **Code**, then **Download ZIP** on https://github.com/justutsav/CubeTimer and unzip it, or run `git clone https://github.com/justutsav/CubeTimer.git`.
2. Open a terminal in that folder. One way: type `cd ` (with a space), drag the folder onto the terminal window, press Enter.
3. Run:

```bash
python3 cubetimer.py
```

On Windows, run `py cubetimer.py` instead.

Your data is then kept in the `data` folder inside the project folder. Install Python and a browser yourself first.

## First run

A welcome window asks four small things. You can skip all of them.

1. **Your name.** Leave it empty to stay "Me".
2. **Camera.** Use this computer's camera or a phone. A camera is optional.
3. **Try the timer.** A practice run. Nothing is saved.
4. **Tour.** A short walk around the page.

![The welcome window, asking for a name.](docs/assets/welcome.png)

To time a solve:

1. Scramble your cube as the scramble line says. **Show me** plays it on a 3D cube.
2. Hold Space. The time turns red, then green after 0.3 seconds. The cameras start recording now.
3. Let go while it is green. The timer starts. Let go too early and nothing starts.
4. Press any key to stop. The solve is saved with its video.

### Keys

| Key | What it does |
| --- | --- |
| Space (hold, then let go) | Hold until the time is green, let go to start. |
| Any key | Stops the timer. |
| 2 | +2: adds a 2 second penalty to the last solve. Press again to take it off. |
| D | DNF (did not finish) for the last solve. Press again to take it off. |
| Backspace | Deletes the last solve and its videos. Enter confirms, Esc keeps it. |
| Esc | Cancels while you are still holding Space. |

The keys work on the Timer tab, and not while you type in a box. While you edit your layout, Ctrl+Z undoes, Ctrl+Y or Ctrl+Shift+Z does it again, and Esc finishes.

### What gets recorded

- Recording starts when Space goes down. A hold that is released before the timer starts is thrown away.
- Each solve gets one clip per camera, plus one combined video of your layout. The combined video needs ffmpeg.
- Each camera films until 2 seconds after you stop. Closing the app window within about 2 seconds of stopping can lose that last solve's video.
- Below 3 GB of free disk space, Cube Timer stops saving videos.
- After 15 minutes with no key press and no mouse movement, this computer's cameras switch off. Press any key or move the mouse and they come back.

![The layout editor: drag a box to move it, drag a corner to resize it.](docs/assets/layout-edit.png)

The **Stats** tab shows your best times, averages, and charts. **Solves** has an **Import from csTimer** button for old times.

## Cameras

Cube Timer films with this computer's camera, with phones, or with both. Each camera gets its own box on the black picture area of the Timer tab, and its own video.

### This computer's camera

1. Click **Add camera** under the camera picture.
2. Your browser asks to use the camera. Click **Allow**.
3. Click **Add** next to the camera you want.
4. Its picture appears in a box. It films your solves from now on.

### A phone, by QR code

For Android phones and iPhones. Nothing to install on the phone. Cube Timer keeps at most 12 cameras.

1. Click **Add camera**. A QR code appears in the **Phone** tile.
2. Point the phone's camera app at the code and tap the link that pops up.
3. On the phone, tap **Start camera** and allow the camera.
4. The phone's picture appears on the Timer tab. Stand the phone where it sees your hands.

The link opens a small web page, the phone page. It runs in the phone's browser and turns the phone into a camera. Next time, open the same link on the phone again: it reconnects without a new scan.

What it needs:

- The phone and this computer on the **same Wi-Fi**, or this computer joined to the phone's hotspot.
- Internet on both, only to find each other. The video goes straight from the phone to this computer.

![The Add camera window, with a QR code for a phone. The code is blurred here.](docs/assets/add-camera.png)

### Android phones by USB (Linux only)

On Linux, an Android phone can also film over a USB cable. This needs a one-time setup. It works on Linux with an x86_64 processor, and the install script for the virtual webcams uses `apt-get`, so it suits Ubuntu and Debian.

1. Turn on **USB debugging** on the phone. The in-app guide (**Guide**, then **Connect a camera**) shows the steps.
2. In the Cube Timer folder, run:

   ```bash
   bash setup/linux-native.sh
   ```

   Run it as your normal user, not with `sudo`. It downloads scrcpy 5.0.1 (a tool that lets the computer see the phone's screen and camera) into the `vendor` folder, and checks the download with a SHA-256 checksum.
3. It then runs two scripts with `sudo` and asks for your password:
   - `setup/v4l2loopback.sh` builds the v4l2loopback kernel module (a pinned version) with DKMS. It makes three virtual webcams, so the phone pictures can reach the app. It needs `apt-get`, `dkms` and `git`.
   - `setup/phones-udev.sh` lets your user talk to the phone over USB. It works for any phone maker. Run it with the phone plugged in and USB debugging on:

     ```bash
     sudo bash setup/phones-udev.sh
     ```

     Or pass the phone maker's 4-digit USB vendor id as an argument.
4. Unplug and replug each phone, then start Cube Timer. A copy that has never run picks the USB mode by itself. A copy that has already run in the normal browser mode stays in that mode: start it with `CUBETIMER_CAMERAS=native` set, each time.

In this mode the QR code is not offered. An update replaces the app folder, which includes `vendor`, so run `bash setup/linux-native.sh` again after updating.

## Where your data lives

| How you installed | Data folder |
| --- | --- |
| Installer on Windows | `%USERPROFILE%\CubeTimer\data` |
| Installer on macOS or Linux | `~/CubeTimer/data` |
| Download or `git clone` | the `data` folder inside the project folder |

It holds:

- `cube.db`: your solves, sessions, profiles, layouts and settings (an SQLite file).
- `clips`: every video, in one folder per session.
- `chrome-profile`: the browser window's own profile, where the camera permission is remembered.
- `server.log`: what the app wrote while running. Look here if it will not start.

The installed app itself sits next to it, in `~/CubeTimer/app` (Windows: `%USERPROFILE%\CubeTimer\app`).

### Back up or move

1. Close Cube Timer.
2. Copy the whole data folder to a drive or to the new computer.
3. On the new computer, install Cube Timer, close it, and put the copy in the same place.

Do not post `cube.db` online: it holds your phone pairing code (see [Privacy](#privacy)).

### Update

Run the install command again. It replaces the app folder and never deletes the data folder. On Windows, close Cube Timer first.

### Uninstall

1. Back up your data folder if you want to keep your solves. Deleting the folder below deletes them too.
2. Delete the `CubeTimer` folder in your home folder.
3. Delete the launcher:
   - **Windows:** the shortcut `Cube Timer` in the Start menu and the one on the desktop.
   - **macOS:** `Cube Timer.app` in `~/Applications`.
   - **Linux:** `~/.local/share/applications/cubetimer.desktop`.
4. Linux, only if you ran the USB phone setup: the files `/etc/udev/rules.d/51-cubetimer-phones.rules`, `/etc/modprobe.d/cubetimer-v4l2loopback.conf` and `/etc/modules-load.d/cubetimer-v4l2loopback.conf`, and the v4l2loopback module that DKMS built.

## Privacy

- **Everything is stored on your computer.** Solves, videos and settings stay in your data folder. There are no accounts and no analytics.
- **Only this computer can open the app.** The app listens on `127.0.0.1`, an address that other computers cannot reach.
- **The app contacts the internet in three cases.** First, to pair a phone, while the Add camera window is open or when a phone is already paired. Second, the phone loads its page from GitHub Pages. Third, when you press "Report a problem" (see below). Installing and updating also download from GitHub, and the installer can call your package tool (winget, Homebrew, apt, dnf or pacman) if you let it.
- **Phone pairing.** The QR code holds a secret pairing code. Anyone who has that code could connect a camera to your app, or receive the picture of a phone that is paired. So do not share a screenshot of the QR. **Reset pairing** in the Add camera window makes a new code. New phones are only accepted while the Add camera window is open.
- **What the pairing service sees.** It is the public PeerJS server, `0.peerjs.com`. It passes connection details between the phone and the computer. It sees their network addresses, a random id that the phone made for itself, and an id worked out from the pairing code. It never sees the code itself or the camera's name. Before a phone sends any picture, the phone and the computer each prove to the other that they know the code. The video itself goes directly from the phone to the computer on your network. It is never relayed: no relay servers are configured.
- **Reports.** "Report a problem" is in the `?` menu. It opens a pre-filled GitHub issue in your browser. You see the text first. It contains the app version, your system, your browser, the state of your cameras and the last lines of the log, plus whatever you type. Your home folder, network addresses and the pairing code are removed. Camera names are not included. Nothing is sent until you submit the issue on GitHub.

## Problems

The same five as in the in-app guide (**Guide**, then **Problems**).

**The browser blocks the camera.** The camera box stays black or says the camera is blocked.

1. Click the icon at the left end of the address bar.
2. Set **Camera** to **Allow**, then reload the page.
3. Still black? Close other apps that use the camera, such as video calls.

**The phone will not connect.**

1. Put the phone on the same Wi-Fi as this computer. Guest and office networks often keep devices apart: try the phone's hotspot instead.
2. Check that both have internet for the first contact.
3. Reload the page on the phone, or scan the QR code again.
4. Last resort: **Reset pairing** in **Add camera**, then scan the new code. Old phone links stop working.

**No combined video: "Install ffmpeg".** Without ffmpeg each camera's video is kept, but the combined video is not made. Install it, then restart Cube Timer.

| System | Command |
| --- | --- |
| Windows | `winget install Gyan.FFmpeg` |
| macOS | `brew install ffmpeg-full` |
| Ubuntu, Debian | `sudo apt-get install -y ffmpeg` |

**The combined video shows no time (macOS).** Homebrew's plain `ffmpeg` cannot write text on video. Run `brew install ffmpeg-full`, then restart Cube Timer. Cube Timer finds it by itself.

**The cameras are asleep.** After 15 minutes with no key press and no mouse movement, this computer's cameras switch off to save power. Press any key or move the mouse on the page: they come back by themselves.

**The disk is full.** Below 3 GB of free space Cube Timer stops saving videos. The free space shows at the top right. Delete solves you no longer need in the **Solves** tab (their videos go with them), or free space elsewhere.

### Report a problem

Something else? Click the `?` button at the top right, then **Report a problem**. Cube Timer shows you the whole report first. **Open GitHub issue** opens it in your browser, and **Copy report** copies it. You need a free GitHub account to submit an issue. You can also open one yourself at https://github.com/justutsav/CubeTimer/issues.

## For developers

The server uses only Python's standard library. The page is plain JavaScript with no build step. There are no npm packages in the app itself.

```text
server.py        the HTTP server and JSON API (python3 server.py runs it alone)
cubetimer.py     the launcher: starts the server and opens the browser window
browsercams.py   cameras from the browser: clip uploads and the combined video
cameras.py       Linux USB phone cameras (scrcpy and v4l2loopback)
compose.py       builds the combined video with ffmpeg
db.py, stats.py  SQLite storage, averages and PBs
web/             the app page: index.html, js/, css/ (tokens.css), fonts/
docs/            the landing page; docs/phone/ is the phone camera page
setup/, tests/   Linux setup scripts; Python, JS and browser tests
```

Run the three test suites from the project folder:

```bash
python3 -m unittest discover -s tests -t .
node --test tests/js/
npm ci && npx playwright test
```

The browser tests use the Google Chrome you have installed, with a fake camera. Node 20 or newer is needed for the second command.

Environment variables:

| Variable | Used by | What it does |
| --- | --- | --- |
| `CUBETIMER_DATA` | server, launcher | The data folder. Default: `data` inside the project folder, or `data` next to `app` in an installed copy. |
| `CUBETIMER_PORT` | server, launcher | The port. Default: 8765. |
| `CUBETIMER_CAMERAS` | server | `browser` or `native`. Forces the camera mode for this run. `native` is Linux only. |
| `CUBETIMER_EXIT_WHEN_IDLE` | server | `1` stops the server after the last page closes. The launcher sets it. |
| `CUBETIMER_HOME` | installers | Where the installer puts `app` and `data`. Default: `CubeTimer` in your home folder. |
| `CUBETIMER_SRC` | installers | A local folder to install from, instead of GitHub. |

CI (`.github/workflows/ci.yml`) runs on Ubuntu, macOS and Windows. It runs the three test suites, runs the installer into a folder whose name has a space and an apostrophe, starts the installed server, and opens the app through the Start menu shortcut, the macOS app or the Linux menu entry.

## What has been tested

| What | Where | Status |
| --- | --- | --- |
| Python unit tests | CI, on every push: Ubuntu, macOS, Windows | Run by CI. Results are in the [Actions tab](https://github.com/justutsav/CubeTimer/actions). |
| JavaScript unit tests | CI, on every push: Ubuntu, macOS, Windows | Same. |
| Browser tests (Chrome, fake camera) | CI, on every push: Ubuntu, macOS, Windows | Same. |
| Installers and launchers | CI, on every push: Ubuntu, macOS, Windows | Same. |
| Real phones over the QR link | not tested yet | A browser test plays the phone with a second browser window. It runs on the developer's computer only, not in CI. |
| Real Windows and macOS machines | not tested yet | Only the CI machines have run it. |
| USB phones on Linux | not run in CI | Needs a real phone and a kernel module. |
| Firefox and Safari | not tested | Use Chrome, Edge, Brave or Chromium. |

If something breaks on your machine, please [report it](#report-a-problem).

## Licence and credits

Cube Timer is under the MIT licence: see [LICENSE](LICENSE).

It ships the Geist and Geist Mono fonts, Lucide icons, PeerJS and qrcode-generator, and it runs ffmpeg, scrcpy and v4l2loopback without shipping them. Each one, with its version, licence and source, is in [THIRD_PARTY.md](THIRD_PARTY.md).
