---
version: 2
name: Read the Bible
description: >
  Bible reading companion for Professor Grant Horner's ten-list method.
  A typographic reading ledger on a 24px baseline, set on three surfaces —
  paper, sepia, and night — in two voices: an interface sans and a
  reader-chosen Scripture face.
surfaces:
  paper:
    ink: "#000000"
    paper: "#ffffff"
    muted: "#555555"
    faint: "#6b6b6b"
    field: "#949494"
    rule: "#cccccc"
  sepia:
    ink: "#241a10"
    paper: "#f6ecd9"
    muted: "#5c4630"
    faint: "#755d40"
    field: "#97795a"
    rule: "#d9c8a8"
  night:
    ink: "#e9e5dd"
    paper: "#14120f"
    muted: "#a09a8e"
    faint: "#837d72"
    field: "#5f5a50"
    rule: "#322f29"
typography:
  ui:
    fontFamily: Lexend
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
  wordmark:
    fontFamily: Lexend
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
  label:
    fontFamily: Lexend
    fontSize: 16px
    fontWeight: 400
    lineHeight: 24px
    letterSpacing: 0.04em
  reading:
    fontFamily: Crimson Pro
    fontSize: 18px
    fontWeight: 400
    lineHeight: 24px
rounded:
  none: 0px
spacing:
  base: 24px
  half: 12px
  double: 48px
  section: 96px
components:
  action-block:
    backgroundColor: "{ink}"
    textColor: "{paper}"
    height: 48px
  field:
    backgroundColor: "{paper}"
    textColor: "{ink}"
    borderColor: "{field}"
    height: 48px
---

## What this is

Read the Bible is where someone reads ten chapters of Scripture every morning.
The design has one job: get out of the way of that, and make the return trip
feel identical every day.

The register is brutalist minimalism in the Swiss tradition — ink on a surface,
a flat type scale, hierarchy from position and space rather than size, weight,
or color. Nothing decorates. But this is an instrument, not a poster: it is
opened daily, at 5am, in bed, on a phone, and it holds someone else's text.
Where the tradition and the reading conflict, the reading wins.

This document is a guide, not a spec. It records what is here and why, so the
next change can agree with it or knowingly depart from it. **Where something
below reads like a rule, treat it as the current default and use judgment.**
If a page is better for breaking one, break it — and update this file so the
next person knows it was a decision rather than a drift.

It shares a vocabulary with the One&Many site (the 24px baseline, the column
grid, zero radius, typographic buttons) but not its page patterns. That site is
marketing; this is an app.

## Surfaces and color

There is no palette — there is ink on a surface and a four-step ladder between
them. Values are tokens; prefer a token over a hex.

| Token     | Paper     | Sepia     | Night     | Used for                                        |
| --------- | --------- | --------- | --------- | ----------------------------------------------- |
| `--ink`   | `#000000` | `#241a10` | `#e9e5dd` | All type, filled action blocks, focus ring       |
| `--paper` | `#ffffff` | `#f6ecd9` | `#14120f` | The only background                              |
| `--muted` | `#555555` | `#5c4630` | `#a09a8e` | List names, option notes, secondary copy         |
| `--faint` | `#6b6b6b` | `#755d40` | `#837d72` | Verse numbers, translation mark, placeholders, disabled |
| `--field` | `#949494` | `#97795a` | `#5f5a50` | Form-field borders                               |
| `--rule`  | `#cccccc` | `#d9c8a8` | `#322f29` | Hairline dividers                                |

Paper and night are declared once with `light-dark()` against
`color-scheme: light dark`, so the system preference is the default and no
value is written twice. **Sepia is a third scheme, which `light-dark()` cannot
express**, so `html[data-theme="sepia"]` sets the six tokens outright under
`color-scheme: light`. A fourth surface would work the same way.

None of the three is the real one. Night is not an inversion of paper — pure
white on pure black halates badly over ten chapters — so its ink is a warm
off-white on a near-black with a trace of warmth. Sepia takes that further into
aged paper and amber lamplight: a warm cream with a deep warm brown-black ink,
for readers who find white too bright and night too dark.

Aim for 4.5:1 on text and 3:1 on control borders, checked on every surface.
Sepia's ladder measures 14.6 / 7.6 / 5.3 against its paper for ink, muted, and
faint, with `--field` at 3.5 — roughly parallel to the other two. `--field` is
darker than `--rule` on every surface on purpose: a hairline divides, but a box
has to read as a container.

An accent color would need a real reason, and there isn't one yet.

## Typography

**The interface is Lexend** — nav, wordmark, labels, fields, buttons, list
names, chapter references, verse numbers, translation marks — fixed at 16/24.
**The Scripture is the reader's**: `--font-reading` governs `.chapter-body`
prose. Five families ship (Crimson Pro, EB Garamond, Lora, Cardo, Lexend), all
self-hosted through the Astro build. Please don't add a CDN font.

