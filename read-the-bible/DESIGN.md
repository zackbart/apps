---
version: 1
name: Read the Bible
description: >
  Bible reading companion for Professor Grant Horner's ten-list method.
  A typographic reading ledger on a strict 24px baseline, set on two
  surfaces — paper and night — in two voices: a fixed interface sans and
  a reader-chosen Scripture face.
surfaces:
  paper:
    ink: "#000000"
    paper: "#ffffff"
    muted: "#555555"
    faint: "#6b6b6b"
    field: "#949494"
    rule: "#cccccc"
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

## Overview

Read the Bible is where someone reads ten chapters of Scripture every morning. The
design has one job: get out of the way of that, and make the return trip feel
identical every day.

The register is brutalist minimalism in the Swiss tradition — ink on paper, a
flat type scale, hierarchy from position and space rather than scale, weight,
or color. Nothing decorates. But this is an instrument, not a document: it is
opened daily, at 5am, in bed, on a phone, and it holds someone else's text.
Every rule below is derived from that, and where the tradition and the reading
conflict, the reading wins.

It shares its vocabulary with the One&Many site — the 24px baseline, the
column grid, zero radius, typographic buttons — and diverges everywhere the
product earns it. Do not import One&Many's page patterns (project cards,
survey, pagers, homepage panels, the custom cursor, Test Söhne, the three
masthead variants). They describe a marketing site; this is not one.

When a rule below doesn't cover a decision, prefer the plainer option: fewer
sizes, fewer boxes, more whitespace, ink or paper.

## The six principles

1. **Two voices.** The interface is one fixed face; the Scripture is the
   reader's. Chrome never changes shape under someone — the text does.
2. **The baseline is the invariant.** Sizes vary; leading is 24px, always.
3. **The register is the signature.** Column 1 holds the two-digit list number
   and the list name, and stays with its chapter as it scrolls. The number is
   the only ornament this app has.
4. **The day is continuous.** One scroll, ten chapters. No pagination, no
   tabs, no accordions, no "next chapter." Settings live on their own page so
   the reading page holds nothing but the reading.
5. **Two surfaces, one system.** Paper and night are the same design with the
   ladder inverted. Neither is the real one.
6. **Plain words.** Copy names what happens in the reader's language, never
   the system's.

## Surfaces and color

There is no palette — there is ink on a surface, and a four-step grey ladder
between them. Every value is a token; nothing is hardcoded.

| Token     | Paper     | Night     | Used for                                        |
| --------- | --------- | --------- | ----------------------------------------------- |
| `--ink`   | `#000000` | `#e9e5dd` | All type, filled action blocks, focus ring       |
| `--paper` | `#ffffff` | `#14120f` | The only background                              |
| `--muted` | `#555555` | `#a09a8e` | List names, option notes, secondary copy         |
| `--faint` | `#6b6b6b` | `#837d72` | Verse numbers, translation mark, placeholders, disabled |
| `--field` | `#949494` | `#5f5a50` | Form-field borders only                          |
| `--rule`  | `#cccccc` | `#322f29` | Hairline dividers                                |

Both directions are declared once with `light-dark()` against
`color-scheme: light dark`, so the system preference is the default and no
value is written twice.

Night is not an inversion of paper — pure white on pure black halates badly
over ten chapters. Night's ink is a warm off-white and its paper is a
near-black with a trace of warmth in it. **This is the one place the system
admits warmth, and it is admitted because of how long someone stares at it.**

`--field` is deliberately darker than `--rule` on both surfaces: a hairline
divides, but a box has to read as a container, and it has to clear 3:1 against
its surface to be a legible control boundary. `--faint` clears 4.5:1 — verse
numbers are small, permanent, and functional.

No accent color, no gradients, no tinted sections, no cards with fills.

## Typography

### Two voices

**The interface is Lexend.** Nav, wordmark, captions, labels, form fields,
buttons, list names, chapter references, verse numbers, translation marks.
Fixed at 16px/24px. It is the instrument, and it never changes.

**The Scripture is the reader's.** `--font-reading` governs `.chapter-body`
prose and nothing else. Five families ship: **Crimson Pro** (default), **EB
Garamond**, **Cardo**, **Lora**, **Lexend**. All are self-hosted through the
Astro build; never load external or CDN web fonts.

