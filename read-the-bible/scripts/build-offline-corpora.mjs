import { loadOrthodoxSupplement } from "./orthodox-supplement.mjs";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";

const seedRoot = new URL("../seed/", import.meta.url);
const outputRoot = new URL("../dist/offline/", import.meta.url);
const corpusRoot = new URL("corpora/", outputRoot);
const tuple = /\('([^']+)','([^']+)',(\d+),(\d+),'((?:[^']|'')*)'\)(?:,|;)/g;

await mkdir(corpusRoot, { recursive: true });

const editions = [];
const supplement = await loadOrthodoxSupplement();
for (const file of (await readdir(seedRoot)).filter((name) => name.endsWith(".sql")).sort()) {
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
  await writeFile(new URL(name, corpusRoot), compressed);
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

const manifest = { schema: 1, editions };
await writeFile(new URL("manifest.json", outputRoot), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Built ${editions.length} offline Bible corpora (${editions.reduce((sum, edition) => sum + edition.compressedBytes, 0)} compressed bytes).`);
