# Design directions

Five competing visual directions for Read the Bible, each a self-contained,
interactive HTML mockup of the Today view. Open any file directly in a browser
(`file://` works; fonts load from Google Fonts). Each one implements the same
content and interactions — a working chapter pager (Job 38 → Psalm 23 →
Proverbs 4), a live preferences surface (theme, text size, translation), the
ten-item reading order, and email capture — so they can be compared on feel,
not features.

These are sketches, not specs. None of them is wired to the app; the winner
(or a hybrid) becomes the basis for a real DESIGN.md revision.

| # | Direction | One line |
| - | --------- | -------- |
| 1 | [Daybook](01-daybook.html) | A well-made devotional book as a modern app: warm near-white paper, Fraunces + Literata, soft cards and pill buttons, liturgical-green accent, and gilt page-edges that turn gold as you read. |
| 2 | [Instrument](02-instrument.html) | The plan as a beautifully-made utility in the Cloudflare-dashboard dialect: white cards on cool gray, Inter + Source Serif, light bordered buttons, and a "rotation board" that makes the ten cycles visible with progress bars and keyboard shortcuts. |
| 3 | [Lectern](03-lectern.html) | The reading is the interface: an immersive book with chrome that recedes, large EB Garamond, page-turn navigation, and a red ribbon bookmark that tracks your place and pulls down the day's contents. |
| 4 | [Spines](04-spines.html) | A modern almanac where ten muted bookcloth colors do the wayfinding: a shelf of ten spines sized by cycle length as navigation, ruled rows kept from the current design, Spectral + Archivo. |
| 5 | [Dawn](05-dawn.html) | A calm morning companion: a time-aware sky gradient header with a low sun, Schibsted Grotesk + Lora, soft pills, coral accent, and a one-thumb floating dock for paging from bed. |

## What to judge

- Does Scripture visibly stand apart from the machinery around it?
- Would the 5am return trip feel calmer or busier than today's design?
- Which signature element earns its place, and which is decoration?
- How does each translate to the email, the profile page, and night mode?
