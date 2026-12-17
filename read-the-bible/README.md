# Read the Bible

A fast Astro site and Cloudflare Worker for Professor Grant Horner's ten-list
Bible reading method. Astro prebuilds the interface, and Cloudflare serves those
files and the self-hosted fonts directly from its static asset network. The
Worker runs only the D1-backed profile, reading, email, and health routes.

The site serves BSB, ASV, ESV, KJV, and WEB from D1. Each list stores a chapter
anchor and advances automatically at midnight in the reader's own time zone.

First-time readers see a short explanation and create or load a profile by
entering an email address. There are no passwords, verification links, or
third-party auth. Because this is deliberately lightweight, anyone who knows an
address can load that address's rotation.

## Browser validation

With app dependencies installed, run `node scripts/test-pwa.mjs` from this directory. The `test:pwa` script runs the same check. It builds the site and uses a temporary agent-browser session to open onboarding, visit the plan picker, skip setup and verify the first reading. It uses mock responses and requires no Cloudflare account or seeded database. To set up the browser once, run `brew install agent-browser` and `agent-browser install`.

The full Playwright suite is optional. With a seeded local development server running, run these commands from this directory. WebKit is needed only for the WebKit audio project. Set `CHROME_PATH` to a test browser executable if Chromium is not installed by Playwright.

```sh
pnpm --dir tests/pwa install --frozen-lockfile
BASE_URL=http://127.0.0.1:8787 pnpm --dir tests/pwa exec playwright test --project=chromium
```

## Local development

```sh
npm install
npm run seed:pull
npm run db:migrate:local
npm run db:seed:local
npm run corpora:local
npm run dev
```

Open `http://localhost:8787`.

The home page presents all ten chapters as one continuous daily reading.
`/lists` documents the books and cycle length in each of the ten lists.

Profiles store a primary reading font: Lexend, Crimson Pro, Lora, EB Garamond,
or Cardo. Font files are packaged with the Astro build instead of loaded from a
third-party font service. The preference is also used as the first-choice font
in daily email HTML, with email-safe fallbacks.

Profiles also store a Bible translation. Changing it refreshes all ten chapters
immediately, and the same translation is used for the daily email.

Daily reading email is enabled when a profile is created. The default is a
compact list of references and a personalized link that restores the saved
profile before opening that day's complete reading. A profile can instead put
all ten full chapters directly in the email, or turn daily email off. Both
formats use the saved translation and request the saved reading font, with
email-safe fallbacks when an email app does not provide that family.

Use the profile editor to choose today's chapter for each list. Open
`/email-preview` to inspect the current daily email without configuring delivery.
Open `/kindle-preview` to inspect the complete, self-contained HTML document
that can be delivered to a Kindle.

For styling-only work, `npm run dev:astro` starts Astro without the Worker APIs.
The normal `npm run dev` command builds Astro and serves the complete application
through Wrangler at `http://localhost:8787`.

## Cloudflare setup

Create the production database, replace `local` in `wrangler.jsonc` with the
returned database ID, then migrate and import the text:

```sh
npx wrangler d1 create readthebible-db
npx wrangler d1 migrations apply readthebible-db --remote
npx wrangler d1 execute readthebible-db --remote --file=seed/bsb.sql
npx wrangler d1 execute readthebible-db --remote --file=seed/asv.sql
npx wrangler d1 execute readthebible-db --remote --file=seed/csb.sql
npx wrangler d1 execute readthebible-db --remote --file=seed/esv.sql
npx wrangler d1 execute readthebible-db --remote --file=seed/kjv.sql
npx wrangler d1 execute readthebible-db --remote --file=seed/nasb.sql
npx wrangler d1 execute readthebible-db --remote --file=seed/niv.sql
npx wrangler d1 execute readthebible-db --remote --file=seed/nlt.sql
npx wrangler d1 execute readthebible-db --remote --file=seed/web.sql
npm run deploy
```

`npm run deploy` applies any pending remote migrations before deploying, so
schema changes ship automatically with the code that needs them.

## Continuous deployment

The Worker deploys from `zackbart/apps` via Workers Builds on every push to `main`
that touches `read-the-bible/`:

- Root directory: `/read-the-bible`
- Build command: `true`
- Deploy command: `npm run deploy` (builds, applies pending D1 migrations, then deploys)

## Email delivery