The boundary is *apparatus vs. text*. A chapter reference, a verse number, a
translation mark, a list name — those are citation and machinery, and they stay
in the interface voice so they read identically no matter what someone picks.
Only the words of the chapter change face. This is why the chapter title inside
`.chapter-body` explicitly resets to Lexend.

### One baseline, five sizes

The scale is flat: **16px, leading 24px**, and on the interface that is the
only size. Headings are the same size and weight as body text, marked by
position, never by scale.

The reading column is the single exception, and the exception is disciplined:
**every family sets its own size so the five land on one optical size, and
every one of them leads at 24px.** A garalde at 16px reads two sizes smaller
than Lexend at 16px because its x-height is lower; matching them by number
would be matching the wrong thing.

| Family      | Size | Leading | Ratio |
| ----------- | ---- | ------- | ----- |
| Lexend      | 16px | 24px    | 1.50  |
| Lora        | 16px | 24px    | 1.50  |
| Crimson Pro | 18px | 24px    | 1.33  |
| EB Garamond | 18px | 24px    | 1.33  |
| Cardo       | 18px | 24px    | 1.33  |

Leading is set in **pixels, not a ratio**, precisely so the size can move and
the grid cannot. 18/24 is tighter than the interface but more generous than a
printed book, and the 34em measure keeps lines short enough to carry it.

### Sanctioned variation

That is the whole scale. Everything else is one of four moves:

- **Caps label** — 16px Lexend, uppercase, `0.04em` tracking,
  `font-feature-settings: "case" 1`. The caption voice, in column 1.
- **600** — wordmark, chapter references, preference names. Never for emphasis
  in prose.
- **0.9em / 0.85em** — cycle counts, option notes, setting notes, install copy.
  Nothing smaller except the two apparatus marks below.
- **0.72em** — verse numbers and the translation mark, the two pieces of
  apparatus that must sit inside text without interrupting it.

**Every number in the app is `font-variant-numeric: tabular-nums`.** List
numbers, verse numbers, chapter counts, rotation positions. They are a column,
and columns align.

## Layout

Everything lives in a **shell**: `max-width: 70em` (1120px), centered, `1em`
padding, 96px of bottom air. Inside it, one grid: **3 equal columns from 37em
up, 2 below**, 24px column gap.

The organizing move: **column 1 is the register — caption, list number, list
name. Content runs from column 2 to the end.** Nav, prose, chapter text, forms,
and index all start on that same vertical line.

Prose measure caps at 34em. Vertical rhythm is explicit margins in multiples of
the 24px unit — 12 / 24 / 48 between elements, **96 between major sections**
(the day, the index, the Scripture, the profile, the colophon).

**Pages.** Three, and the split is by job:

| Route      | Holds                                                          |
| ---------- | -------------------------------------------------------------- |
| `/`        | Today only — welcome, the date, the reading order, ten chapters, the text colophon |
| `/profile` | Every setting — delivery, translation, type, Kindle, starting chapters |
| `/lists`   | Reference — what the ten lists are and how long each cycle runs |

Nothing that can be changed lives on `/`. A reader arriving at 5am should
reach Scripture without scrolling past a form, and someone changing their
delivery time should not have to scroll past ten chapters to find it.

**Masthead — one variant, every page.** Wordmark in column 1, nav as a vertical
list in column 2, flush to the top of the shell. Current page carries
`aria-current="page"` and a visible underline. No document labels, no pagers,
no per-page variants; this is an app and the nav is always there. The wordmark
links home and is never underlined.

**The register column is sticky.** `.chapter-meta` pins at `top: 24px` and
travels with its chapter, so it is always answerable *which list is this?*
without scrolling back. It goes static below 37em, where the chapter takes the
full width and the register sits above it.

**Mobile** (`@media (max-width: 36.99em)`): no hamburger, the nav stays
visible. Content regions go `grid-column: 1 / -1` with 24px of top margin; the
masthead keeps its two columns.

There is no footer. The page ends with the text colophon and 96px of air.

## Elevation and depth

