---
version: alpha
name: Ten Lists
description: >
  Bible reading companion for Professor Grant Horner's ten-list method.
  Brutalist black-and-white, typography-only, set on a strict 24px
  baseline grid.
colors:
  primary: "#000000"   # ink — all type, rules, fills
  background: "#ffffff" # paper — the only surface
  rule: "#cccccc"      # hairline grey for quiet dividers
  field: "#b6b6b6"     # form-field borders — darker so a box reads as a container
  frame: "#eeeeee"     # image placeholder field
typography:
  body:
    fontFamily: Lexend
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
  logo:
    fontFamily: Lexend
    fontSize: 16px
    fontWeight: 500
    lineHeight: 1.5
  label:
    fontFamily: Lexend
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: 0.04em
  meta:
    fontFamily: Test Söhne
    fontSize: 0.9em
    fontWeight: 400
    lineHeight: 1.5
rounded:
  none: 0px
spacing:
  base: 24px
  half: 12px
  double: 48px
components:
  action-block:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.background}"
    height: 48px
  field:
    backgroundColor: "{colors.background}"
    textColor: "{colors.primary}"
    height: 48px
---

## Overview

Ten Lists is a focused Bible reading companion and should read like a carefully
set reading ledger: confident, restrained, typographic. The register is
brutalist minimalism in the Swiss tradition — black ink on white paper,
essentially one type size and one weight, everything on a visible logic of
columns and baselines. Nothing decorates; hierarchy comes from *position and
space*, not from scale, weight, or color. The emotional target is quiet
authority — a reader should feel they are looking at a carefully set document,
not a productivity dashboard.

The current system covers the daily reading ledger, profile setup, saved font
and translation preferences, chapter views, reading emails, and Kindle delivery. An older design generation (mega type, black
structural rules, mono captions, the custom cursor) is outside this system —
don't introduce its patterns.

When a rule below doesn't cover a decision, prefer the plainer option: fewer
sizes, fewer boxes, more whitespace, black or white.

## Colors

There is no palette — there is ink on paper.

- **Ink `#000000`** — all text, borders on legacy/document boxes, and filled
  action blocks. Selection inverts (white text on ink).
- **Paper `#ffffff`** — the only background. No tinted sections, no cards with
  fills.
- **Rule `#cccccc`** — hairline dividers where a full-black rule would outweigh
  the type: under caps labels, under the survey masthead, disabled pager
  arrows, input placeholders. Deliberate, sparing.
- **Field `#b6b6b6`** — form-field borders only. Darker than the hairline on
  purpose: a box has to read as a container, and `#cccccc` disappears once it
  encloses something.
- **Frame `#eeeeee`** — the grey field a project image occupies before the
  photograph arrives. Homepage cards layer an always-on `rgba(0,0,0,0.05)`
  mask over it (not a hover effect); project-page frames carry no mask.

No brand accent color, no gradients, no dark mode. Color may only ever arrive
inside photography.

## Typography

The default face is **Lexend** (400), with 600 reserved for the Ten Lists
wordmark and emphasized document meta. A reader may make **Crimson Pro**,
**Lora**, **EB Garamond**, or **Cardo** the primary face instead. Every family
is self-hosted through the Astro build; never load external/CDN web fonts.

The scale is deliberately flat: **16px / 1.5 line-height = a 24px baseline**,
and that is essentially the only size. Headings are the same size and weight
as body text — marked by position (column 1, or a blank line beneath), never
by scale. Prose measure is capped around 34em. The full set of sanctioned
variation:

- **Caps label** — same 16px sans, uppercase, 0.04em tracking,
  `font-feature-settings: "case" 1`, usually sitting over a `#cccccc` hairline
  (12px padding above the rule). This is the caption/label voice of the
  current system — used for document titles in the masthead and section
  labels like "WHAT WE DO".
- **Meta at 0.9em** — card titles and pagers. Nothing smaller.
- **600** — wordmark and preference names only.

Legacy, do not reuse: the mono uppercase captions (`.mono`/`.mono-sm`) and the
clamp display scale (`--text-mega` etc.) linger in `global.css` for older
surfaces but appear on no public page.

## Layout

Everything lives in a **shell**: `max-width: 70em` (1120px), centered, `1em`
padding. Inside it, one grid: **2 equal columns on mobile, 3 columns from 37em
up**, 24px column gap.

The organizing move of the whole site: **column 1 holds captions and meta;
content sits on the shared axis from column 2 to the end.** Nav, prose, menus,
and project images all start on that same vertical line. Two sanctioned
exceptions: project cards fill all grid columns (3 across desktop, 2 on
mobile), and survey questions run the full width with the SEND block in
column 3.

Vertical rhythm is explicit margins in multiples of the **24px unit**
(12 / 24 / 48) — the homepage grid's 16px row-gap is the one deviation. The
first section sits four units (96px) below the masthead on the homepage and
survey; the project page uses two (48px). Large gaps within a page are 48px.

**Masthead:** flush to the top of the shell (only the shell's 1em padding
above it). Wordmark in column 1, set in Kräftig, never underlined. The right
side varies by page: the homepage puts the nav as a *vertical list* in column
2; the project page puts a flush-right pager; the survey and 404 put a
flush-right caps document label and close the masthead with a `#cccccc`
hairline. The homepage and project mastheads carry no rule. On the homepage the wordmark is
a button that resets the page to its blank state; everywhere else it links
home. A new page type defaults to the survey treatment — caps document label
over a hairline — unless it is part of a sequence (pager) or is the index
itself (nav).

