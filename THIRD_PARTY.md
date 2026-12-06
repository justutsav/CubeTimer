# Third-party software

Cube Timer itself is under the MIT licence (see [LICENSE](LICENSE)). It ships a few pieces made by other people,
and it runs some programs that it does not ship. Each one is listed here with its licence and where it came from.

Versions were read from the files themselves. Where a file does not say, this page says so.

## Shipped in this repository

| What | Version | Licence | Source | Where it is |
| --- | --- | --- | --- | --- |
| Geist (font) | 1.800 | SIL Open Font License 1.1 | https://github.com/vercel/geist-font | `web/fonts/Geist-Variable.woff2`, `web/fonts/Geist-Light.ttf` |
| Geist Mono (font) | 1.700 | SIL Open Font License 1.1 | https://github.com/vercel/geist-font | `web/fonts/GeistMono-Variable.woff2` |
| Lucide (icons) | release 1.88.0; `flip-h` and `flip-v` from 0.460.0 | ISC | https://lucide.dev, https://github.com/lucide-icons/lucide | SVG paths inside `web/js/icons.js` |
| PeerJS | 1.5.5 | MIT | https://github.com/peers/peerjs | `docs/phone/peerjs.min.js` |
| qrcode-generator | 2.0.4 | MIT | https://github.com/kazuhikoarase/qrcode-generator | `web/vendor/qrcode.js` |

The landing page keeps a copy of the two Geist fonts in `docs/assets/fonts/`, with the same licence file beside them.

### Notes

- **Geist and Geist Mono.** The full licence text, with the copyright line, is in [web/fonts/OFL.txt](web/fonts/OFL.txt).
  The version is the font's own version string (name table, entry 5). `Geist-Light.ttf` is used by ffmpeg to
  write the time onto the combined video.
- **Lucide.** The header of `web/js/icons.js` gives the source, the licence and the copyright holder
  ("Lucide Icons and Contributors"). Only the drawing paths of 34 icons were copied; there is no Lucide code.
  The ISC licence text is below.
- **PeerJS.** Used by the phone camera page and by the app to set up the direct phone-to-computer video link.
  The first line of the file gives the version, the licence and the source. The file carries no copyright line;
  see the LICENSE file in the source repository. PeerJS is a bundle that includes small libraries of its own;
  their notices are not recorded in the file.
- **qrcode-generator.** Draws the QR code in the Add camera window. The file header gives the version, the licence
  and "Copyright (c) 2009 Kazuhiko Arase". The words "QR Code" are a registered trademark of DENSO WAVE INCORPORATED.

## Programs Cube Timer runs but does not ship

| What | Version | Licence | Source | How it gets onto your computer |
| --- | --- | --- | --- | --- |
| Python | 3.10 or newer | PSF License | https://www.python.org | You install it, or the installer offers to (winget, Homebrew, apt, dnf or pacman). |
| ffmpeg | any recent version (not pinned) | LGPL 2.1 or GPL, depending on the build | https://ffmpeg.org | You install it, or the installer offers to. Optional: without it there is no combined video. |
| Chrome, Edge, Chromium or Brave | not pinned | each browser's own licence | the browser's own site | You install it. Cube Timer opens in it. |
| scrcpy, with adb | 5.0.1 | Apache 2.0 | https://github.com/Genymobile/scrcpy | Linux only, optional: `setup/linux-native.sh` downloads it into `vendor/` and checks its SHA-256. |
| v4l2loopback | 0.15.4 (pinned in `setup/v4l2loopback.sh`) | GPL 2.0 | https://github.com/umlaeute/v4l2loopback | Linux only, optional: `setup/v4l2loopback.sh` (run by `setup/linux-native.sh`) builds it from source with DKMS. |

The browser tests use Playwright (`@playwright/test` 1.65.2 as locked in `package-lock.json`, Apache 2.0,
https://github.com/microsoft/playwright). It is a developer tool, installed by `npm ci` into `node_modules/`, and is
not part of the app. The tests drive the Google Chrome you already have; nothing is downloaded for them.

## ISC licence (Lucide)

```text
ISC License

Copyright (c) Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

## MIT licence (PeerJS, qrcode-generator)

The copyright line of each is given above, as far as the files record it.

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