None. Flat: no shadows, no blur, no layering, no overlays. Hierarchy is grid
position, whitespace, and the occasional hairline. The install bar is the only
fixed element, and it is a plain bar with a 1px top rule.

No transitions, no fades, no animation, no custom cursor. State snaps.

## Shapes

**Border radius is zero, everywhere, enforced globally.** Nothing is rounded —
not buttons, not inputs, not the install bar.

**No icon set, no SVG illustration.** Where a marker is needed it is typed or
drawn: select chevrons are two 1.5px borders rotated 45°, list numbers are
zero-padded digits. The one exception is the iOS Share glyph in the install
bar, which has to be the platform's own mark to mean anything.

## Components

- **Body links** — underlined at rest (1.5px, 0.22em offset); on hover the
  underline turns transparent. Geometry never changes.
- **Nav links and nav buttons** — the inverse: the underline is present but
  transparent, snapping visible on hover, focus, or `aria-current`. A button in
  the nav is styled identically to a link in the nav.
- **Buttons are typography, not boxes** — inherit the font, no background, no
  border, no padding.
- **Action blocks** — the one exception: filled `--ink` rectangle, `--paper`
  uppercase text, 0.04em tracking, 48px tall (12 + 24 + 12). Reserved for
  save/submit. Pinned across every state; only `:disabled` changes, and only
  the cursor.
- **Surface toggle** — last item in the nav, a nav button. The label names the
  surface you are going *to* ("Night" on paper, "Paper" at night), not the one
  you are on. With no stored choice the system preference decides; one click
  pins it to `localStorage` (`read-the-bible-theme`). Applied before first paint in
  the head, alongside the reading face, so the page never flashes the wrong
  surface. The `theme-color` meta follows the resolved value.
- **Reading index** — a two-column ordered list of `NN · Reference` on the
  content axis, each an anchor to its chapter. Collapses to one column on
  mobile. This is the day's table of contents, not navigation.
- **Chapter section** — a hairline-topped grid row: sticky register in column
  1 (`NN` + list name in `--muted`), body from column 2. Title is the reference
  in 600 with the translation mark trailing at 0.72em; then unbroken prose with
  inline verse numbers. Sections are 48px apart with 24px of padding under the
  rule.
- **Verse numbers** — 0.72em Lexend in `--faint`, raised 0.12em, `0.28em`
  after / `0.62em` before, and no left margin on the first verse. They must be
  findable and skippable in the same glance.
- **Ruled option lists** — the pattern for every set of choices (translation,
  reading font, checkboxes): a 24px marker column, a name, an optional
  `--muted` note, a `--rule` hairline under each row, hairline above the first.
  Never a card, never a table, never a segmented control.
- **Forms** — label above field, 12px gap. Fields are `--field`-bordered boxes
  48px tall (11 + 24 + 11 + 2px border), 120px for textareas. Focus is
  `outline: none` with the border darkening to `--ink`. Placeholders are
  `--faint`. 48px between questions.
- **Messages** — a `min-height: 24px` live region under the form it belongs
  to, so saving never shifts the page. One sentence, no color, no icon, no
  toast.
- **First visit** — a welcome section explaining the rotation and one email
  field. Not a modal, not a card, not a separate funnel. On save it is replaced
  in place by a one-line confirmation that links to `/profile`; the reader is
  never redirected away from the reading they came for.
- **Schedule row** — delivery time and time zone are one decision, so they sit
  as two selects on one row (stacking below 37em) with a single live note
  underneath: what time it will arrive, and what time it is there right now.
  That note is the whole reason the control is legible — a zone name alone
  cannot be checked for correctness, a clock can.
- **Time zone select** — the ~400 IANA zones come from
  `Intl.supportedValuesOf("timeZone")`, grouped into `<optgroup>` by region and
  labelled by city, so type-ahead lands on a place rather than a continent. No
  zone list is bundled and none is maintained. The browser's own zone is
  captured at sign-up, so the field is almost always already right.
- **Install bar** — fixed to the bottom on mobile only, `--paper` with a 1px
  `--ink` top rule, safe-area padded. It waits for a second visit or a saved
  profile before appearing, and never returns once dismissed.

