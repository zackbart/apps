import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { releaseVersion } from "./release-version.mjs";

const dist = new URL("../dist/", import.meta.url);
const astro = new URL("_astro/", dist);
const serviceWorker = new URL("sw.js", dist);
const sourceRoot = new URL("../src/", import.meta.url);
const audioSource = new URL("audio.ts", sourceRoot);

const emitted = await readdir(astro);
// The analytics SDK is loaded on demand after the reading is up, and only
// when a key has arrived, so it stays out of the precached shell; the runtime
// cache keeps it once fetched.
const onDemand = (file) => file.startsWith("posthog.");
const assets = emitted
  .filter((file) => (file.endsWith(".js") || file.endsWith(".css")) && !onDemand(file))
  .map((file) => `/_astro/${file}`);
const fonts = emitted
  .filter((file) => file.endsWith(".woff2"))
  .map((file) => `/_astro/${file}`)
  .sort();

// These two faces are used before a reader makes any preference choice:
// Lexend for the application UI and Crimson Pro for default Scripture text.
const coreFontPrefixes = [
  "/_astro/crimson-pro-latin-wght-normal.",
  "/_astro/lexend-latin-wght-normal.",
];
const coreFonts = coreFontPrefixes.map((prefix) => {
  const matches = fonts.filter((url) => url.startsWith(prefix));
  if (matches.length !== 1) {
    throw new Error(`Expected exactly one core font matching ${prefix}, found ${matches.length}`);
  }
  return matches[0];
}).sort();

const shellPageUrls = ["/", "/about", "/preferences"];
const shellUrls = [...new Set([
  ...shellPageUrls, "/manifest.webmanifest", "/favicon.svg",
  "/icons/icon-192.png", "/icons/icon-monochrome-512.png",
  ...assets,
])].sort();

// Fail the build rather than install a shell whose declared resources do not
// exist. Route URLs map to Astro's file-format output.
const releaseEntries = [];
const fileForUrl = (url) => url === "/" ? "index.html"
  : shellPageUrls.includes(url) ? `${url.slice(1)}.html`
    : url.slice(1);

let shellBytes = 0;
for (const url of shellUrls) {
  const relative = fileForUrl(url);
  const info = await stat(new URL(relative, dist));
  if (!info.isFile()) throw new Error(`Precache entry is not a file: ${url}`);
  shellBytes += info.size;
  releaseEntries.push({ url, contents: await readFile(new URL(relative, dist)) });
}
let coreFontBytes = 0;
for (const url of fonts) {
  const file = new URL(fileForUrl(url), dist);
  const info = await stat(file);
  if (!info.isFile()) throw new Error(`Font manifest entry is not a file: ${url}`);
  if (coreFonts.includes(url)) coreFontBytes += info.size;
  releaseEntries.push({ url, contents: await readFile(file) });
}

// The Worker is deployed beside the static shell but is not one of its
// precached files. Include all application source so server/bootstrap-only
// releases receive a new id too; otherwise performance changes could be
// grouped under an older client chunk hash.
const addSourceEntries = async (directory, prefix) => {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
    const name = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) await addSourceEntries(url, name);
    else if (entry.isFile()) releaseEntries.push({ url: name, contents: await readFile(url) });
  }
};
await addSourceEntries(sourceRoot, "source");
releaseEntries.push({ url: "source/public/sw.js", contents: await readFile(serviceWorker) });

const source = await readFile(serviceWorker, "utf8");
const audioSourceText = await readFile(audioSource, "utf8");
const audioVersion = audioSourceText.match(/export const AUDIO_ASSET_VERSION = "([^"]+)";/)?.[1];
if (!audioVersion) throw new Error("AUDIO_ASSET_VERSION is missing from src/audio.ts");
const injectArray = (input, marker, urls) => {
  const markerAt = input.indexOf(marker);
  if (markerAt < 0) throw new Error(`Service-worker marker is missing: ${marker}`);
  const arrayStart = input.indexOf("[", markerAt + marker.length);
  const arrayEnd = input.indexOf("];", arrayStart);
  if (arrayStart < 0 || arrayEnd < 0) throw new Error(`Service-worker array is malformed: ${marker}`);
  return `${input.slice(0, arrayStart)}${JSON.stringify(urls, null, 2)}${input.slice(arrayEnd + 1)}`;
};

const shellVersion = releaseVersion(releaseEntries);
let withManifest = injectArray(source, "/* __PRECACHE_MANIFEST__ */", shellUrls);
withManifest = injectArray(withManifest, "/* __CORE_FONT_MANIFEST__ */", coreFonts);
withManifest = injectArray(withManifest, "/* __FONT_MANIFEST__ */", fonts);
if (!withManifest.includes("__SHELL_VERSION__")) throw new Error("Service-worker shell version token is missing");
if (!withManifest.includes("__AUDIO_ASSET_VERSION__")) throw new Error("Service-worker audio version token is missing");
const output = withManifest
  .replace("__SHELL_VERSION__", shellVersion)
  .replace("__AUDIO_ASSET_VERSION__", audioVersion);
if (output.includes("__SHELL_VERSION__") || output.includes("__AUDIO_ASSET_VERSION__")) {
  throw new Error("Service-worker build tokens were not fully replaced");
}
await writeFile(serviceWorker, output);

// Astro emits the same placeholder on every BaseLayout page. Replacing it
// after hashing avoids a recursive digest while still making the id depend on
// every normalized shell byte. Telemetry can now group any rendering, HTML,
// CSS, client, or service-worker release under the same build-wide value.
const buildToken = "__RTB_BUILD_VERSION__";
let injectedPages = 0;
const stampedShellPages = new Set();
for (const file of (await readdir(dist)).filter((name) => name.endsWith(".html"))) {
  const page = new URL(file, dist);
  const html = await readFile(page, "utf8");
  if (!html.includes(buildToken)) continue;
  await writeFile(page, html.replaceAll(buildToken, shellVersion));
  injectedPages += 1;
  const shellPage = shellPageUrls.find((url) => fileForUrl(url) === file);
  if (shellPage) stampedShellPages.add(shellPage);
}
if (injectedPages === 0) throw new Error("No page carried the app build placeholder");
const unstampedShellPages = shellPageUrls.filter((url) => !stampedShellPages.has(url));
if (unstampedShellPages.length > 0) {
  throw new Error(`Shell pages missing the app build placeholder: ${unstampedShellPages.join(", ")}`);
}

const kib = (bytes) => `${(bytes / 1024).toFixed(1)} KiB`;
console.log(
  `Injected shell ${shellVersion}: ${shellUrls.length} files (${kib(shellBytes)}); `
  + `${coreFonts.length}/${fonts.length} fonts precached (${kib(coreFontBytes)} core); `
  + `${injectedPages} pages stamped.`,
);
