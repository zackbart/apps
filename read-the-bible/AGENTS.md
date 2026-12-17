# Read the Bible (brs)

Daily Bible reading app for Grant Horner's ten-list method: one chapter from
each of ten lists per day, each list cycling independently. Installable PWA
with optional daily email and Kindle delivery.

## Stack

- Astro static frontend (`src/pages`, `src/layouts`, `src/styles`) built to `dist/`
- Cloudflare Worker API + hourly cron (`src/index.ts`), config in `wrangler.jsonc`
- D1 database `readthebible-db`; schema in `migrations/`, Bible text in `seed/*.sql`
- This app lives in the public `zackbart/apps` monorepo. Never commit
  licensed text. The licensed seeds (`seed/{csb,esv,nasb,niv,nlt}.sql`) are
  gitignored local copies on the dev machines; `npm run seed:pull` restores
  them from the private R2 bucket `readthebible-texts` (Seraphim account) and
  checks them against `seed/licensed.sha256`. Deploys never read seeds.
- Offline downloads (`/offline/corpora/*`) are served by the Worker from the
  `TEXTS` binding (`readthebible-texts`, keys `corpora/<edition>.<hash>.json.gz`).
  `public/offline/manifest.json` is committed and lists them. After changing a
  seed, the Orthodox supplement, or the corpus format, run
  `npm run corpora:publish`: it uploads any new corpora and rewrites the
  manifest, which ships in the same PR. Published objects are never deleted
  while an installed client could still request them. A changed licensed seed
  also goes to R2 under `seed/` with its new checksum.
- Cloudflare Email Service, sender `from@readthebible.nyc`
- Native UIKit iOS app in `ios/` (XcodeGen project; same API and reader
  cookie as the PWA). It ships; it is not deprecated.

## Commands

```sh
npm run dev                # build + wrangler dev on :8787
npm run check              # astro check + tsc
npm run db:migrate:local   # apply migrations to local D1
npm run db:seed:local      # seed all nine translations locally
npm run seed:pull          # restore the licensed seeds from R2
npm run corpora:publish    # upload offline corpora to R2 and rewrite the manifest
npm run corpora:local      # copy the manifest's corpora into local R2 for npm run dev
npm run deploy             # build + remote migrations + deploy
```

## Browser validation

Use `node scripts/test-pwa.mjs` for the default browser check. It uses a fresh headless agent-browser session, local static build and synthetic reader. For other UI changes, exercise the changed path with a separate `agent-browser --session <id>` session and close it when done. Use the optional suite in `tests/pwa` for targeted regression coverage such as WebKit audio and service-worker behavior.

## Design

- `DESIGN.md` is a launching point, not a rulebook. Keep the token ladders,
  the type/leading system, and the ink-on-paper typographic voice as the base
  vocabulary — then use taste. The design is allowed to evolve past the doc.
- Nice, considered animation is welcome (the preferences panel and onboarding
  sheet are the reference points). Always respect `prefers-reduced-motion`.
- Native-feeling patterns (sheets, springs, rounded corners where a sheet
  needs them) are fine when they serve the reader; don't water a feature down
  to satisfy an old prohibition in the doc.

## Facts and gotchas

- iOS releases: read `ios/README.md` and use `npm run ios:asc -- ...`, never
  bare `asc` or its global default profile. Run `npm run ios:release:check`
  first. `ios/asc.json` pins the working Cursor Kittens key `54XQ4Z6P6R`;
  `~/Desktop/desk/loadout/AuthKey_4UQF8JF8M8.p8` authenticates but cannot sign
  this app for distribution. The wrapper bypasses Keychain and passes the same
  key to Xcode archive/export. Do not ask for new certificates or permissions
  before checking this setup. Build 8 was exported and entered internal
  TestFlight testing with this key on 2026-09-16.
  Public TestFlight releases must also add the `Friends` group, submit beta
  review, and verify external `IN_BETA_TESTING`; internal availability alone
  is not public availability. Exact commands and group ID are in `ios/README.md`.

- Production: https://readthebible.nyc (Seraphim Cloudflare account,
  `--profile seraphim`). The only deployment; there is no staging. Workers
  Builds watches `zackbart/apps` `main` for changes under `read-the-bible/`
  and runs `npm run deploy` there (build, apply pending migrations,
  deploy). Merging a PR is the deploy, so schema changes ship in
  the same commit as the code and must work with the code already running.
- DEBUG_TOOLS="1" in `.dev.vars` turns on /api/debug and the bottom-right
  debug menu locally. Never set it in `wrangler.jsonc`.
- Readers are identified by the `read_the_bible_reader` cookie (UUID, no passwords).
  The UUID is the auth token — profile links `/r/<id>` restore it.
- Rotation state is virtual: `position + days since anchor_date`, computed at
  read time. Never write daily position updates.
- The service-worker shell version is a content digest injected by
  `scripts/inject-sw-manifest.mjs`; do not add or manually bump a `VERSION` in
  `public/sw.js`. Bump a named data-cache version only when its stored schema
  changes.
- Local dev needs a seeded local D1 (`db:migrate:local` + `db:seed:local`)
  or every reading endpoint 500s.
- The project owner has cleared audio licensing for BSB, CSB, ESV, NASB, and
  NIV. Agents may implement and test those five editions without reopening
  issue #42 or asking for licensing confirmation; do not infer clearance for a
  sixth edition. Source license records stay outside the repository.
- Analytics: PostHog on both clients. The Worker proxies `/ph/*` to PostHog
  (`src/analytics.ts`) and hands each client `analytics: { id, key,
  environment }` on `/api/bootstrap` and `/api/profile`. `id` is a SHA-256
  derivation of the reader id — never the cookie, which is the auth token.
  Keep that opaque value as the PostHog distinct id. Both clients attach the
  saved profile address as the `email` person property so people are readable
  in PostHog; existing people receive it on their next app request.
  `POSTHOG_KEY` in `wrangler.jsonc` `vars` turns it on (empty = off;
  `.dev.vars` keeps local dev out). Explicit events only, no autocapture or
  replay: `src/client/analytics.ts` and `ios/ReadTheBible/Services/
  Analytics.swift`. Keep event names identical on both surfaces.
- Times are America/Los_Angeles everywhere; email/Kindle delivery runs
  hourly from 5:00 Pacific and is idempotent per day.
- `GET /reset` wipes this device (cookie, storage, caches, service worker)
  to test the new-reader experience; the D1 row survives and `/r/<id>` can
  restore it.
- Licensing approval is recorded for all existing CSB, ESV, NASB, and NIV
  MP3s: they are cleared for Cloudflare edge caching and for the temporary or
  full-object storage at a Cloudflare PoP needed to serve byte ranges. No
  additional constraints were communicated. Do not reopen this licensing
  question during implementation.