No modals, no carousels, no toasts, no skeletons, no spinners — a status line
of text does the work.

## Delivery surfaces

The email is the app's ledger in a table: same 24px rhythm, same caps masthead,
same ruled rows, same two voices — the chrome in the UI sans, the Scripture in
the reader's face at its own size and 24px leading. Email clients load no
webfonts, so every stack has to survive on its fallbacks; that is expected, not
a defect. Both formats (references-and-link, or all ten chapters) inherit the
profile's translation and reading face.

**Kindle documents deliberately carry none of this.** Device-controlled
reflow, margins, and typeface are the reader's, and overriding them on an
e-reader is worse than plain. The Kindle document ships semantic HTML and stops.

## Reader preferences

Three preferences, and where each lives is a deliberate call:

| Preference        | Stored           | Why                                             |
| ----------------- | ---------------- | ----------------------------------------------- |
| Translation       | Profile (D1)     | It is what you read; it must follow you and the email |
| Reading font      | Profile (D1)     | Same — and it sets the daily email               |
| Delivery time     | Profile (D1)     | The server sends the mail, so the server has to know |
| Time zone         | Profile (D1)     | Governs both delivery *and* when the day turns over |
| Surface           | `localStorage`   | Device-specific: night on the phone, paper on the desktop |

The time zone is load-bearing twice over: the reading email arrives at the
reader's local delivery hour, and the rotation advances at their local
midnight. Delivery is hour-granular because the cron runs hourly — a finer
control would be a promise the schedule cannot keep.

The reading font also mirrors to `localStorage` so it can be applied before the
profile request resolves. The surface never goes to the server — it is a
property of where you are sitting, not who you are.

The default reading face is **Crimson Pro**, set explicitly on reader insert.
Readers created before this change keep the `lexend` value already stored
against them; a saved preference is never rewritten underneath someone.

## Words

Copy is part of the design, and the failure mode here is jargon leaking out of
the implementation. Rules:

- **Name the outcome, not the mechanism.** "Email me the reading every day,"
  not "Send my reading every morning at 5:00 Pacific." The time is a control
  now; the sentence should not restate it.
- **Never show the reader an operator's problem.** Missing environment
  variables, unapplied migrations, and unseeded databases are console material.
  On screen: what happened, and what they can do.
- **A checkbox label is a sentence the reader can agree with.** If it names an
  external requirement, name the actual value — "I've added
  `from@readthebible.nyc` to my approved senders," not "the sending
  address."
- **Cut the sentence that only matters to us.** Font fallback behaviour in
  third-party mail clients is true and irrelevant.
- **One message, one line.** Status lines say what happened; they don't
  apologise or explain twice.

## Do's and Don'ts

**Do**

- Keep the interface in Lexend at 16/24 and let only `.chapter-body` change
  face.
- Set reading leading in pixels so a size change can never move the grid.
- Put the register in column 1 and content on the column-2 axis.
- Use tokens for every color; both surfaces come free when you do.
- Use position and whitespace for hierarchy — caps label, 600, 0.9em, 0.72em
  are the whole vocabulary.
- Let state snap; underlines appear and disappear on the same pixels.
- Reserve `min-height` for live regions so async messages never shift the page.
- Check any new grey against 4.5:1 for text and 3:1 for control borders, on
  **both** surfaces.
- Bump `VERSION` in `public/sw.js` whenever cached behavior changes.

**Don't**

- Don't round a corner, add a shadow, tint a background, or introduce an accent
  color.
- Don't put the reading face on chrome, or the interface face on Scripture.
- Don't add type sizes, weights, or a display scale.
- Don't hardcode a hex; if a value isn't in the ladder, it needs a reason and a
  token.
- Don't load external web fonts — only the five bundled families and their
  system fallbacks.
- Don't add transitions, animation, modals, toasts, spinners, or an icon set.
- Don't paginate the day, or add a per-page masthead variant.
- Don't put a setting on the reading page, or the reading on the settings page.
- Don't bundle a time zone list, and don't write copy that names an env var, a
  migration, or a table.
- Don't import One&Many's page patterns; the shared vocabulary stops at the
  grid and the type system.
- Don't add a JS framework; static Astro with small inline vanilla scripts.