The boundary is *apparatus vs. text*. A chapter reference, a verse number, a
translation mark, a list name are citation and machinery, and they stay in the
interface voice so they read identically whatever someone picks. Only the words
of the chapter change face — which is why the chapter title inside
`.chapter-body` resets to Lexend, and why verse numbers hold weight 400 however
the reader sets the Scripture.

The scale is flat: 16px/24px, and on the interface that is the only size.
Headings are the same size and weight as body text, marked by position.

The reading column is the exception, and a disciplined one: each family sets
its own base size so the five land on one optical size. A garalde at 16px reads
two sizes smaller than Lexend at 16px.

| Family      | Base | Default leading | Ratio |
| ----------- | ---- | --------------- | ----- |
| Lexend      | 16px | 24px            | 1.50  |
| Lora        | 16px | 24px            | 1.50  |
| Crimson Pro | 18px | 24px            | 1.33  |
| EB Garamond | 18px | 24px            | 1.33  |
| Cardo       | 18px | 24px            | 1.33  |

Leading is set in pixels, not a ratio, so a size change can't move the grid.
The reading column's size, leading, and weight are now reader-adjustable
(below), layered on top of these as `--reading-base + --reading-offset`; the
per-family optical sizing survives, which is the point of the offset.

Beyond that the vocabulary is small, and small is worth keeping: caps label
(uppercase, `0.04em`, `"case" 1`), 600 for the wordmark and preference names,
0.9em/0.85em for notes, 0.72em for verse numbers and the translation mark.
Numbers are `tabular-nums` throughout — they're a column, and columns align.

## Layout

Everything lives in a shell: `max-width: 70em`, centered, `1em` padding, 96px
of bottom air. Inside it, one grid: 3 equal columns from 37em up, 2 below, 24px
gap.

The organizing move: **column 1 is the register — caption, list number, list
name; content runs from column 2 to the end.** Nav, prose, chapter text, forms,
and index all start on that vertical line. Prose measure caps at 34em. Vertical
rhythm is multiples of 24 — 12 / 24 / 48 between elements, 96 between sections.

| Route      | Holds                                                          |
| ---------- | -------------------------------------------------------------- |
| `/`        | Today — welcome, the date, the reading order, ten chapters, the colophon |
| `/profile` | Delivery, translation, type, Kindle, starting chapters          |
| `/lists`   | What the ten lists are and how long each cycle runs             |

The split is by job: someone arriving at 5am should reach Scripture without
scrolling past a form, and someone changing their delivery time shouldn't
scroll past ten chapters to find it. That's why the settings *page* stays a
separate page — but the preferences a reader adjusts *while reading* now live
in the masthead menu, on every page, because sending someone to /profile to
turn the text up mid-chapter was the worse answer.

The masthead is one variant everywhere: wordmark in column 1, nav as a vertical
list in column 2, current page marked with `aria-current` and an underline. The
register column is sticky (`.chapter-meta` at `top: 24px`) so *which list is
this?* is always answerable; it goes static below 37em. On mobile there's no
hamburger — the nav stays visible and content regions go full width.

There is no footer.

## Motion

State mostly snaps: underlines appear and disappear on the same pixels, and
async messages sit in `min-height` live regions so nothing shifts. Flat, too —
no shadows, no blur, no layering.

**The preferences menu is the deliberate exception.** It is the one expressive
move in the app, and it is expressive because opening it is a choice a reader
makes, not something that happens at them:

- The panel unfolds in the flow of the page under the nav — a `0fr → 1fr`
  `grid-template-rows` reveal with the overflow on an inner clip element.
  Nothing floats, nothing is layered, nothing is trapped.
- Its four sections stagger in on `--stagger`, ~45ms apart.
- The toggle's chevron rotates.
- Changing surface adds `.theme-shifting` to `<html>` for 320ms, which
  cross-fades the token colors and is then taken away, so ordinary state still
  snaps.
- `prefers-reduced-motion: reduce` turns all of it off and the panel snaps.

If something else earns motion this clearly, it can have it. The bar is that
the reader asked for it and it clarifies what happened.

## Components

- **Preferences menu** — a nav button that expands the panel described above.
  Holds surface, reading type, translation, and the three text settings. Two
  columns from 37em, one below; 48px touch targets; closes on Escape (focus
  returns to the toggle) and on outside pointerdown; `inert` when closed so tab
  order skips it. Bordered top and bottom with a 1px `--ink` rule.
- **Ruled option lists** — the pattern for any set of choices: a 24px marker
  column, a name, an optional `--muted` note, a `--rule` hairline under each
  row. Cheap, scannable, and it's what the app already speaks.
