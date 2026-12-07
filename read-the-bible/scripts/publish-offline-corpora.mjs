import { loadOrthodoxSupplement } from "./orthodox-supplement.mjs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const BUCKET = "readthebible-texts";
const EDITIONS = ["asv", "bsb", "csb", "esv", "kjv", "nasb", "niv", "nlt", "web"];
const seedRoot = new URL("../seed/", import.meta.url);
const manifestPath = new URL("../public/offline/manifest.json", import.meta.url);
const tuple = /\('([^']+)','([^']+)',(\d+),(\d+),'((?:[^']|'')*)'\)(?:,|;)/g;

const seedFiles = (await readdir(seedRoot)).filter((name) => name.endsWith(".sql")).sort();
const missing = EDITIONS.filter((id) => !seedFiles.includes(`${id}.sql`));
if (missing.length) throw new Error(`Missing seed files for ${missing.join(", ")}. Run npm run seed:pull first.`);

const cf = (...args) => execFileSync("cf", ["--profile", "seraphim", "r2", "objects", ...args, "--bucket-name", BUCKET], {
  stdio: ["ignore", "pipe", "pipe"],
});
const published = new Set(JSON.parse(cf("list", "--prefix", "corpora/", "--per-page", "1000").toString()).map((object) => object.key));

const stagingRoot = fileURLToPath(new URL("../dist/", import.meta.url));
await mkdir(stagingRoot, { recursive: true });
const staging = await mkdtemp(join(stagingRoot, "corpora-staging-"));
let uploaded = 0;

const editions = [];
const supplement = await loadOrthodoxSupplement();
try {
  for (const file of seedFiles) {
    const translation = file.slice(0, -4);
    const source = await readFile(new URL(file, seedRoot), "utf8");
    const books = new Map();
    let match;
    let verseCount = 0;

    while ((match = tuple.exec(source))) {
      const [, rowTranslation, bookCode, chapterText, verseText, escapedText] = match;
      if (rowTranslation !== translation) {
        throw new Error(`${file} contains an unexpected ${rowTranslation} row`);
      }
      const chapter = Number(chapterText);
      const verse = Number(verseText);
      let chapters = books.get(bookCode);
      if (!chapters) books.set(bookCode, chapters = []);
      let verses = chapters[chapter - 1];
      if (!verses) chapters[chapter - 1] = verses = [];
      verses.push([verse, escapedText.replaceAll("''", "'")]);
      verseCount += 1;
    }

    let chapterCount = [...books.values()].reduce(
      (total, chapters) => total + chapters.filter(Boolean).length,
      0,
    );
    if (books.size !== 66 || chapterCount !== 1189 || verseCount < 30_000) {
      throw new Error(`${file} produced an incomplete corpus (${books.size} books, ${chapterCount} chapters, ${verseCount} verses)`);
    }

    // Bundle the supplement with each download so Orthodox readings are atomic
    // offline. Namespaced keys cannot collide with the selected translation.
    for (const [code, chapters] of Object.entries(supplement)) {
      books.set(code, chapters);
      chapterCount += chapters.length;
      verseCount += chapters.reduce((total, verses) => total + verses.length, 0);
    }

    const json = Buffer.from(JSON.stringify({ schema: 1, translation, books: Object.fromEntries(books) }));
    const compressed = gzipSync(json, { level: 9 });
    const hash = createHash("sha256").update(compressed).digest("hex");
    const name = `${translation}.${hash.slice(0, 16)}.json.gz`;
    const key = `corpora/${name}`;
    if (!published.has(key)) {
      const path = join(staging, name);
      await writeFile(path, compressed);
      cf("put", key, "--file", path, "--content-type", "application/gzip");
      uploaded += 1;
    }
    editions.push({
      id: translation,
      schema: 1,
      hash,
      url: `/offline/corpora/${name}`,
      compressedBytes: compressed.byteLength,
      expandedBytes: json.byteLength,
      books: books.size,
      chapters: chapterCount,
      verses: verseCount,
    });
  }
} finally {
  await rm(staging, { recursive: true, force: true });
}

const manifest = { schema: 1, editions };
await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Published ${editions.length} offline Bible corpora to R2 (${uploaded} uploaded) and wrote public/offline/manifest.json.`);
