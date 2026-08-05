// Replaces the /*DAY*/ marker in each mockup with the shared chapter data, so
// every file stays a single self-contained document you can double-click.
import { readFileSync, writeFileSync, readdirSync } from "node:fs";

const dir = new URL("../", import.meta.url);
const blobs = [
  { file: "day.js", marker: /^var DAY = .*$|\/\*DAY\*\//m },
  { file: "lists.js", marker: /^var LISTS = .*$|\/\*LISTS\*\//m },
];

for (const name of readdirSync(dir).filter((f) => f.endsWith(".html"))) {
  const path = new URL(name, dir);
  const src = readFileSync(path, "utf8");
  let next = src;
  const hit = [];
  for (const { file, marker } of blobs) {
    if (!marker.test(next)) continue;
    next = next.replace(marker, readFileSync(new URL(file, import.meta.url), "utf8"));
    hit.push(file);
  }
  if (!hit.length) { console.log(`${name}: no marker`); continue; }
  writeFileSync(path, next);
  console.log(`${name}: ${hit.join(" + ")} → ${(next.length / 1024).toFixed(0)}kb`);
}
