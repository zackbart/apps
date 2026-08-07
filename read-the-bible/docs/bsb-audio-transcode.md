# BSB audio transcode runbook

Issue #43 changes the bytes behind the existing `bsb/BOOK/NNN.mp3` keys. It
does not change those keys or `/api/audio/bsb/...` URLs, so saved playback
seconds remain meaningful. Stage and verify the transcode before replacing any
canonical R2 object.

## Canonical encoding, from the corpus

On 2026-08-06, the One&Many Cloudflare connector listed objects in the private
`readthebible-audio` bucket in account
`ea1b650c245740ad1e2122b1941e616f`. Prefix reads for `bsb/`, `csb/`, `esv/`,
`nasb/`, and `niv/` confirmed the key shape, `audio/mpeg` content type, and
current sizes. A fully paginated read found 1,189 unique BSB objects totaling
5,497,738,768 bytes; ESV, NASB, and NIV also have 1,189 objects, while CSB has
the one documented omission and totals 1,188. The authenticated, read-only
Wrangler audit used:

```sh
wrangler whoami
wrangler r2 bucket list
wrangler r2 object get readthebible-audio/bsb/GEN/001.mp3 --remote --file /tmp/bsb-GEN-001.mp3
wrangler r2 object get readthebible-audio/csb/GEN/001.mp3 --remote --file /tmp/csb-GEN-001.mp3
wrangler r2 object get readthebible-audio/esv/GEN/001.mp3 --remote --file /tmp/esv-GEN-001.mp3
wrangler r2 object get readthebible-audio/nasb/GEN/001.mp3 --remote --file /tmp/nasb-GEN-001.mp3
wrangler r2 object get readthebible-audio/niv/GEN/001.mp3 --remote --file /tmp/niv-GEN-001.mp3
ffprobe -v error -show_streams -show_format -of json /tmp/esv-GEN-001.mp3
ffprobe -v error -select_streams a:0 -read_intervals '%+#64' -show_packets \
  -show_entries packet=size -of csv=p=0 /tmp/esv-GEN-001.mp3
```

| Edition | Bytes | Duration | Sample rate | Channels | Stream bitrate |
| --- | ---: | ---: | ---: | ---: | ---: |
| BSB | 6,545,950 | 272.691202 s | 44,100 Hz | mono | 192,000 bps |
| CSB | 1,248,333 | 312.000000 s | 48,000 Hz | mono | 32,000 bps |
| ESV | 1,187,372 | 296.751021 s | 48,000 Hz | mono | 32,000 bps |
| NASB | 1,358,829 | 339.617958 s | 48,000 Hz | mono | 32,000 bps |
| NIV | 1,178,061 | 294.426125 s | 48,000 Hz | mono | 32,000 bps |

All four licensed samples are mono MP3 at 48 kHz and constant 32 kbps. Their
sampled MPEG frames are uniformly 96 bytes. They carry an MP3 Info/Xing header and
a Lavf encoder tag. Lavf versions differ between corpus generations, so the
manifest records that tag without requiring a particular version. Canonical
FFmpeg settings are:

```text
-map_metadata -1 -vn -map 0:a:0 -codec:a libmp3lame -b:a 32k
-ar 48000 -ac 1 -write_xing 1 -id3v2_version 4 -f mp3
```

The validator requires one MP3 stream, mono, 48 kHz, 32,000 bps, 96-byte
sampled frames, an Info/Xing seek header, ID3v2.4, successful full decode,
positive duration, and no more than 0.1 seconds duration difference from the
source. It also checks both ffprobe's container bitrate and the physical file
size, allowing at most 4,096 bytes beyond the 32 kbps duration payload. This
keeps accidental embedded artwork or large metadata out of the canonical
objects.

## Local source, stage, manifest, and checkpoint

Requirements: Node, FFmpeg/ffprobe, authenticated Wrangler, and at least 7 GB
free for the 5.5 GB original corpus plus the stage. Keep source and stage as
sibling directories. Put the acquisition manifest, output manifest, and output
checkpoint alongside those directories, never inside either one. Both scripts
refuse `/` or the home directory as source or stage, symlink roots, overlapping
roots, control files inside either audio tree, and control-file collisions.

Generate and inspect the exact plan:

```sh
npm run --silent transcode:audio:bsb -- --list > /tmp/bsb-expected.json
jq '.expectedObjects, .objects[0], .objects[-1]' /tmp/bsb-expected.json
```

It must contain exactly 1,189 unique `bsb/BOOK/NNN.mp3` keys. Acquire the
original objects into a durable source directory with the repository command:

```sh
export BSB_SOURCE_DIR=/Volumes/readthebible-audio/issue-43-source
export BSB_SOURCE_MANIFEST_FILE=/Volumes/readthebible-audio/issue-43-source-manifest.json

npm run acquire:audio:bsb -- \
  --source "$BSB_SOURCE_DIR" \
  --source-manifest "$BSB_SOURCE_MANIFEST_FILE" \
  --concurrency 2
```

The command derives every key internally from the same 1,189-key plan. It
invokes `wrangler r2 object get` with direct argv and no shell, downloads to an
adjacent `.downloading` file, hashes and flushes those temporary bytes, then
atomically renames and immediately atomically checkpoints
`key → relativePath/sha256/bytes`. Concurrency is limited to 1–8 (default 2),
and a failure stops new scheduling while allowing in-flight downloads and
checkpoint writes to drain.

