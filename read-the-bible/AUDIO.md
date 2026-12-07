# Audio library

Chapter audio lives in the private `readthebible-audio` R2 bucket. The bucket
has no public `r2.dev` hostname. Browsers request same-origin Worker routes:

```text
/api/audio/2026-08-32k-canonical/<translation>/<USFM book code>/<zero-padded chapter>.mp3
bsb/GEN/001.mp3
esv/JHN/003.mp3
```

`2026-08-32k-canonical` is the one hardcoded public identity for the current
corpus. Its canonical suffix separates the promoted corpus from the temporary
preview-staging cache namespace even if a provider purge leaves a stale edge
shard. It changes only when canonical audio bytes change; arbitrary versions
and all query strings return an uncacheable 404 before R2. The original
unversioned route remains readable for already-installed clients, and the
immediately previous `2026-08-32k` preview namespace remains a bounded alias
while its installed shells update. API payloads keep the unversioned route in
the compatibility `url` field and put the current playback path in
`assetUrl`; new shells derive that current path from the stable object identity
even when a device snapshot contains an older URL. Old cached shells keep their
raw or immediately previous versioned path. This bounds the transition to three
accepted cache keys per chapter while bypassing stale edge or browser entries.

Device resume positions use the stable R2 identity
`<translation>/<book>/<chapter>.mp3`, not the public URL. The player migrates
the original URL-keyed localStorage entries in place, preserving progress
across this corpus-path change while keeping editions and chapters isolated.

## Near-end preload

During active playback, the player makes at most one normal full-object fetch
for the next supported chapter in today's sequence after the current chapter
crosses 20 seconds remaining. It uses that chapter's current versioned
`assetUrl`; its one-attempt key uses the stable R2 identities of the current
and next chapters. Resume persistence remains completely separate.

The preload does not run before play, offline, with Save-Data enabled, or when
there is no later supported chapter. Pausing, seeking back out of the near-end
window, changing chapter or edition, and unloading abort an in-flight request.
Failures are intentionally silent so the media element's normal load remains
the fallback. Preview's Debug panel shows the latest gate or result reason.

The response body is deliberately consumed so the complete object reaches the
edge and has the best opportunity to enter the browser HTTP cache. Chromium
commonly lets the following media request reuse that response, but iOS
Safari/WebKit does not promise that Fetch and the media stack share a cache.
The portable guarantee is therefore a warmed Cloudflare edge, not a browser
cache hit or offline playback.

The Worker preserves byte ranges, content lengths, and ETags so the player can
seek without loading whole chapters. Preview and production share this one
immutable corpus rather than storing two copies.

## Licensing status

The project owner has explicitly cleared BSB, CSB, ESV, NASB, and NIV for this
app. Those are the complete audio and public-edge-cache allowlist. Agents may
implement and test those five editions without reopening issue #42 or asking
for another licensing confirmation. This is an operational record of the
owner's decision, not a replacement for the source license materials, which
remain outside the repository. A new edition still requires an explicit
review before it can join the allowlist.

## Edge caching and byte ranges

`wrangler.jsonc` enables Workers Caching in front of both Worker environments.
On an edge miss, Cloudflare is expected to remove `Range` before the Worker,
stream the complete R2 object from the Worker's cacheable `200`, store it, and
synthesize the requested `206` without delaying its first bytes for a second
R2 read. Warm ranges should be synthesized from that complete edge object and
should not invoke the Worker or R2. Local Miniflare does not emulate this edge
layer; when it passes `Range` through, the route streams R2's `206` directly as
a safe, non-buffering fallback.

Successful audio responses currently use this transition policy on both the
current corpus path and the compatibility path:

```text
Cache-Control: public, max-age=0, must-revalidate, s-maxage=86400
CDN-Cache-Control: public, max-age=86400
Cache-Tag: audio,audio-<edition>
```

The shared edge may retain the complete object for one day, while a browser
must revalidate. The versioned path removes the stale immutable-browser-cache
hazard while the replacement is rolled out, but deliberately does not make a
deployment ordering mistake permanent. Do **not** add a long browser TTL or
`immutable` yet. The safe sequence is:

1. Prove this transition policy on preview.
2. Promote the verified #43 BSB objects.
3. Purge the `audio-bsb` cache tag across every PoP.
4. Verify representative BSB ETags and bytes through preview again.
5. Only then make a separate reviewed change to long immutable browser caching
   for the hardcoded corpus path.

