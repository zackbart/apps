import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { releaseVersion } from "./release-version.mjs";

const dist = new URL("../dist/", import.meta.url);
const astro = new URL("_astro/", dist);
const serviceWorker = new URL("sw.js", dist);
const sourceRoot = new URL("../src/", import.meta.url);

const emitted = await readdir(astro);
const assets = emitted.filter((file) =>
  file.endsWith(".js")
  || file.endsWith(".css")
  || /-latin-(?:wght-)?(?:normal|400-normal|700-normal)\..+\.woff2$/.test(file),
).map((file) => `/_astro/${file}`);

const urls = [...new Set([
  "/", "/about", "/preferences", "/manifest.webmanifest", "/favicon.svg",
  "/icons/icon-192.png", "/icons/icon-monochrome-512.png",
  ...assets,
])].sort();

// Fail the build rather than install a shell whose declared resources do not
// exist. Route URLs map to Astro's file-format output.
const releaseEntries = [];
for (const url of urls) {
  const relative = url === "/" ? "index.html"
    : ["/about", "/preferences"].includes(url) ? `${url.slice(1)}.html`
      : url.slice(1);
  const info = await stat(new URL(relative, dist));
  if (!info.isFile()) throw new Error(`Precache entry is not a file: ${url}`);
  releaseEntries.push({ url, contents: await readFile(new URL(relative, dist)) });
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
const marker = "/* __PRECACHE_MANIFEST__ */";
const markerAt = source.indexOf(marker);
if (markerAt < 0) throw new Error("Service-worker precache marker is missing");
const arrayStart = source.indexOf("[", markerAt + marker.length);
const arrayEnd = source.indexOf("];", arrayStart);
if (arrayStart < 0 || arrayEnd < 0) throw new Error("Service-worker precache array is malformed");

const manifest = JSON.stringify(urls, null, 2);
const shellVersion = releaseVersion(releaseEntries);
const withManifest = `${source.slice(0, arrayStart)}${manifest}${source.slice(arrayEnd + 1)}`;
const output = withManifest.replace("__SHELL_VERSION__", shellVersion);
if (output === withManifest) throw new Error("Service-worker shell version token is missing");
await writeFile(serviceWorker, output);

// Astro emits the same placeholder on every BaseLayout page. Replacing it
// after hashing avoids a recursive digest while still making the id depend on
// every normalized shell byte. Telemetry can now group any rendering, HTML,
// CSS, client, or service-worker release under the same build-wide value.
const buildToken = "__RTB_BUILD_VERSION__";
let injectedPages = 0;
for (const file of (await readdir(dist)).filter((name) => name.endsWith(".html"))) {
  const page = new URL(file, dist);
  const html = await readFile(page, "utf8");
  if (!html.includes(buildToken)) continue;
  await writeFile(page, html.replaceAll(buildToken, shellVersion));
  injectedPages += 1;
}
if (injectedPages === 0) throw new Error("No page carried the app build placeholder");

console.log(`Injected ${urls.length} files into service-worker shell ${shellVersion} and ${injectedPages} pages.`);
