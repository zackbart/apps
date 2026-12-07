# Design reference

`05-sheet.html` is the prototype the current design was built from — "Sheet",
one of five directions explored on this branch and the one that was chosen.
The other four (Frame, Rail, Deck, Console) were removed once the decision was
made; they are in this branch's history if you want to look back at them.

Open the file directly in a browser. It is self-contained: one HTML file with
real KJV text for all ten chapters of a mocked day, and no build step.

It is a **prototype, not a spec**. Where the shipped app and this file
disagree, the app is right — see `DESIGN.md` at the repo root for the system as
it actually stands. Two deliberate differences:

- The prototype has read-state (dots, "4 of 10 read"). The app doesn't: the
  rotation is computed from the date and nothing is stored per chapter.
- Its controls are demo-only; the real ones write to `localStorage` and, for
  the reading face and translation, to the profile.

## Rebuilding the data

The chapter text and the ten lists are pulled from the app itself rather than
retyped, so the prototype can't drift from what a reader actually gets:

```sh
node .build/extract.mjs   # seed/kjv.sql + src/plan.ts → .build/day.js, lists.js
node .build/inject.mjs    # inline both at the /*DAY*/ and /*LISTS*/ markers
```

`extract.mjs` names the ten chapters of the mocked day; change them there.
