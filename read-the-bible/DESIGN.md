---
version: 3
name: Read the Bible
description: >
  Bible reading companion for Professor Grant Horner's ten-list method.
  Reading first, machinery on call: a collapsing header for where you are in
  the app, a floating dock for where you are in the reading, and sheets for
  everything that is a conversation. Ink on three surfaces — paper, sepia, and
  night — in two voices: an interface sans and a reader-chosen Scripture face.
surfaces:
  paper:
    ink: "#000000"
    paper: "#ffffff"
    muted: "#575757"
    faint: "#8b8b8b"
    field: "#c9c9c9"
    rule: "#e3e3e3"
    hair: "#f0f0f0"
  sepia:
    ink: "#241a10"
    paper: "#f6ecd9"
    muted: "#5c4630"
    faint: "#8a7050"
    field: "#c8ae86"
    rule: "#e0cfae"
    hair: "#eee2c8"
  night:
    ink: "#ececec"
    paper: "#111111"
    muted: "#9c9c9c"
    faint: "#757575"
    field: "#3a3a3a"
    rule: "#2a2a2a"
    hair: "#1d1d1d"
typography:
  ui:
    fontFamily: Lexend
    fontSize: 15px
    fontWeight: 400
    lineHeight: 24px
  wordmark:
    fontFamily: Lexend
    fontSize: 15px
    fontWeight: 600
    letterSpacing: -0.015em
  title:
    fontFamily: Lexend
    fontSize: 26px
    fontWeight: 600
    letterSpacing: -0.025em
  label:
    fontFamily: Lexend
    fontSize: 11px
    fontWeight: 400
    letterSpacing: 0.12em
    textTransform: uppercase
  reading:
    fontFamily: Crimson Pro
    fontSize: 19px
    fontWeight: 400
    lineHeight: 31px
rounded:
  none: 0px
  control: 10px
  group: 16px
  sheet: 12px
  pill: 22px
heights:
  header: 54px
  row: 54px
  control: 44px
  dock: 52px
components:
  action:
    backgroundColor: "{ink}"
    textColor: "{paper}"
    height: 44px
    radius: 22px
  row:
    minHeight: 54px
    borderColor: "{rule}"
  group:
    borderColor: "{rule}"
    radius: 16px
---

## What this is

Read the Bible is where someone reads ten chapters of Scripture every morning.
The design has one job: get out of the way of that, and make the return trip
feel identical every day.

It is an app, not a document. The reading is a page of Scripture with nothing
on it; everything else is a component that comes when it is called and leaves
when it is done. Ink on a surface still — there is no palette, and no accent —
but the page is now made of grouped rows, sheets, segmented controls and a
floating dock rather than one long ruled column.

This document is a guide, not a spec. It records what is here and why, so the
next change can agree with it or knowingly depart from it. **Where something
below reads like a rule, treat it as the current default and use judgment.**
If a page is better for breaking one, break it — and update this file so the
next person knows it was a decision rather than a drift.

## The two tiers of chrome

This is the organizing idea, and most layout questions answer to it.

| Tier       | Question it answers            | Where it lives                        |
| ---------- | ------------------------------ | ------------------------------------- |
| **Header** | Where am I in the app?         | Fixed top: wordmark, Today / About / Preferences |
| **Dock**   | Where am I in the reading?     | Floating pill, bottom centre: ← reference n/10 → and Aa |

They behave as one thing on scroll — both leave on the way down, both return
on the way up (`src/client/chrome.ts`) — because chrome at the top and bottom
at once fences a phone screen down to nothing. The header's hairline appears
only once the page has moved. The reading's progress line sits above the
header so it survives the collapse.

**The dock only exists on the reading page.** About and Preferences have
nothing to page through, and a control that does nothing is worse than an
absent one.

While a sheet is up, both stand down entirely: fixed chrome cannot recede with
the page, and the sheet is the whole conversation until it goes.

## Where a setting lives

