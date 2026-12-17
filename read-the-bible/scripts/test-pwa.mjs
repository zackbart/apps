import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { build, preview } from "astro";
import { bootstrap, profile } from "../tests/new-reader.ts";

const run = promisify(execFile);
const session = "reader-" + randomUUID();
const browser = (...args) => run("agent-browser", ["--session", session, ...args], { timeout: 30000 });

await build({ logLevel: "error" });
await import("./inject-sw-manifest.mjs");
const server = await preview({ server: { host: "127.0.0.1", port: 0 }, logLevel: "error" });
try {
  await browser("open");
  for (const [path, body] of Object.entries({ bootstrap: bootstrap(), profile: profile(), onboarding: { ok: true } })) {
    await browser("network", "route", "**/api/" + path, "--body", JSON.stringify(body));
  }
  await browser("open", "http://127.0.0.1:" + server.port);
  await browser("wait", "--text", "A few chapters, every morning.");
  await browser("find", "role", "button", "click", "--name", "Get started");
  await browser("wait", "--text", "Choose how you’ll read");
  await browser("find", "role", "button", "click", "--name", "Back");
  await browser("find", "role", "button", "click", "--name", "Skip — just read");
  await browser("wait", "--fn", "localStorage.getItem('read-the-bible-onboarded') === 'skipped'");
  await browser("wait", "--text", "The beginning.");
  console.log("Reader onboarding, plan picker and first reading passed.");
} finally {
  await Promise.all([browser("close"), server.stop()]);
}
