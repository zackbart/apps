import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AUDIO_TRANSLATIONS, MISSING_AUDIO, audioObjectKey } from "../src/audio.ts";
import { HORNER_PLAN } from "../src/plan.ts";

const [, , translation, sourceArgument, ...flags] = process.argv;
const dryRun = flags.includes("--dry-run");
const concurrency = 2;
const bucket = "readthebible-audio";
const accountId = "ea1b650c245740ad1e2122b1941e616f";
const maxAttempts = 5;

if (!translation || !sourceArgument || flags.some((flag) => flag !== "--dry-run")) {
  console.error(`Usage: npm run upload:audio -- <${AUDIO_TRANSLATIONS.join("|")}> <chapter-directory> [--dry-run]`);
  process.exit(1);
}

const source = resolve(sourceArgument);
const chapters = [...new Map(HORNER_PLAN.tracks.flatMap((track) => track.entries.flatMap((entry) => entry.chapters))
  .map(({ bookCode, chapter }) => [`${bookCode}.${chapter}`, { bookCode, chapter }])).values()];

const files = await Promise.all(chapters.map(async ({ bookCode, chapter }) => {
  const key = audioObjectKey(translation, bookCode, chapter);
  if (!key) throw new Error(`Unsupported audio translation: ${translation}`);
  const file = resolve(source, bookCode, `${String(chapter).padStart(3, "0")}.mp3`);
  let details;
  try { details = await stat(file); } catch {
    if (MISSING_AUDIO.has(key)) return null;
    throw new Error(`Missing ${file}`);
  }
  if (!details.isFile() || details.size === 0) throw new Error(`Empty or invalid file: ${file}`);
  return { file, key, size: details.size };
})).then((entries) => entries.filter(Boolean));

const bytes = files.reduce((total, file) => total + file.size, 0);
console.log(`Validated ${files.length} ${translation.toUpperCase()} chapters (${(bytes / 1024 / 1024 / 1024).toFixed(2)} GiB).`);
if (dryRun) process.exit(0);

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const wrangler = resolve(projectRoot, "node_modules/.bin/wrangler");
let cursor = 0;
let completed = 0;

const uploadOnce = ({ file, key }) => new Promise((resolveUpload, rejectUpload) => {
  const child = spawn(wrangler, [
    "r2", "object", "put", `${bucket}/${key}`,
    "--file", file,
    "--content-type", "audio/mpeg",
    "--cache-control", "private, max-age=3600, stale-if-error=86400",
    "--remote",
    "--force",
  ], {
    cwd: projectRoot,
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: accountId },
    stdio: ["ignore", "ignore", "pipe"],
  });
  let error = "";
  child.stderr.on("data", (chunk) => { error += chunk; });
  child.on("error", rejectUpload);
  child.on("exit", (code) => code === 0 ? resolveUpload() : rejectUpload(new Error(`${key}: ${error.trim()}`)));
});

const upload = async (file) => {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await uploadOnce(file);
      return;
    } catch (error) {
      if (attempt === maxAttempts) throw error;
      const delay = 500 * (2 ** (attempt - 1));
      console.warn(`Retrying ${file.key} after attempt ${attempt}/${maxAttempts}.`);
      await new Promise((resolveDelay) => setTimeout(resolveDelay, delay));
    }
  }
};

const worker = async () => {
  while (cursor < files.length) {
    const file = files[cursor++];
    await upload(file);
    completed += 1;
    if (completed % 25 === 0 || completed === files.length) console.log(`Uploaded ${completed}/${files.length}`);
  }
};

await Promise.all(Array.from({ length: concurrency }, worker));
console.log(`Uploaded ${translation.toUpperCase()} audio to private R2 bucket ${bucket}.`);