The split is by the question it answers, and it matches how the value is
stored — which is not a coincidence, it is the test.

| Question                             | Where            | Stored          |
| ------------------------------------ | ---------------- | --------------- |
| Is this screen comfortable right now? | **Aa** (a sheet) | `localStorage`  |
| What do I read, and when does it arrive? | **Preferences** (a page) | Profile (D1) |

So Aa holds surface, typeface, text size, line spacing, and weight.
Preferences holds email, delivery time, time zone, translation, Kindle, and
where each list starts.

**Translation is not a display setting.** It is what you read; it follows you
to another device and sets the daily email, so it is on the page, not in the
sheet. The reading face is the one thing that sits across the line — it is
chosen under Aa because that is where someone is when they want it, but it is
stored on the profile because it also sets the email.

## Daily and checklist pacing

Grant Horner readers can take the same ten chapters in two ways. Daily pacing
lets the calendar turn the lists. Checklist pacing pins one set until all ten
chapters are checked and the reader explicitly starts the next one. It is a
reading view beside Read and Listen, not a preference-page setting, because
the choice is made where it is felt; the saved pace still follows the profile
so the chosen view opens by default on every device.

The checklist has no date. Its identity is `Set n`, its primary progress is
`n of 10 read`, and the reference and check are separate targets: the check
records completion while the reference opens Scripture. Returning to daily
pacing is confirmed because it restarts the calendar clock tomorrow. Pending
checks are desired-state writes and may be replayed safely after an offline
session.

## Surfaces and colour

There is no palette — there is ink on a surface and a ladder between them.
Values are tokens; prefer a token over a hex.

| Token     | Used for                                                    |
| --------- | ----------------------------------------------------------- |
| `--ink`   | All type, filled actions, switches that are on, focus ring   |
| `--paper` | The only background                                          |
| `--muted` | Secondary copy, control labels, values in a row              |
| `--faint` | Verse numbers, captions, notes, placeholders, disabled       |
| `--field` | Form-field and switch borders                                |
| `--rule`  | Hairlines: group borders, dividers between rows              |
| `--hair`  | One step quieter: hover fills, dividers inside a sheet       |

Paper and night are declared once with `light-dark()` against
`color-scheme: light dark`, so the system preference is the default and no
value is written twice. **Sepia is a third scheme, which `light-dark()` cannot
express**, so `html[data-theme="sepia"]` sets the tokens outright.

Night is not an inversion of paper — pure white on pure black halates badly
over ten chapters — so its ink is a warm-neutral off-white on near-black.
Aim for 4.5:1 on text and 3:1 on control borders, checked on every surface.

An accent colour would need a real reason, and there isn't one yet.

## Typography

**The interface is Lexend** at 15/24, with a small scale above it: 26px for a
page title, 22px for a chapter reference, 11px uppercase `0.12em` for the
caption labels above groups.

**The Scripture is the reader's**: `--font-reading` governs `.chapter-text`.
Five families ship (Crimson Pro, EB Garamond, Lora, Cardo, Lexend), all
self-hosted through the Astro build. Please don't add a CDN font.

The boundary is *apparatus vs. text*. A chapter reference, a verse number, a
list name are citation and machinery, and they stay in the interface voice so
they read identically whatever someone picks — which is why verse numbers hold
weight 400 however the reader sets the Scripture.

Each family sets its own base size so the five land on one optical size, and
the reader's own offset, leading, and weight layer on top:

| Family      | Base | Ratio at default leading |
| ----------- | ---- | ------------------------ |
| Lexend      | 17px | 31/17                    |
| Lora        | 17px | 31/17                    |
| Crimson Pro | 19px | 31/19                    |
| EB Garamond | 19px | 31/19                    |
| Cardo       | 19px | 31/19                    |

`FONT_BASE_SIZE` in `src/client/shared.ts` mirrors these so the size readout
under Aa can name the px a reader is actually getting. **Change one, change
both.** Numbers are `tabular-nums` throughout — they're a column, and columns
align.