- **Steppers** — label, `−`, tabular readout, `+`, on a ruled row. Buttons
  disable at their limits; the readout names the real value (the size readout
  reports the chosen family's base plus the offset, so it changes when the face
  does).
- **Chapter section** — a hairline-topped grid row: sticky register in column 1
  (`NN` + list name), body from column 2, title in 600 with the translation
  mark trailing at 0.72em, then unbroken prose with inline verse numbers.
- **Reading index** — a two-column ordered list of `NN · Reference`, one column
  on mobile. The day's table of contents, not navigation.
- **Buttons are typography** — inherit the font, no background, border, or
  padding. **Action blocks** are the exception: filled `--ink`, `--paper`
  uppercase text, 48px tall, for save and submit.
- **Links** — body links underlined at rest, underline goes transparent on
  hover. Nav links and buttons are the inverse. Geometry never changes.
- **Forms** — label above field, 12px gap, `--field`-bordered boxes 48px tall,
  focus darkens the border to `--ink`, placeholders `--faint`.
- **Schedule row** — delivery time and zone are one decision, so they share a
  row with one live note: what time it will arrive, and what time it is there
  now. A zone name can't be checked for correctness; a clock can.
- **Time zone select** — zones come from `Intl.supportedValuesOf("timeZone")`,
  grouped by region and labelled by city. No zone list is bundled.
- **Install bar** — fixed to the bottom on mobile only, `--paper` with a 1px
  `--ink` top rule. Waits for a second visit or a saved profile, never returns
  once dismissed.
- **Markers are typed or drawn** — chevrons are two 1.5px borders rotated 45°,
  list numbers are zero-padded digits. The iOS Share glyph in the install bar
  is the one real icon, because it has to be the platform's own mark to mean
  anything.

Border radius is zero everywhere, enforced globally. That one is doing real
work for the character of the thing; think before you turn it off.

## Reader preferences

Where each lives is the interesting part:

| Preference             | Stored         | Why                                              |
| ---------------------- | -------------- | ------------------------------------------------ |
| Translation            | Profile (D1)   | It's what you read; it follows you and the email |
| Reading font           | Profile (D1)   | Same — and it sets the daily email                |
| Delivery time          | Profile (D1)   | The server sends the mail                         |
| Time zone              | Profile (D1)   | Governs delivery *and* when the day turns over    |
| Surface                | `localStorage` | Night on the phone, paper at the desk             |
| Text size / spacing / weight | `localStorage` | Tuning for this screen, this light, these eyes |

The three text settings are device-local because they answer "is this screen
comfortable right now," not "what do I read." They apply to `.chapter-body`
only — the interface never changes size under someone. Weight snaps for Cardo,
which ships static 400/700 rather than a variable axis; that's acceptable.

localStorage keys, all applied before first paint by the inline script in
`BaseLayout.astro`:

| Key                            | Values                          |
| ------------------------------ | ------------------------------- |
| `read-the-bible-theme`         | `paper` · `sepia` · `night`     |
| `read-the-bible-font`          | the five family slugs           |
| `read-the-bible-text-size`     | offset px, −2…+6                |
| `read-the-bible-text-leading`  | 24 · 28 · 32                    |
| `read-the-bible-text-weight`   | 300…600 in 50s                  |

Stored values are reader-editable, so the pre-paint script validates and clamps
rather than trusting them. The reading font also mirrors to `localStorage` so
it can be applied before the profile request resolves. `theme-color` follows
the resolved surface.

## Words

Copy is part of the design, and the failure mode is jargon leaking out of the
implementation.

- Name the outcome, not the mechanism. "Email me the reading every day."
- Never show the reader an operator's problem. Missing env vars, unapplied
  migrations, and unseeded databases are console material.
- A checkbox label is a sentence the reader can agree with, naming real values
  — "I've added `from@readthebible.nyc` to my approved senders."
- One message, one line. Status lines say what happened; they don't apologise
  or explain twice.

## Delivery surfaces

The email is the app's ledger in a table: same 24px rhythm, same caps masthead,
same ruled rows, same two voices. Mail clients load no webfonts, so every stack
survives on fallbacks — expected, not a defect. Both formats inherit the
profile's translation and reading face. The device-local text settings don't
travel; they're about this screen.

Kindle documents deliberately carry none of this. Reflow, margins, and typeface
belong to the device, and overriding them on an e-reader is worse than plain.

## When you're unsure

Prefer the plainer option: fewer sizes, fewer boxes, more whitespace, ink or
paper. Use a token. Check the contrast on all three surfaces. Bump `VERSION` in
`public/sw.js` when cached behavior changes. Then trust your taste — this file
is here to inform it, not to replace it.