Any later byte-changing encode must use a new hardcoded versioned public path
(and a new object key too if the storage workflow requires it) or an explicit
global cache purge before long browser TTLs are introduced. A first request in
each new PoP remains an accepted cache miss.

### Preview verification

After an approved preview deployment, run the probe from one stable network:

```sh
AUDIO_CACHE_IS_CLEAN=1 \
  npm run verify:audio:edge -- https://preview.readthebible.nyc
```

Run this only against the clean cache created by a newly deployed Worker
version (the default version-isolated configuration), or after an explicitly
approved audio-tag purge. `AUDIO_CACHE_IS_CLEAN=1` records that operator
precondition; the script cannot clean or prove an unseen PoP by itself. Audio
URLs reject query strings and unknown corpus versions so clients cannot create
unbounded cold cache keys.

The probe verifies a canonical-URL cold `MISS`, then checks warm `HIT` behavior
for `bytes=0-1`, full playback, overlapping, suffix, open-ended, mid-file and
unsatisfiable ranges, plus HEAD and ETag validation. It consumes every response
body and separately records headers, first-body-byte, and completion times.
The two-byte client response cannot itself prove when Cloudflare finishes the
full origin fill; the subsequent same-PoP `HIT`, lack of a Worker trace, and R2
operation count are the required proof. A client can alternate between nearby
PoPs even on one network, so the probe retains all intervening completed
requests and accepts each warm shape only when it hits the exact cold PoP.

To also prove personalized endpoints remain uncacheable, use existing preview
readers rather than creating test readers. Two identities exercise cross-reader
isolation; when only one is available, the script still sends every request
twice and reports the missing cross-reader check:

```sh
READER_COOKIE='read_the_bible_reader=<preview-reader-id>' \
READER_COOKIE_2='read_the_bible_reader=<second-preview-reader-id>' \
  AUDIO_CACHE_IS_CLEAN=1 \
  npm run verify:audio:edge -- https://preview.readthebible.nyc
```

Each variable must contain exactly `read_the_bible_reader=<UUID>`—not a bare
UUID, a `Cookie:` prefix, cookie attributes, or additional cookies.
`READER_COOKIE_2` is accepted only with `READER_COOKIE`, and the two UUIDs must
be distinct. The verifier validates all supplied identities before making its
first request, so malformed cookie input cannot create a new preview reader.

The personalized pass requires `Cf-Cache-Status: BYPASS` twice per reader for
bootstrap, readings, profile, email preview, and Kindle preview. A first
`MISS` is not sufficient evidence: an accidentally cacheable response could
be stored by that request.

Record R2 Class B operation counts immediately before and after the run in the
Cloudflare R2 metrics dashboard (allow for metrics delay). The expected shape
is one origin read for each edition/PoP cold pair and no additional reads for
that PoP's warm probes. Preserve the script's JSON output with the before/after
counts and a Worker trace for one cold request and one warm request per edition
in the issue. Compare cold and warm TTFB only within the same PoP. Warm requests
should have materially lower TTFB and no Worker trace. Also complete the
media-player pass in Playwright WebKit and on an iOS Safari device: first play,
seek, pause/resume, and chapter transition.

## BSB

The Berean Standard Audio Bible read by Bob Souer is CC0. Until a chapter is
present in R2, run the idempotent migration below. It streams each source file
directly into Wrangler rather than keeping a second five-gigabyte local copy,
uses twelve concurrent transfers, and retries transient failures three times.

```sh
npm run mirror:audio:bsb
```

After migration, the application serves BSB exclusively from the private
bucket. A missing object returns 404 rather than contacting a third party at
request time.

### Compact-corpus preview gate

The verified 32 kbps corpus is staged under the unique R2 prefix
`issue-43/20260807-32k/bsb/`. The public audio path does not expose or change
with this storage switch. Production omits `BSB_AUDIO_R2_PREFIX` and therefore
continues to resolve `bsb/GEN/001.mp3` to that exact canonical key. Only
`env.preview.vars` sets the staged prefix, and the Worker applies it only to
BSB. CSB, ESV, NASB, and NIV always use their canonical keys.

Before switching preview, re-run the local provenance/codec verification
against the same stage directory and manifest that supplied the R2 prefix:

