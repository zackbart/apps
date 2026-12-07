import { readFileSync } from "node:fs";
import { parse } from "jsonc-parser";
import { describe, expect, test } from "vitest";

const rootFile = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("reading-plan release configuration", () => {
  test("keeps every static application page in the content-derived offline shell", () => {
    const worker = rootFile("public/sw.js");
    const injector = rootFile("scripts/inject-sw-manifest.mjs");
    const expected = ["/", "/about", "/preferences"];

    expect(worker).toContain('const SHELL_CACHE = "shell-__SHELL_VERSION__"');
    expect(worker).not.toMatch(/const\s+VERSION\s*=/);
    for (const route of expected) {
      expect(worker).toContain(`"${route}"`);
      expect(injector).toContain(`"${route}"`);
    }
    expect(worker).toContain('new Map([["/plan", "/about"]])');
    expect(injector).not.toContain('"/plan"');
  });

  test("isolates preview while leaving production declarations intact", () => {
    const config = parse(rootFile("wrangler.jsonc")) as Record<string, any>;
    const preview = config.env.preview;

    expect(config.name).toBe("readthebible");
    expect(config.routes).toEqual([
      { pattern: "readthebible.nyc", custom_domain: true },
      { pattern: "www.readthebible.nyc", custom_domain: true },
    ]);
    expect(config.triggers.crons).toEqual(["0 * * * *"]);
    expect(config.send_email).toEqual([expect.objectContaining({ name: "EMAIL" })]);
    expect(config.d1_databases).toEqual([expect.objectContaining({
      database_name: "readthebible-db",
      database_id: "0e7b9065-281f-4a5c-b3c5-61a13b65ec3d",
    })]);

    expect(preview.name).toBe("readthebible-preview");
    expect(preview.routes).toEqual([
      { pattern: "preview.readthebible.nyc", custom_domain: true },
    ]);
    expect(preview.workers_dev).toBe(false);
    expect(preview.triggers.crons).toEqual([]);
    expect(preview).not.toHaveProperty("send_email");
    expect(preview.vars.DEBUG_TOOLS).toBe("1");
    expect(preview.vars.VAPID_PUBLIC_KEY).not.toBe(config.vars.VAPID_PUBLIC_KEY);
    expect(preview.d1_databases).toEqual([expect.objectContaining({
      database_name: "readthebible-db-preview",
      database_id: "240dfe01-86ee-4d26-b99e-8ec803602102",
    })]);
  });

  test("keeps the install manifest plan-neutral", () => {
    const manifest = JSON.parse(rootFile("public/manifest.webmanifest")) as { description: string };
    expect(manifest.description).toContain("chosen Bible reading plan");
    expect(manifest.description).not.toMatch(/Horner|ten[- ]list/i);
    expect(rootFile("src/pages/index.astro").match(/<BaseLayout[^>]+description="([^"]+)"/)?.[1])
      .not.toMatch(/Horner|ten[- ]list/i);
    expect(rootFile("src/pages/preferences.astro").match(/<BaseLayout[^>]+description="([^"]+)"/)?.[1])
      .not.toMatch(/each list|ten[- ]list/i);
  });

  test("reset cannot asynchronously erase a newly restored profile cookie", () => {
    const worker = rootFile("src/index.ts");
    expect(worker).toContain('"clear-site-data": \'"cache", "storage"\'');
    expect(worker).toContain(`${"${READER_COOKIE}"}=; Path=/; Max-Age=0`);
    expect(worker).not.toContain('"clear-site-data": \'"cache", "cookies", "storage"\'');
  });
});