Cloudflare Email Service requires an onboarded sending domain. Once that domain
is ready, update `APP_URL` and add `EMAIL_FROM` in `wrangler.jsonc`, then
uncomment the `send_email` binding. The hourly Cron Trigger acts only at 5:00
a.m. Pacific, after the reading rotation advances at midnight, and sends at most
one message per profile per Pacific calendar day.

### Kindle delivery

Kindle delivery sends all ten chapters as one small, reflowable `.html`
attachment named like `read-the-bible-2026-08-04-web.html`. Set
`KINDLE_EMAIL_FROM` to a stable address on the onboarded domain; when it is
omitted, Kindle delivery falls back to `EMAIL_FROM`. Each reader must add that
exact sender to Amazon's Approved Personal Document Email List before enabling
delivery. A profile can keep up to three Kindle addresses and includes a separate
Kindle toggle and a test-send-to-all action.

Each Kindle address has its own daily delivery marker and retry path, independent
of the regular reading email and the reader's other Kindles. The document uses
the profile's saved translation, contains no external fonts, scripts, or images,
and lets Kindle control the reading typeface and size.

## Bible sources

`seed/bsb.sql` contains the Berean Standard Bible from eBible.org's
verse-per-line export dated June 11, 2026. The BSB was placed in the public
domain by its publisher on April 30, 2023.

ASV, ESV, and KJV are generated from the JSON editions in
[JavaScripture](https://github.com/javascripture/javascripture), pinned in each
seed file to source commit `7513c92038ac80da6e78850c50fcb0396a8b1898`.

`seed/web.sql` contains the World English Bible from eBible.org's `eng-web`
verse-per-line export, the edition that keeps the divine name as Yahweh. It
came from JavaScripture until that edition turned out to have Haggai 1 and 2
zipped word by word into Zechariah 1 and 2; ASV, ESV, and KJV are unaffected
there. The WEB is in the public domain.

CSB, NASB, NIV, and NLT are licensed translations generated for personal use with
[BibleTranslations](https://github.com/jadenzaleski/bible-translations), pinned
in each seed file to source commit `e175c8f32d8faaf1c8b760966eff1fcf5db2ea5a`.
Their text is sourced from BibleGateway and remains subject to each publisher's
license and BibleGateway's terms; do not redistribute it without permission.

To rebuild the BSB seed from a fresh `engbsb_vpl.txt` download:

```sh
node scripts/build-bible-seed.mjs bsb /path/to/engbsb_vpl.txt seed/bsb.sql https://ebible.org/Scriptures/engbsb_vpl.zip
```

To rebuild a JavaScripture edition from a local clone:

```sh
node scripts/build-javascripture-seed.mjs esv /path/to/javascripture/bibles/ESV.json seed/esv.sql
```

To rebuild a BibleTranslations edition after running its generator:

```sh
node scripts/build-bible-translations-seed.mjs csb /path/to/bible-translations/CSB/CSB_bible.json seed/csb.sql
```

ESV, CSB, NASB, and NIV chapter audio is stored in the private R2 audio bucket
and served through the Worker's same-origin range-aware route. The files were
sourced from the corresponding YouVersion audio editions. CSB 2 Chronicles 7
is unavailable in that edition and intentionally has no audio.

The recoverable BSB corpus transcode and promotion procedure is documented in
[`docs/bsb-audio-transcode.md`](docs/bsb-audio-transcode.md).

## Checking the seeds

A bad seed does not announce itself: a chapter can arrive with two books zipped
together, or with its closing verses missing, and still load into D1 without a
single SQL error. `npm run verify:seed` reads the files in `seed/` and compares
the editions against each other — canon and chapter structure, verse
continuity, chapter length, and the scrape artifacts that flattened HTML tables
leave behind. It runs as part of `npm run check` and before `db:seed:local`,
and it should pass before any remote seeding:

```sh
npm run verify:seed
npx wrangler d1 execute readthebible-db --remote --file=seed/web.sql
```

Genuine differences between editions are listed as expected outliers in
`scripts/verify-seed.mjs`, each with the reason it is not a defect. Anything
not on that list is treated as one.

`verify:seed` proves the files are right; `verify:seed:remote` proves a
database actually got them. It fingerprints every book in every edition —
verse count, text length, and how often a dozen common characters occur — and
compares that against the same figures read from `seed/`, which catches an
interrupted seed run, a stale edition, or a single recased word:

```sh
npm run verify:seed:remote     # production
npm run verify:seed:local      # local D1
```

The visual system is defined in `DESIGN.md` and adapted specifically for Ten
Lists.