```sh
BSB_SOURCE_DIR=/absolute/path/to/original-bsb
BSB_SOURCE_MANIFEST=/absolute/path/to/acquisition-manifest.json
BSB_STAGE_DIR=/absolute/path/to/verified-32k-stage
BSB_STAGE_MANIFEST=/absolute/path/to/verified-32k-stage.manifest.json

npm run transcode:audio:bsb -- \
  --source "$BSB_SOURCE_DIR" \
  --source-manifest "$BSB_SOURCE_MANIFEST" \
  --stage "$BSB_STAGE_DIR" \
  --manifest "$BSB_STAGE_MANIFEST" \
  --verify-only
```

The manifest must report `complete: true`, `valid: true`, exactly 1,189
objects, no unexpected files, and the reviewed canonical codec parameters.
Before changing or deploying the preview var, use the OneMany Cloudflare
connector's read-only R2 inventory operation against `readthebible-audio` and
the exact prefix `issue-43/20260807-32k/bsb/`. Paginate through the complete
result and preserve its machine-readable key/size/checksum output. Compare it
to the output manifest and attach the comparison to #43; it must prove:

- exactly 1,189 remote objects and no truncated inventory page;
- every remote key equals the staged prefix plus one manifest key with its
  leading `bsb/` removed, with no missing or unexpected keys;
- every remote byte size equals that manifest entry's `output.bytes`; and
- every available remote checksum equals the corresponding manifest output
  checksum (record explicitly when R2 exposes no comparable checksum).

Do not switch preview on a sampled check, mutable prefix, partial inventory,
or size/key mismatch. Representative playback below complements this complete
inventory gate; it does not replace it.

The preview switch is the checked-in line below in `wrangler.jsonc`:

```json
"BSB_AUDIO_R2_PREFIX": "issue-43/20260807-32k/bsb/"
```

Build and inspect the preview-shaped Worker without touching remote state:

```sh
npm run build
npx wrangler deploy --dry-run --env preview
npx wrangler deploy --dry-run --env=''
```

The preview dry run must list `BSB_AUDIO_R2_PREFIX`; the top-level production
dry run must not list it.

After the reviewed commit reaches `preview` and its normal Workers Build has
finished, verify the active source before playback:

```sh
curl -fsS https://preview.readthebible.nyc/api/debug/info | jq '.audioCorpus'
curl -fsSI \
  https://preview.readthebible.nyc/api/audio/2026-08-32k-canonical/bsb/GEN/001.mp3 \
  | grep -i '^x-audio-corpus-source:'
curl -fsSI \
  https://preview.readthebible.nyc/api/audio/2026-08-32k-canonical/esv/GEN/001.mp3 \
  | grep -i '^x-audio-corpus-source:'
```

The debug response must be
`{"bsb":"staged","id":"issue-43-20260807-32k"}`. BSB responses must
carry `X-Audio-Corpus-Source: staged:issue-43-20260807-32k`; licensed-edition
responses must say `canonical`. This label is derived from the validated,
checked-in namespace and discloses no bucket name, account identifier, or
credentials. Then run the edge verifier and the representative playback/seek
matrix described above.

Rollback does not move or delete R2 objects. Remove only
`BSB_AUDIO_R2_PREFIX` from `env.preview.vars`, review that diff, and let the
normal preview build deploy it. The debug response and BSB header must return
to `canonical`, which means preview again reads the original `bsb/...` keys.
Never add this var to top-level production `vars`.

After preview evidence is accepted, promote from the retained verified local
stage to the canonical keys with the existing uploader:

```sh
npm run upload:audio -- bsb "$BSB_STAGE_DIR" --dry-run
npm run upload:audio -- bsb "$BSB_STAGE_DIR"
```

Keep the original corpus, verified stage, source manifest, output manifest,
and checkpoint until canonical playback and cache invalidation are complete.
If canonical promotion must be recovered, re-upload the retained original
corpus to `bsb/...`; changing the preview prefix is not a production rollback.

## Licensed translations

Do not scrape Bible.com. The five-edition clearance above applies to the audio
already acquired for this project; it does not authorize a new scrape or a new
edition. Keep the original copyright and license materials beside the local
source archive; do not upload those files to the repository.

Arrange an authorized chapter set like this:

```text
<source>/GEN/001.mp3
<source>/GEN/002.mp3
...
<source>/REV/022.mp3
```

Validate all 1,189 chapter files without uploading:

```sh
npm run upload:audio -- esv /absolute/path/to/source --dry-run
```

Upload with four concurrent Wrangler transfers:

```sh
npm run upload:audio -- esv /absolute/path/to/source
```

The application should expose a translation's audio metadata only after its
complete corpus has validated and uploaded. Missing licensed objects return 404
and never fall back to a third party.