**Mobile:** there is no hamburger — the nav stays visible. The collapse is
authored per page in a `@media (max-width: 36.99em)` block: content regions
go `grid-column: 1 / -1`; the masthead keeps its two columns.

There is no footer on current pages. The page simply ends, with ~96px of
padding at the bottom.

## Elevation & Depth

None. The site is flat: no shadows, no blur, no layering — the homepage card
mask is the only overlay, and it is a static tint. Hierarchy is carried
entirely by grid position, whitespace, and the occasional hairline.

The custom cursor (an inverting dot in `difference` blend mode that grows on
hover, with its own small transitions) is **legacy**: every public page opts
out via `cursor={false}`. New pages must opt out too.

## Shapes

**Border radius is zero, everywhere, enforced globally.** Nothing is ever
rounded — not buttons, not inputs, not images. Rectangles only.

Rules and boxes on current marketing pages are quiet: `#cccccc` hairlines
under labels and the survey masthead, `#b6b6b6` borders around form fields.
Full-black structural rules and black-bordered boxes belong to the client
documents — not to marketing pages.

No icon set, no SVGs. Where a marker is needed, it is typed or drawn: pager
arrows are literal `<` `>` characters (falling through to Helvetica, like the
`&`), and the survey select's chevron is drawn from two 1.5px borders rotated
45°.

## Components

- **Body links** — underlined at rest (1.5px thickness, 0.22em offset); on
  hover the underline turns transparent — it disappears, geometry unchanged.
- **Nav links** — the inverse: the underline is present but transparent,
  snapping to visible on hover, focus, or current/expanded state. State never
  moves a pixel.
- **Buttons are typography, not boxes** — inherit the body font, no
  background, no border, no padding; styled exactly like nav links.
- **Homepage panels** — the nav (About / Projects / Design / Engineering /
  Contact) toggles content sections, one open at a time (`hidden` attribute,
  no transition — a panel is either there or it isn't). The projects card
  grid is the Projects panel; About is open on load.
- **Menu lists** — the list pattern for offerings/services: a nested
  2-column grid on the content axis (its columns land exactly on outer
  columns 2 and 3), each group a same-size/same-weight heading with a plain
  list under it, 48px between group rows. Reuse this for any "list of items"
  page; don't invent cards or tables.
- **Cards** (project index) — a grey 4:3 frame with the static mask and a
  0.9em title below (12px gap). No border, no shadow, no underline.
- **Project page** — meta block in column 1, bottom-aligned to the lead
  image; lead and all further shots span columns 2→end, stacked 48px apart.
  Placeholder frames: 4:3 default, 16:9 wide, 3:4 tall. Optional captions sit
  12px below a shot.
- **Action blocks** (submit/pay/sign — the one exception to typographic
  buttons) — a filled black rectangle, white uppercase text, 48px tall
  (12 + 24 + 12). 12px caps on the client documents; the survey's SEND runs
  16px (a four-letter word in a wide block would read underweight at 12).
  **Pinned across every state** — no hover, active, or focus change.
- **Forms** (survey) — label above the field with a 12px gap. Fields are
  `#b6b6b6`-bordered boxes on the baseline: 48px tall (11 + 24 + 11 + 2px of
  border), 120px for textareas. Focus is `outline: none` with the border
  darkening to ink — the same move as the nav. Placeholders are `#cccccc`.
  48px between questions.
- **Profile preferences** — Bible translation and reading font are parallel
  ruled radio lists. Each row uses a 24px marker column and a plain name/note
  pair. Choosing a translation immediately replaces all ten chapters and the
  selection becomes the profile and email default.
- **First visit** — before the daily ledger, a short welcome explains the
  ten-list rotation and gives one email field. It is not a modal, card, or
  separate funnel. Once a profile is loaded, the welcome disappears and the
  profile controls become available at the end of the reading.
- **Daily email** — a ruled on/off checkbox followed by one plain select. The
  compact format lists the ten references and carries a personalized link back
  to the saved reading; the complete format sets all ten chapters in the same
  restrained email ledger. Both inherit the profile translation and preferred
  font stack.
- **Kindle delivery** — a plain address field followed by two ruled checkbox
  rows: automatic delivery and Amazon sender approval. Preview and test-send
  remain typographic actions; saving is the single black action block. Kindle
  documents deliberately do not carry the site fonts because device-controlled
  reflow and reading preferences take priority.
- **Pager** (project masthead) — `< 3 / 9 >` in tabular figures; disabled
  arrows go `#cccccc` and lose their pointer.

No modals, no carousels, no toasts — text does the work.

## Do's and Don'ts

**Do**

- Keep vertical rhythm on the 24px unit via explicit margins; keep everything
  on the shared 2/3-column grid.
- Put meta in column 1 and content on the column-2 axis (cards and form
  fields are the sanctioned exceptions).
- Use position and whitespace for hierarchy; one size, one weight, plus only
  the sanctioned variations (caps label, 0.9em meta, Kräftig).
- Let state changes snap — underlines appear and disappear on the same
  pixels.
- Author the mobile collapse per page (`@media (max-width: 36.99em)`,
  regions to `grid-column: 1 / -1`).
- Keep copy hardcoded in the components; what's in the code is what ships.

**Don't**

- Don't round a corner, add a shadow, tint a background, or introduce color.
- Don't add type sizes or weights; don't reach for the legacy mono captions
  or mega/display scale.
- Don't load external web fonts — only the five bundled reading families and
  their system fallbacks.
- Don't add transitions, fades, or animation; don't add the custom cursor to
  new pages (`cursor={false}` on the Base layout).
- Don't add JS frameworks; marketing pages are static Astro with small
  vanilla inline scripts only.
- Don't add a footer, a hamburger menu, or an icon set.
