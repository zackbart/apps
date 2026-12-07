import { spawn } from "node:child_process";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { audioObjectKey, bsbSourceUrl } from "../src/audio.ts";
import { HORNER_PLAN } from "../src/plan.ts";

const bucket = "readthebible-audio";
const concurrency = 12;
const attempts = 3;
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = resolve(projectRoot, "node_modules/.bin/wrangler");
const chapters = [...new Map(HORNER_PLAN.tracks.flatMap((track) => track.entries.flatMap((entry) => entry.chapters))
  .map(({ bookCode, chapter }) => [`${bookCode}.${chapter}`, { bookCode, chapter }])).values()];

const delay = (milliseconds) => new Promise((resolveDelay) => setTimeout(resolveDelay, milliseconds));

async function upload({ bookCode, chapter }) {
  const key = audioObjectKey("bsb", bookCode, chapter);
  const sourceUrl = bsbSourceUrl(bookCode, chapter);
  if (!key || !sourceUrl) throw new Error(`No BSB audio mapping for ${bookCode} ${chapter}`);

  const response = await fetch(sourceUrl, { redirect: "follow" });
  if (!response.ok || !response.body) throw new Error(`${key}: source returned ${response.status}`);
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("audio")) throw new Error(`${key}: unexpected content type ${contentType}`);

  const child = spawn(wrangler, [
    "r2", "object", "put", `${bucket}/${key}`,
    "--pipe",
    "--content-type", "audio/mpeg",
    "--cache-control", "private, max-age=31536000, immutable",
    "--remote",
    "--force",
  ], { cwd: projectRoot, stdio: ["pipe", "ignore", "pipe"] });
  let error = "";
  child.stderr.on("data", (chunk) => { error += chunk; });
  const exit = new Promise((resolveExit, rejectExit) => {
    child.on("error", rejectExit);
    child.on("exit", (code) => code === 0 ? resolveExit() : rejectExit(new Error(`${key}: ${error.trim()}`)));
  });

  let bytes = 0;
  const countBytes = new Transform({
    transform(chunk, _encoding, callback) {
      bytes += chunk.length;
      callback(null, chunk);
    },
  });
  try {
    await Promise.all([pipeline(Readable.fromWeb(response.body), countBytes, child.stdin), exit]);
  } catch (uploadError) {
    child.kill();
    throw uploadError;
  }
  return bytes;
}

async function uploadWithRetry(chapter) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await upload(chapter);
    } catch (error) {
      lastError = error;
      if (attempt < attempts) await delay(1_500 * attempt);
    }
  }
  throw lastError;
}

let cursor = 0;
let completed = 0;
let bytes = 0;
const startedAt = Date.now();

const worker = async () => {
  while (cursor < chapters.length) {
    const chapter = chapters[cursor++];
    const uploadedBytes = await uploadWithRetry(chapter);
    bytes += uploadedBytes;
    completed += 1;
    if (completed % 25 === 0 || completed === chapters.length) {
      const gibibytes = (bytes / 1024 / 1024 / 1024).toFixed(2);
      const minutes = ((Date.now() - startedAt) / 60_000).toFixed(1);
      console.log(`Uploaded ${completed}/${chapters.length} chapters (${gibibytes} GiB in ${minutes} min)`);
    }
  }
};

console.log(`Mirroring ${chapters.length} BSB chapters into private R2 bucket ${bucket} with ${concurrency} transfers.`);
await Promise.all(Array.from({ length: concurrency }, worker));
console.log(`Complete: ${completed} chapters, ${(bytes / 1024 / 1024 / 1024).toFixed(2)} GiB transferred.`);
