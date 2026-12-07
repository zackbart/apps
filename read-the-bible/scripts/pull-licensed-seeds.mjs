import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const BUCKET = "readthebible-texts";
const seedDir = new URL("../seed/", import.meta.url);

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const expected = readFileSync(new URL("licensed.sha256", seedDir), "utf8")
  .trim()
  .split("\n")
  .map((line) => line.trim().split(/\s+/))
  .map(([hash, file]) => ({ hash, file }));

const download = (key) =>
  execFileSync("cf", ["--profile", "seraphim", "r2", "objects", "get", key, "--bucket-name", BUCKET], {
    maxBuffer: 64 * 1024 * 1024,
  });

let pulled = 0;
for (const { hash, file } of expected) {
  const target = fileURLToPath(new URL(file, seedDir));
  if (existsSync(target) && sha256(readFileSync(target)) === hash) continue;

  let body;
  try {
    body = download(`seed/${file}`);
  } catch (error) {
    throw new Error(`Could not download ${file} from R2 bucket ${BUCKET}. Check \`cf --profile seraphim auth whoami\`.`, {
      cause: error,
    });
  }
  const actual = sha256(body);
  if (actual !== hash) {
    throw new Error(`${file} from R2 has SHA-256 ${actual}, expected ${hash} (seed/licensed.sha256).`);
  }
  writeFileSync(target, body);
  pulled += 1;
}

console.log(pulled ? `Pulled ${pulled} licensed seed file(s) from R2.` : "Licensed seed files are present and current.");
