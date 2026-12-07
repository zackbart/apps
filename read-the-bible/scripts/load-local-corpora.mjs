import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const BUCKET = "readthebible-texts";
const manifest = JSON.parse(await readFile(new URL("../public/offline/manifest.json", import.meta.url), "utf8"));
const stagingRoot = fileURLToPath(new URL("../dist/", import.meta.url));
await mkdir(stagingRoot, { recursive: true });
const staging = await mkdtemp(join(stagingRoot, "corpora-local-"));

try {
  for (const { url } of manifest.editions) {
    const name = url.split("/").pop();
    const key = `corpora/${name}`;
    const body = execFileSync("cf", ["--profile", "seraphim", "r2", "objects", "get", key, "--bucket-name", BUCKET], {
      maxBuffer: 64 * 1024 * 1024,
    });
    const path = join(staging, name);
    await writeFile(path, body);
    execFileSync("npx", ["wrangler", "r2", "object", "put", `${BUCKET}/${key}`, "--local", "--file", path, "--content-type", "application/gzip"], {
      stdio: ["ignore", "ignore", "inherit"],
    });
  }
} finally {
  await rm(staging, { recursive: true, force: true });
}

console.log(`Loaded ${manifest.editions.length} offline corpora into local R2.`);
