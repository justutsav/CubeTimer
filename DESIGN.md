# Design System: Cube Timer

Source of truth for how Cube Timer looks. Tokens live in `web/css/tokens.css`, components in
`web/css/base.css`, icons in `web/js/icons.js`. `web/dev/kit.html` shows every piece in both themes
(serve `web/` and open `/dev/kit.html`; add `?only=light` or `?only=dark` for one theme).

Rule for every screen: use only these tokens and components. If something is missing, add it here
and in `base.css` first, then use it.

## 1. Visual theme and atmosphere

**"Paper and ink."** A white page, near-black ink, hairline rules and big tabular numerals. It reads
like a well-kept score sheet: nothing decorates, everything is a figure, a label or a control.
**Graphite** is the dark theme, made from the same tokens.

- **Density:** balanced working screen (about 6 of 10). The timer screen is calmer (4): one big
  number, one camera stage, one short side panel.
- **Variance:** predictable (2 of 10). Panels share edges; the grid closes.
- **Motion:** static and restrained (2 of 10). Feedback only: press, hover, focus, a menu opening.
  Nothing moves while a solve is being timed.

Three things give the app its face:

1. **The numerals.** Times are set large in Geist at weight 250 with tabular figures. The side
   panel time is 64 to 104px; the canvas time box scales with its box.
