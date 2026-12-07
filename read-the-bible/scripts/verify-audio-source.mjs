// Audits our generated chapter URLs against OpenBible's published directory
// without downloading five gigabytes of audio or sending 1,189 HEAD requests.
import { bsbSourceUrl } from "../src/audio.ts";
import { HORNER_PLAN } from "../src/plan.ts";

const INDEX = "https://openbible.com/audio/souer/";
const response = await fetch(INDEX);
if (!response.ok) throw new Error(`Audio index returned ${response.status}`);

const index = await response.text();
const published = new Set([...index.matchAll(/href="(BSB_[^"]+\.mp3)"/g)].map((match) => match[1]));
const expected = new Set(HORNER_PLAN.tracks.flatMap((track) => track.entries.flatMap((entry) => entry.chapters)).map((chapter) => {
  const url = bsbSourceUrl(chapter.bookCode, chapter.chapter);
  if (!url) throw new Error(`No audio mapping for ${chapter.bookCode} ${chapter.chapter}`);
  return new URL(url).pathname.split("/").pop();
}));

const missing = [...expected].filter((file) => !published.has(file));
const unexpected = [...published].filter((file) => !expected.has(file));
if (missing.length || unexpected.length) {
  throw new Error(`Audio index mismatch: ${missing.length} missing, ${unexpected.length} unexpected\n${missing.slice(0, 10).join("\n")}`);
}

console.log(`OpenBible publishes all ${expected.size} expected BSB chapter files.`);
