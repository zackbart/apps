# Orthodox Ten Lists

The source list is `orthodox-ten-lists.md`. The published plan ID is
`orthodox-ten-lists`; its tracks cycle independently. Calendar and checklist
pacing both use the existing plan tables. No schema migration is needed.

This first edition uses the reader's selected translation for the 66-book
corpus, plus World English Bible Classic for the additional books, Greek Esther
and Greek Daniel. It is not the OSB scripture translation. Book names follow
the supplied list; chapter and verse divisions generally follow the source
translation. Psalms explicitly map to LXX numbers, and Ode 6 maps Orthodox
Jonah 2:3-10 to the source's Jonah 2:2-9. Daniel's Susanna and Bel readings use
WEB chapters 13 and 14. The Prayer of Manasseh is one reading after 2 Chronicles.

Sources:

- WEB VPL: https://ebible.org/Scriptures/eng-web_vpl.zip
- Public-domain declaration: https://ebible.org/eng-web/copyright.htm
- Psalm mapping: https://churchmotherofgod.org/terminologies/septuagint-numbering-of-psalms/
- Jonah's Orthodox reference: https://www.goarch.org/chapel/saints?contentid=213

`seed/supplements/web-dc.sql` pins the source export's SHA-256. It includes
TOB, JDT, ESG, WIS, SIR, BAR, 1MA, 2MA, 3MA, 1ES, PRM, PSX and DNG.
The VPL uses DNG/PRM/PSX where the HTML uses DAG/MAN/PS2. Empty source verse
placeholders are omitted; surviving verse numbers are not renumbered. The
Epistle of Jeremiah reads Baruch 6. Fourth Maccabees is not in the supplied list.

## Storage and rollout

The supplement uses `verses.translation = 'web-dc'`. Seed it before publishing
the new Worker using `seed/supplements/web-dc.sql` in both preview and production.
The inserts are idempotent and do not alter reader state or existing editions.
Local setup includes the supplement in `npm run db:seed:local`.

Each offline corpus includes the supplement under `web-dc/BOOK` keys. This makes
one edition download sufficient for the whole plan. Existing downloads retain
their previous content until updated; a missing source causes offline
reconstruction to return no payload instead of substituting the wrong text.
No cache schema changed. The content hash changes automatically.

Run `npx vite-node scripts/export-ios-plan-catalog.ts` after catalog changes.
The generated bundle drives both native catalog fallback and offline rotation.
Keep published schedule fingerprints fixed, including the source slices.