## Layout

On phones, one column stays at `max-width: 36em`, centered, with 22px of side
padding that drops to 16px under 400px. The header row is wider (`44em`).

At 60em and above, the page opens like a book with useful margins and uses the
full viewport width. Scripture keeps the same 36em measure in the exact center
of the viewport. The date and plan ledger move into the left margin. About and
Preferences use that margin for their page introduction; their working columns
take the remaining width. Wide plan lists and settings pair into two columns.
The desktop header spans the viewport with fluid edge padding.

Sheets rise from the bottom on phones. On desktop they use the same content,
focus, and scrim mechanics in a centered, fully rounded dialog.

| Route          | Holds                                                        |
| -------------- | ------------------------------------------------------------ |
| `/`            | Today — one chapter at a time, the dock, the day's ten, Aa    |
| `/about`       | The method, and the ten lists with today's chapter beside each |
| `/preferences` | Delivery, notifications, translation, Kindle, starting chapters |

`/lists` and `/profile` redirect to the two renamed routes (`astro.config.mjs`).

## Components

- **Grouped rows** — the settings vocabulary, and the most-used object in the
  app: a `--rule` hairline container at 16px radius holding 54px rows, divided
  by hairlines that stop at the corners. A row is a label, an optional
  `--faint` note under it, and one control on the right — a value, a bare
  select, a switch, or a tick. Anything that is a list of settings is this.
- **Sheets** — the one place that layers, floats, and rounds. The day's ten,
  Aa, the first-visit walkthrough, the reading-plan catalog, the reminder
  invitation, the offline offer. It rises from the bottom edge, is dismissed by
  pushing it back down, and takes the page with it. Mechanics live in
  `src/client/sheet.ts`; contents are the caller's business. The whole
  walkthrough is one sheet — a step that hands off to a second sheet makes a
  reader watch one panel leave and another arrive mid-sentence.
- **Dock** — a 52px pill with a hairline border and a soft lift: previous,
  the current reference with `n/10`, next, a divider, and Aa. The middle is a
  button because *where am I in today?* deserves an answer, and that answer is
  the day's ten in a sheet.
- **Segmented control** — one decision with every option visible, in a
  rounded hairline track; the chosen one is filled `--ink`. Three or four
  options; beyond that use rows.
- **Switch** — a real switch (46×28, `role="switch"`), not a checkbox. Used
  for the things that are genuinely on or off: daily email, notifications,
  Kindle.
- **Stepper** — −, a tabular readout, +, in the same rounded track. Buttons
  disable at their limits; the readout names the real value.
- **Actions** — filled `--ink`, 44px, pill. `.action--hollow` is the same
  shape in outline, for a secondary move like *next chapter*.
- **Specimen rows** — the typeface list under Aa is set in the faces it names,
  so the list is the specimen. Same for the reading sample under the steppers,
  which is set with the reading column's own custom properties and so answers
  every tap in the same frame.
- **Accordion** — `<details>` for the ten lists on About: the cycle length and
  today's chapter on the summary, the books inside.
- **Install bar** — fixed to the bottom on phones only. The dock stands off
  the bottom edge while it is up.

Radius is no longer zero. It is on the things that float or group — sheets
(12), groups (16), pills (22), controls inside a track (10) — and nowhere
else. A rounded rectangle drawn around a set of rows is doing work; a rounded
paragraph is not. The sheet's 12 is deliberately tighter than the group's 16:
it is the corner every phone draws on a bottom sheet, and the point of a sheet
is being recognised before it is read.

## Motion

State mostly snaps. A few things move, and each because a reader asked:

- **The chrome** leaves and returns on scroll, 300ms, together.
- **Sheets** rise on `--sheet-ease`, `cubic-bezier(.32,.72,0,1)` — quick off
  the bottom edge, long and flat into place, with no overshoot — and follow a
  finger when dragged down. One curve for the whole family, at .5s up and .34s
  down. A sheet that bounces reads as a thing that was thrown.
