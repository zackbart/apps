# Audio library

Chapter audio lives in the private `readthebible-audio` R2 bucket. The bucket
has no public `r2.dev` hostname. Browsers request same-origin Worker routes:

```text
/api/audio/<translation>/<USFM book code>/<zero-padded chapter>.mp3
bsb/GEN/001.mp3
esv/JHN/003.mp3
```

The Worker preserves byte ranges, content lengths, and ETags so the player can
seek without loading whole chapters. Preview and production share this one
immutable corpus rather than storing two copies.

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

## Licensed translations

Do not scrape Bible.com. Its terms prohibit automated access and copying, and a
private bucket does not change the source license. For ESV, use chapter MP3s
obtained under terms that permit this private use (for example, an authorized
Crossway delivery or written permission). Keep the original copyright and
license materials beside the local source archive; do not upload those files to
the repository.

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
