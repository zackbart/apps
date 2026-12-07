import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

const BUCKET = "readthebible-texts";
const seedDir = new URL("../seed/", import.meta.url);
const inCi = Boolean(process.env.WORKERS_CI || process.env.CLOUDFLARE_API_TOKEN);

const sha256 = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");

const expected = readFileSync(new URL("licensed.sha256", seedDir), "utf8")
  .trim()
  .split("\n")
  .map((line) => line.trim().split(/\s+/))
  .map(([hash, file]) => ({ hash, file }));

function download(key, destination) {
  if (inCi) {
    execFileSync("npx", ["wrangler", "r2", "object", "get", `${BUCKET}/${key}`, "--remote", "--file", destination], {
      stdio: ["ignore", "ignore", "inherit"],
    });
    return;
  }
  const body = execFileSync("cf", ["--profile", "seraphim", "r2", "objects", "get", key, "--bucket-name", BUCKET], {
    maxBuffer: 64 * 1024 * 1024,
  });
  writeFileSync(destination, body);
}

let pulled = 0;
for (const { hash, file } of expected) {
  const target = new URL(file, seedDir).pathname;
  if (existsSync(target) && sha256(target) === hash) continue;

  const partial = `${target}.partial`;
  try {
    download(`seed/${file}`, partial);
  } catch (error) {
    rmSync(partial, { force: true });
    throw new Error(
      `Could not download ${file} from R2 bucket ${BUCKET}. ` +
        (inCi ? "Check the Workers Builds API token's R2 access." : "Check `cf --profile seraphim auth whoami`."),
      { cause: error },
    );
  }
  const actual = sha256(partial);
  if (actual !== hash) {
    rmSync(partial, { force: true });
    throw new Error(`${file} from R2 has SHA-256 ${actual}, expected ${hash} (seed/licensed.sha256).`);
  }
  renameSync(partial, target);
  pulled += 1;
}

console.log(pulled ? `Pulled ${pulled} licensed seed file(s) from R2.` : "Licensed seed files are present and current.");