- **The page behind a sheet** recedes the way an iOS presenting view does, but
  only under the day's ten (`recede` on the Sheet): that sheet is a second view
  of the page beneath it, so pushing the reading back says *still here,
  underneath*. Everywhere else the sheet is a short conversation over a page
  that should stay put. Under 37em only, tracking `--sheet-pull` so a sheet
  pulled down brings the page back up under the same finger.
- **A stepped sheet** is one height for the whole conversation, sized for its
  longest step. It used to measure each step and animate to fit, which meant
  the panel grew and shrank under the reader's thumb on every answer. Progress
  through the steps is a row of dots under the handle — a page control, not a
  bar implying a percentage nobody is measuring.
- **The surface swap** cross-fades the whole page as one snapshot via a view
  transition — transitioning each element's colours separately left controls
  flashing out of step.
- **Switches and carets** — 200ms, because a toggle that teleports doesn't
  read as a toggle.

`prefers-reduced-motion: reduce` turns all of it off. A turned page never
animates its scroll: that would only replay the distance the dock exists to
remove.

## Reader preferences

| Preference                   | Stored         | Why                                              |
| ---------------------------- | -------------- | ------------------------------------------------ |
| Translation                  | Profile (D1)   | It's what you read; it follows you and the email |
| Reading font                 | Profile (D1)   | Same — and it sets the daily email                |
| Delivery time / zone         | Profile (D1)   | The server sends the mail; the zone also decides when the day turns over |
| Surface                      | `localStorage` | Night on the phone, paper at the desk            |
| Text size / spacing / weight | `localStorage` | Tuning for this screen, this light, these eyes   |

The three text settings apply to `.chapter-text` only — the interface never
changes size under someone. localStorage keys are unchanged from v2 and are
applied before first paint by the inline script in `BaseLayout.astro`, which
validates and clamps rather than trusting what it finds.

## Words

Copy is part of the design, and the failure mode is jargon leaking out of the
implementation.

- Name the outcome, not the mechanism. "Email me the reading."
- Never show the reader an operator's problem. Missing env vars, unapplied
  migrations, and unseeded databases are console material.
- A switch label is a sentence the reader can agree with, naming real values
  — "I've added `from@readthebible.nyc` to my approved senders."
- One message, one line. Status lines say what happened; they don't apologise
  or explain twice.

## Delivery surfaces

**The email is the app's pages in a table.** Same masthead, same caption, same
26px title, and then the same two shapes the app uses: the *link* version is
the day's ten as a grouped row list with a filled pill under it; the *full*
version is the chapters set the way the reading page sets them — caption,
reference, `Chapter n of 10`, then the text. Both inherit the profile's
translation and reading face; `EMAIL_READING` mirrors the per-family base
sizes, so **when `--reading-base` changes, that table changes with it.**

Mail clients load no webfonts, so every stack survives on fallbacks —
expected, not a defect. Radius is honoured almost everywhere and squared by
Outlook, which is fine: the rows and their hairlines carry the shape. The
device-local text settings don't travel; they're about this screen.

The colophon links to `/r/<id>?to=/preferences` — the restore route takes a
`to` parameter, allowlisted to the app's own three routes so the link cannot
become an open redirect.

Kindle documents deliberately carry none of this. Reflow, margins, line
spacing, and typeface belong to the device and to the reader's settings there;
overriding them on an e-reader is worse than plain. The stylesheet sets
structure only — what is a heading, what is apparatus, where pages break —
and the words match the app: *Today's ten*, `List 01 · Gospels`.

## When you're unsure

Prefer the plainer option: fewer sizes, fewer boxes, more whitespace, ink or
paper. Use a token. Ask which of the two questions a control answers, and put
it there. Check the contrast on all three surfaces. Bump `VERSION` in
`public/sw.js` when cached behavior changes. Then trust your taste — this file
is here to inform it, not to replace it.