2. **The black stage.** The camera canvas is black (`--stage`, #0b0b0b) in both themes, because it
   shows what the recorded video will look like. Inside it, everything uses the dark tokens.
3. **The cube mark.** The logo (a black cube with its top layer mid-turn) sits in the header at 22px.

The style follows the taste-skill app style "achromatic ledger": no colour in the chrome, one hue on
the main data, status colours only for status.

## 2. Colour palette and roles

Every colour token is `light-dark(<light>, <dark>)`. The theme is picked by `color-scheme`:

| Where | How |
| --- | --- |
| `<html data-theme="light">` or no attribute | Paper |
| `<html data-theme="dark">` | Graphite |
| `<html data-theme="system">` | follows the operating system |
| any element with class `stage` | dark tokens inside, always |

Needs Chrome or Edge 123 or newer (`light-dark()`). In JS, read a colour through
`getComputedStyle(el).color`; the raw custom property returns the `light-dark(...)` text.

| Token | Paper | Graphite | Role |
| --- | --- | --- | --- |
| `--bg` | #ffffff | #111111 | Page ground |
| `--surface` | #ffffff | #161616 | Panels, cards, modals, chart surface |
| `--surface-2` | #f3f3f3 | #222222 | Wells, hover, the active pill, pressed buttons |
| `--stage` | #0b0b0b | #0b0b0b | Camera stage, card media, full-screen player |
| `--ink` | #111111 | #f2f2f2 | Text, the primary button fill |
| `--ink-2` | #555555 | #b4b4b4 | Secondary text, labels, axis ticks |
| `--ink-3` | #6b6b6b | #959595 | Meta, placeholders, dim row numbers |
| `--rule` | #e6e6e6 | #2a2a2a | Hairlines between surfaces, card edges |
| `--rule-2` | #f0f0f0 | #1e1e1e | Row rules inside tables and lists |
| `--control` | #cfcfcf | #454545 | Borders of secondary buttons and chips |
| `--field` | #8a8a8a | #7a7a7a | Borders of inputs and selects, switch track (3:1) |
| `--accent` | #1d5fbf | #4a90e2 | The one accent: focus ring, links, selection, the ao5 line |
| `--accent-bg` | #e8f0fb | #17263a | Selected table row, the current move, PB badge |
| `--primary` / `--on-primary` | #111111 / #ffffff | #f2f2f2 / #111111 | The one filled button per view |
| `--armed` (+ `--armed-bg`) | #1d7a45 | #3fc07a | Timer armed (let go to start), camera live, clip ok |
| `--hold` (+ `--hold-bg`) | #c4242a | #f2555a | Holding too short, DNF, danger |
| `--rec` | #d1242b | #ff4d55 | Recording dot and outline |
| `--warn` (+ `--warn-bg`) | #8a5a00 | #e0a83a | Disk low, slow upload |
| `--cube-u d f b r l`, `--cube-body` | stickers | same | White top, yellow bottom, green front, blue back, red right, orange left |

Rules:

- **One accent.** Blue appears on focus, links, selection and the main chart series. Never on
  buttons, tabs or nav.
- **Green and red are functional.** Green means armed or live, red means holding, DNF or recording.
  Never use them for decoration or for a series.
- **Status ships with words or an icon,** never colour alone (a dot is always next to a label).
- The primary button is near-black (white on Graphite). One per view.

### Chart series

| Token | Paper | Graphite | Mark |
| --- | --- | --- | --- |
| `--series-single` | #8c8c8c | #8a8a8a | Dots, neutral context; the PB dot gets an ink ring |
| `--series-ao5` | #1d5fbf | #4a90e2 | 2px line, direct label |
| `--series-ao12` | #00806b | #1fae8f | 2px line, direct label |
| `--series-hist` | #1d5fbf | #4a90e2 | Histogram bars |
| `--hold` | #c4242a | #f2555a | DNF tick on the top edge |

Validated with the dataviz skill's `validate_palette.js`, all pairs of ao5, ao12 and the DNF red
(computed, 2026-12-05): Paper on #ffffff, Graphite on #161616, every check PASS. Worst pairs:
Paper CVD ΔE 9.9 (deutan, red against teal), normal vision ΔE 18.5 (teal against blue); Graphite CVD
ΔE 8.3, normal vision ΔE 17.4. An orange ao12 was rejected: it failed against the DNF red (normal
vision ΔE 9.8).

### Contrast

`web/dev/kit.html` computes the WCAG ratio of every text pair in the page itself (table at the bottom,
also in `document.body.dataset.contrast`). Computed in headless Chrome, 2026-12-05:

| Pair | Paper | Graphite |
| --- | --- | --- |
| `--ink` on `--bg` | 18.88 | 16.87 |
| `--ink-2` on `--bg` | 7.46 | 9.11 |
| `--ink-3` on `--bg` | 5.33 | 6.30 |
| `--ink-3` on `--surface-2` | 4.80 | 5.31 |
| `--accent` on `--bg` | 6.10 | 5.74 |
| `--armed` on `--bg` | 5.35 | 8.12 |
| `--hold` on `--bg` | 5.78 | 5.60 |
| `--field` on `--bg` | 3.45 | 4.40 |

On the stage (dark tokens on #0b0b0b): ink 17.58, ink-2 9.49, armed 8.47, hold 5.83. Every pair
the kit checks passes its floor (4.5 for text, 3 for focus, field borders and chart marks).

## 3. Typography

- **Geist** for everything; **Geist Mono** only for scramble notation, keys (`kbd`) and IDs. Both
  are bundled in `web/fonts/` as variable woff2 under the SIL Open Font License (`web/fonts/OFL.txt`).
  No CDN. `Geist-Light.ttf` stays for ffmpeg's burned-in timer.
- **Scale (px):** 11 axis ticks and badges, 12 meta and table headers, 14 body and controls, 16 card
  titles, 20 scramble and modal titles, 24 page titles and KPI values, `--fs-timer` 64 to 104 for the
  side-panel time. Nothing under 11px.
- **Numbers:** tabular figures everywhere a number can change or line up (`.num`, tables, the
  numerals). Right-aligned in columns. Times keep two decimals; a missing value is an em dash, DNF is
  the word "DNF".
- **Weights:** 400 body, 500 labels and buttons, 600 titles, 250 for the big numerals. Bold is not
  used for emphasis.
- **Case:** sentence case. No uppercase tracked labels.
- **Banned:** Inter, serif faces, monospace for prose or figures in prose.

## 4. Component stylings

All in `web/css/base.css`. Height of controls is 32px (`--control-h`), small ones 26px.

- **Buttons** `.btn`: white with a 1px `--control` border, 500 weight, radius 6, 1px press. Variants:
  `--primary` (near-black fill, one per view), `--ghost` (no border, grey text), `--danger` (red text
  and border, red tint on hover), `--sm`. `aria-pressed="true"` shows the pressed state.
  Disabled buttons stay readable (`--ink-3` on `--surface-2`). Put an icon first with `icon()`.
- **Icon buttons** `.icon-btn` (`--sm`): 32px square, grey icon, no border until pressed. Always
  carry `aria-label`.
- **Fields** `.field > label + .input|.select + .field__hint|.field__error`. Label above, 14/500;
  hint and error below at 12px. Error state: `aria-invalid="true"` on the input.
- **Switch** `<input type="checkbox" class="switch" role="switch">`, 30x18. On is near-black (white on
  Graphite), never the accent. Wrap with `<label class="switch-row">` for a text label.
- **Chip** `.chip` with `aria-pressed`: a filter or a choice (scope, crop ratio). Pressed is filled ink.
- **Badge** `.badge` (`--ok --rec --warn --accent`): 20px pale tint with dark text of the same hue,
  beside a value. **Dot** `.dot` (`--live --rec --warn`): 8px status dot next to a label.
- **Tabs** `.tabs > .tab[role=tab][aria-selected]`: underline tabs on one full-width hairline; the
  selected tab has ink text and a 2px ink line. In the header the header's own bottom rule is the line.
- **Panel** `.panel` (`__head`, `__body`): white, 1px `--rule`, radius 8, no shadow.
- **Card** `.card` (`__media __body __title __meta __actions`): media is 16:9 on the stage colour.
  `.is-selected` adds an ink ring. Used for recordings and camera tiles.
- **List** `.list > .list__row` (`__main __title __sub __actions`): 44px rows split by `--rule-2`;
  `aria-selected="true"` is the grey pill; `.is-off` dims the title (camera offline, box hidden).
- **Table** `.table`: 12px grey headers, no header band, no zebra, 40px rows, `.num` cells right
  aligned, `.mono` cells for scrambles, hover in `--surface-2`, selected row in `--accent-bg`.
- **Modal** `<dialog class="modal">` (`__head __body __foot`), opened with `showModal()` so focus
  trap and Esc come free. 560px wide (`--wide` 880px, `--full` for the player and the crop editor,
  which turns its inside dark like the stage). Scrim `--scrim`. The one primary button sits last in
  the footer; a secondary action can sit at the left with `.spacer`.
- **Sheet** `.sheet`: full-height panel from the right edge, for content that must sit beside the page.
- **Toast** `.toast` in `.toast-stack` (bottom left): inverted bar, one sentence, at most one ghost action.
- **Banner** `.banner` (`--warn --danger`): full-width strip under the header with an icon, one
  sentence and at most one action. Problems inside a block are said inside that block, not in a banner.
- **Kbd** `kbd` / `.kbd`: Geist Mono 11px key cap with a 2px bottom border.
- **Tooltip** `.tooltip`: inverted, 12px, no arrow, positioned by JS.
- **Menu** `.menu > [role=menuitem]` (+ `hr`): 34px items with a grey icon and an optional `kbd` on the right.
- **Empty** `.empty`: the frame stays, a dashed border, one bold line, one sentence, one action.
- **Stepper** `<ol class="stepper">` with `li.is-done` and `li[aria-current=step]`: a 3px bar over
  each step name; done is grey, current is ink.
- **Coach marks** `.coach > .coach__spot + .coach__pop` (`.coach__foot .coach__count`): the spot is a
  rounded hole in a scrim made by a 100vmax box-shadow, with a white and an ink ring; the popover is a
  320px panel with title, one or two sentences, "2 of 6", Skip (ghost), Back, Next (primary).
- **Timer pieces** `.stage`, `.numeral` (`.holding` red, `.armed` green), `.scramble` (Geist Mono
  20px, `.is-current` marks the move being played).

### Icons

`import { icon } from "./icons.js"; button.innerHTML = icon("undo") + "Undo";`
34 icons from Lucide (ISC licence, noted in the file): `plus eye eye-off undo redo lock unlock trash
camera phone qr play pause close check chevron-down chevron-right help flag sun moon layers crop
flip-h flip-v maximize arrow-up arrow-down rotate star star-filled warning record circle`. 16px by default,
24px viewBox, stroke `currentColor`, `aria-hidden`. Label the button, not the icon. No emoji as icons.

### Logo

`web/logo.svg` (transparent, header and README), `web/favicon.svg` (white rounded tile),
`web/icon-192.png`, `web/icon.ico` (16, 32, 48, 256), `docs/assets/logo.svg`. The drawing is variant C,
generated from real 3D geometry (camera yaw -38°, pitch 28°, distance 9.5; top layer turned -21°;
sticker gap 0.085, radius 0.14) and written on a 0 to 100 viewBox with 2 decimals. Stickers #111,
cube body white. Do not redraw it; regenerate it.

## 5. Layout principles

Reference CSS for each pattern is in the "screen patterns" block of `web/dev/kit.html`. The task that
owns the screen copies the values into its own CSS file.

- **Header** (52px, hairline under it): logo 22px + "Cube Timer" 15/600; underline tabs Timer, Solves,
  Recordings, Stats, Guide; on the right the recording status in words (dot + "No cameras", "1 camera ready", "Recording 2 of 3
  cameras"), free disk ("36.8 GB free"; under 2 GB a warn badge "Only 1.4 GB free"),
  profile select, add profile, theme switch (sun or moon), help menu. Below 900px the tabs wrap to
  their own row.
- **Timer screen:** grid `minmax(0, 1fr) 300px`, gap and padding 16px. Left: scramble row (centred
  mono scramble, "Show me" at the right), the 16:9 stage, the canvas bar (layout select, Edit layout,
  Add camera, a grey note at the right). Right: the big numeral, a two-column key-value list (ao5,
  ao12, Best, Solves) with right-aligned figures, the last-solve buttons with their keys, the camera
  list (dot, name, state line, record switch), and one hint line. One column below 900px.
- **Camera boxes on the stage:** radius 4, label bottom left on a 60% black chip; recording adds a
  2px inset `--rec` outline; an offline camera shows its state in words and the next action.
- **Layout editing:** the hovered or selected box gets a 2px accent outline and its toolbar (fit, flip H,
  flip V, forward, back, hide; icon buttons with labels), centred just above the box when the stage has
  room, else below it, else inside its top. Corner handles are white with an accent border. Other boxes
  show a 1px dashed `--field` outline. While editing, the canvas bar keeps only the layout select, Done,
  Add camera and icon Undo and Redo; a locked layout keeps Unlock in the bar outside edit mode. Offline cameras show a flat #161616 placeholder with their name. The
  side panel becomes the elements panel: title row with Undo and Redo, a list of every camera and text
  box (icon, name, state line, bring to front, show or hide), then the tools (Add camera, Reset, Save as,
  Lock, Delete) and one primary "Done".
- **Solves and stats:** KPIs as one bordered strip split by hairlines (label 12px grey over a 24px
  value), never four separate tiles. Charts in a panel: title left, legend right, 3 to 5 grid lines,
  ticks at round steps above the maximum, direct labels on line ends. Tables as in section 4.
- **Cube panel:** a 220px square well in `--surface-2` with the CSS 3D cube (seen from yaw -38°,
  pitch -28°, like the logo), beside the scramble with the current move marked, the player controls
  and the move buttons (letter in Geist Mono 20px, a one-line meaning in 12px grey).
- **Guide:** a 200px illustration column (inline SVG drawn in tokens, phone screens with a tap mark)
  beside numbered steps with the names of things in 500 weight. Onboarding puts the stepper above.
- **Spacing:** 4px base (`--space-1` to `--space-8`: 4 8 12 16 24 32 48 64). One gutter per screen
  (16px). Radii: 4 chips and keys, 6 controls, 8 panels, cards and modals; full pill for switches and chips.
- **Layers:** `--z-canvas-tools 5`, `--z-sticky 10`, `--z-menu 20`, `--z-modal 30`, `--z-coach 40`, `--z-toast 50`.

## 6. Motion and interaction

- **Nothing moves while `body.running`.** `base.css` removes every transition and pauses every
  animation under it. The chrome may dim at the start of a solve, but it snaps, it does not fade.
- **Reduced motion:** every transition and animation is cut to 0.01ms and plays once.
- **Durations:** `--dur-1` 120ms (hover, press), `--dur-2` 180ms (menus, switches), `--dur-3` 280ms
  (modals, sheets, the coach spot moving). Easing `--ease-out` for entering, `--ease-in-out` for moving.
- Only `transform` and `opacity` animate, plus the coach spot's box. No entrance animations for
  content, no infinite loops outside the guide illustrations (which pause under reduced motion).
- **Keyboard first:** Space times; every control is reachable with Tab and shows a 2px accent focus
  ring 2px outside it. Shortcuts are shown with `kbd` next to the action.
- **Shadows** only on what floats (`--shadow-float`: menus, modals, sheets, toasts, the coach popover).

## 7. Anti-patterns (banned)

- Emoji anywhere, including icons and empty states.
- Inter, serif fonts, monospace outside scrambles, keys and IDs.
- Pure #000 for surfaces or text (the stage is #0b0b0b, stickers #111).
- Gradients, glows, glass, backdrop blur, neon.
- The accent on buttons, tabs or nav; a second accent; violet or indigo.
- Green or red used as decoration or as a chart series.
- Uppercase tracked labels, eyebrows over headings, "01 / 02" numbering.
- Icons in tinted circles or squares, sparklines on KPIs, four floating KPI tiles.
- Zebra tables, header bands, left-aligned numbers, proportional digits in columns.
- Shadows on resting cards and panels.
- Anything that moves while the timer runs.
- Invented data: sample figures are computed from sample rows and labelled as samples.
- AI copy clichés ("Elevate", "Seamless", "Unleash"). Copy is plain English for a first-time user.

## Checks

- Contrast: open `web/dev/kit.html`; the table at the bottom (and `document.body.dataset.contrast`)
  lists every pair, computed in the page. `document.body.dataset.checks` is `ok` when the sample
  averages match their hand-computed values.
- Chart colours: `node <dataviz>/scripts/validate_palette.js "#1d5fbf,#00806b,#c4242a" --mode light --pairs all`
  and `"#4a90e2,#1fae8f,#f2555a" --mode dark --surface "#161616" --pairs all`.
- Taste: `inspect.mjs --app` on `kit.html?only=light` and `?only=dark`: 0 FAIL. Its four WARNs are kit
  artefacts (a specimen page has many small labels, ragged specimen cards and blocks below the fold) or
  deliberate (the timer numeral is far above 40px: it is the product).
