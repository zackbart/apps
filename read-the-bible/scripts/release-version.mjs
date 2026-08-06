import { createHash } from "node:crypto";

/**
 * One release id for the complete shell, not for whichever JavaScript chunk
 * happens to emit telemetry. Callers provide entries in their canonical
 * contents; this helper canonicalizes URL order so filesystem enumeration
 * cannot rotate release ids for an otherwise identical build.
 *
 * @param {{ url: string, contents: string | Uint8Array }[]} entries
 */
export const releaseVersion = (entries) => {
  const digest = createHash("sha256");
  for (const entry of [...entries].sort((a, b) => a.url < b.url ? -1 : a.url > b.url ? 1 : 0)) {
    digest.update(entry.url);
    digest.update(entry.contents);
  }
  return digest.digest("hex").slice(0, 16);
};