Only a bound file whose current size and SHA-256 still match is reused. A bound
file that is missing or changed is a hard failure. An existing file with no
trusted binding—including a crash after rename but before checkpoint—is
reacquired. A crash after checkpoint resumes by verifying and reusing the
binding. Do not hand-edit the acquisition manifest.

Do not use `mirror:audio:bsb`: it writes directly to canonical remote keys.
After acquisition completes, make the downloaded source and its manifest
read-only and keep both through the rollback window.

Plan, transcode, then independently verify:

```sh
export BSB_STAGE_DIR=/Volumes/readthebible-audio/issue-43-stage
export BSB_MANIFEST_FILE=/Volumes/readthebible-audio/issue-43-manifest.json
export BSB_CHECKPOINT_FILE=/Volumes/readthebible-audio/issue-43-checkpoint.json

npm run transcode:audio:bsb -- \
  --source "$BSB_SOURCE_DIR" --source-manifest "$BSB_SOURCE_MANIFEST_FILE" \
  --stage "$BSB_STAGE_DIR" \
  --manifest "$BSB_MANIFEST_FILE" --checkpoint "$BSB_CHECKPOINT_FILE" --dry-run

npm run transcode:audio:bsb -- \
  --source "$BSB_SOURCE_DIR" --source-manifest "$BSB_SOURCE_MANIFEST_FILE" \
  --stage "$BSB_STAGE_DIR" \
  --manifest "$BSB_MANIFEST_FILE" --checkpoint "$BSB_CHECKPOINT_FILE" \
  --concurrency 2

npm run transcode:audio:bsb -- \
  --source "$BSB_SOURCE_DIR" --source-manifest "$BSB_SOURCE_MANIFEST_FILE" \
  --stage "$BSB_STAGE_DIR" \
  --manifest "$BSB_MANIFEST_FILE" --checkpoint "$BSB_CHECKPOINT_FILE" \
  --verify-only --concurrency 4

jq '{complete, valid, expectedObjects, summary, unexpectedFiles}' "$BSB_MANIFEST_FILE"
```

Before touching the stage—even in fixture or dry-run mode—the workflow requires
a complete acquisition manifest with exactly the expected keys and rehashes all
1,189 source files against it. It checks each source binding again immediately
before output processing and before a transcoded temporary file is promoted.
Missing, extra, duplicate, changed, or wrong-key bindings are hard failures;
equal-duration source swaps are not accepted.

Each output is written as an adjacent `.transcoding` file, fully decoded and
validated, then atomically renamed. Immediately afterward, the separate durable
output checkpoint binds that key to both the trusted source and output SHA-256.
A rerun only reuses an output when both hashes still match its binding;
verify-only enforces the same rule. If a run stops before a rename, its
`.transcoding` file is discarded. If it stops after the rename but before the
output binding is durable, that unbound output is transcoded again. Bound
completed outputs retain their modification times.

Checkpoint and manifest writes use unique temporary names, flush before their
atomic rename, and remove stale crash temps. Run only one workflow process for
a given checkpoint at a time. Only the audio scratch path derived from an
expected key can be removed; any other staged file is a hard failure. Keep the
checkpoint with the manifest through verification and promotion. The manifest
contains source/output SHA-256, sizes, durations, codec/container parameters,
seek and ID3 metadata, encoder tag, status, and duration delta for every key.

## Remote staging and preview gate

Remote writes require an orchestrator-reviewed run ID and command transcript.
Use a unique prefix such as `issue-43/<run-id>/bsb/`; never upload directly
over `bsb/` for preview rehearsal.

1. Upload the 1,189 verified files under that prefix with `Content-Type:
   audio/mpeg` and `Cache-Control: private, no-store`.
2. List the prefix through One&Many. Compare all keys to the manifest and fail
   on any missing or extra object.
3. Download every staged object, compare SHA-256 to the manifest, and run the
   same verify-only workflow against that download.
4. Coordinate with #44 to point only the preview Worker at the staged prefix.
   Preview and production currently share this bucket and the Worker reads
   canonical keys, so preview-first validation needs explicit routing.
5. On preview, play and seek `GEN/001`, a short one-chapter book, `PSA/119`,
   an OT boundary, and `REV/022`. Save a resume second before switching preview
   to staged bytes and confirm playback resumes at that second.

Do not promote unless remote manifest comparison, full remote decode, and all
preview checks pass.

## Backup, promotion, cache coordination, and rollback

The untouched local source plus its completed acquisition manifest is the
minimum recovery copy. Before promotion, also copy canonical `bsb/` to a dated,
write-once R2 backup prefix and prove it contains exactly the 1,189 source
hashes. Never use a broad bucket delete or a recursive target assembled from
an unvalidated environment variable.

Promotion replaces each canonical key from the verified stage, retaining
`Content-Type: audio/mpeg`. Use the short cache policy agreed in #44 during
verification. Apply a long immutable policy only after all new objects and
caches are verified. Record counts, bytes, hashes, timestamps, and exact
commands before and after replacement.

Current BSB metadata already advertises `private, max-age=31536000,
immutable`. An edge purge cannot evict an immutable response from a browser's
HTTP cache. #44 must provide that browser-cache transition while preserving
the stable resume key. The service worker does not cache `/api/audio/`, so a
shell digest change alone is not a substitute.

Rollback replays the verified backup to canonical `bsb/`, restores the old
cache policy, purges the same edge URLs, and repeats remote hash/decode and
representative playback checks. Keep backup and transcode manifests until the
rollback window is formally closed.
