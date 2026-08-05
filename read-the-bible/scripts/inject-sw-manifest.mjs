import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";

const dist = new URL("../dist/", import.meta.url);
const astro = new URL("_astro/", dist);
const serviceWorker = new URL("sw.js", dist);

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
const version = createHash("sha256");
for (const url of urls) {
  const relative = url === "/" ? "index.html"
    : ["/about", "/preferences"].includes(url) ? `${url.slice(1)}.html`
      : url.slice(1);
  const info = await stat(new URL(relative, dist));
  if (!info.isFile()) throw new Error(`Precache entry is not a file: ${url}`);
  version.update(url);
  version.update(await readFile(new URL(relative, dist)));
}

const source = await readFile(serviceWorker, "utf8");
const marker = "/* __PRECACHE_MANIFEST__ */";
const markerAt = source.indexOf(marker);
if (markerAt < 0) throw new Error("Service-worker precache marker is missing");
const arrayStart = source.indexOf("[", markerAt + marker.length);
const arrayEnd = source.indexOf("];", arrayStart);
if (arrayStart < 0 || arrayEnd < 0) throw new Error("Service-worker precache array is malformed");

const manifest = JSON.stringify(urls, null, 2);
const shellVersion = version.digest("hex").slice(0, 16);
const withManifest = `${source.slice(0, arrayStart)}${manifest}${source.slice(arrayEnd + 1)}`;
const output = withManifest.replace("__SHELL_VERSION__", shellVersion);
if (output === withManifest) throw new Error("Service-worker shell version token is missing");
await writeFile(serviceWorker, output);

console.log(`Injected ${urls.length} files into service-worker shell ${shellVersion}.`);
