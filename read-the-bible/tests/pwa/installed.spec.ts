import { expect, test } from "@playwright/test";
import { AUDIO_ASSET_VERSION } from "../../src/audio";

const firstReference = (page: import("@playwright/test").Page): Promise<string | null> =>
  page.locator("#chapter-reference").textContent();

const emulateStandalone = (
  page: import("@playwright/test").Page,
  options: { offered?: boolean; onboarded?: boolean } = {},
): Promise<void> => page.addInitScript(({ offered, onboarded }) => {
  const browserMatchMedia = window.matchMedia.bind(window);
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: (query: string) => query === "(display-mode: standalone)"
      ? {
        matches: true, media: query, onchange: null,
        addListener: () => {}, removeListener: () => {},
        addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
      }
      : browserMatchMedia(query),
  });
  if (offered) localStorage.setItem("read-the-bible-offline-offered", "1");
  if (onboarded) localStorage.setItem("read-the-bible-onboarded", "completed");
}, options);

test("reading-ready telemetry is once-per-load across network and device paths", async ({ page }) => {
  const events: Array<Record<string, unknown>> = [];
  await page.route("**/api/telemetry/reading-ready", async (route) => {
    events.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({ status: 204 });
  });

  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect.poll(() => events.length).toBe(1);
  expect(events[0]).toMatchObject({
    source: "network",
    temperature: "cold",
    swControlled: false,
  });
  const pageBuild = await page.locator('meta[name="read-the-bible-build"]').getAttribute("content");
  expect(pageBuild).toMatch(/^[0-9a-f]{16}$/);
  expect(events[0].appBuild).toBe(pageBuild);
  expect(Object.keys(events[0]).sort()).toEqual([
    "appBuild", "durationMs", "effectiveType", "saveData", "source", "swControlled", "temperature",
  ]);
  expect(JSON.stringify(events[0])).not.toContain("@");

  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect.poll(() => events.length).toBe(2);
  expect(events[1]).toMatchObject({
    source: "device",
    temperature: "warm",
    swControlled: true,
  });

  await page.evaluate(() => caches.delete("reading-data-v2"));
  await page.reload();
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect.poll(() => events.length).toBe(3);
  expect(events[2]).toMatchObject({ source: "network", swControlled: true });
  await expect.poll(() => page.evaluate(async () =>
    (await (await caches.open("reading-data-v2")).keys()).length)).toBeGreaterThan(0);

  await page.evaluate(async () => {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((registration) => registration.unregister()));
  });
  await page.reload();
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect.poll(() => events.length).toBe(4);
  expect(events[3]).toMatchObject({ source: "device", swControlled: false });
});

test("a rejected beacon and failed fallback cannot break the reading", async ({ page, context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "sendBeacon", {
      configurable: true,
      value: () => false,
    });
  });
  let rejected = 0;
  await page.route("**/api/telemetry/reading-ready", async (route) => {
    rejected += 1;
    await route.abort("failed");
  });

  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect.poll(() => rejected).toBe(1);
});

test("starts one bootstrap request before the reading module is available", async ({ page }) => {
  let releaseModule!: () => void;
  const moduleGate = new Promise<void>((resolve) => { releaseModule = resolve; });
  let sawBlockedModule!: () => void;
  const blockedModule = new Promise<void>((resolve) => { sawBlockedModule = resolve; });
  let sawBootstrap!: () => void;
  const bootstrapStarted = new Promise<void>((resolve) => { sawBootstrap = resolve; });
  let bootstrapRequests = 0;

  await page.route(/\/_astro\/index\.astro_astro_type_script_index_0_lang\..+\.js$/, async (route) => {
    sawBlockedModule();
    await moduleGate;
    await route.continue();
  });
  page.on("request", (request) => {
    if (new URL(request.url()).pathname !== "/api/bootstrap") return;
    bootstrapRequests += 1;
    sawBootstrap();
  });

  const navigation = page.goto("/");
  await blockedModule;
  await bootstrapStarted;
  expect(bootstrapRequests).toBe(1);
  releaseModule();
  await navigation;
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  expect(bootstrapRequests).toBe(1);
});

test("a failed early bootstrap uses the existing visible error path", async ({ page }) => {
  let bootstrapRequests = 0;
  await page.route("**/api/bootstrap", async (route) => {
    bootstrapRequests += 1;
    await route.abort();
  });

  await page.goto("/");
  await expect(page.locator("#chapter-sub")).toHaveText(
    "Today’s reading could not be loaded. Check your connection and refresh.",
  );
  expect(bootstrapRequests).toBe(1);
});

test("warm and offline launches render real Scripture from the device", async ({ page, context }) => {
  const cspErrors: string[] = [];
  page.on("console", (message) => {
    const text = message.text();
    if (message.type() === "error" && text.includes("Content Security Policy")
      && (text.includes("style-src") || text.includes("font-src"))) cspErrors.push(text);
  });
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    await document.fonts.ready;
    return document.fonts.check('16px "Crimson Pro Variable"');
  })).toBe(true);
  expect(cspErrors).toEqual([]);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.readingSource)).toBe("network");
  const onlineReference = await firstReference(page);

  await page.reload();
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.readingSource)).toBe("device");
  expect(await firstReference(page)).toBe(onlineReference);
  const readyMs = await page.evaluate(() =>
    performance.getEntriesByName("navigation-to-reading").at(-1)?.duration ?? Number.POSITIVE_INFINITY);
  expect(readyMs).toBeLessThan(1_000);

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.readingSource)).toBe("device");
  expect(await firstReference(page)).toBe(onlineReference);

  await page.goto("/about");
  await expect(page.getByRole("heading", { name: "About", exact: true })).toBeVisible();
  await expect(page.locator('#plans input[name="active-plan"]')).toHaveCount(2);

  await page.goto("/plan");
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole("heading", { name: "About", exact: true })).toBeVisible();

  await page.goto("/preferences");
  await expect(page.getByRole("heading", { name: "Preferences", exact: true })).toBeVisible();
});

test("an old offline reading without plan controls still exposes safe day shifting", async ({ page, context }) => {
  await page.route("**/api/bootstrap", async (route) => {
    const response = await route.fetch();
    const data = await response.json() as { plan?: { controls?: unknown } | null };
    if (data.plan) delete data.plan.controls;
    await route.fulfill({ response, json: data });
  });
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.readingSource)).toBe("network");

  await context.setOffline(true);
  await page.reload();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.readingSource)).toBe("device");
  await expect(page.locator("#today-date")).toBeEnabled();
  await page.locator("#today-date").click();
  await expect(page.getByRole("dialog", { name: "Adjust your reading place" })).toBeVisible();
});

test("Home does not ship the About plan catalog", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#plan-flow, [data-plan-card]")).toHaveCount(0);
});

test("offline downloads explain the Home Screen prerequisite in an ordinary browser tab", async ({ page }) => {
  await page.goto("/preferences");
  await expect(page.locator("#offline-section")).toBeVisible();
  await expect(page.getByText("Available in the Home Screen app")).toHaveCount(2);
  await expect(page.locator("#offline-editions button")).toHaveCount(9);
  await expect(page.locator("#offline-editions button:enabled")).toHaveCount(0);
  await expect(page.locator("#preferences-offline-audio-primary")).toBeDisabled();
});

test("the first installed launch offers the selected version once", async ({ page }) => {
  await emulateStandalone(page, { onboarded: true });
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect(page.locator('#offline-sheet[data-state="open"]')).toBeVisible();
  await expect(page.locator("#offline-offer-copy")).toContainText("English Standard Version");
  await page.locator("#offline-offer-dismiss").click();
  await expect(page.locator("#offline-sheet")).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("read-the-bible-offline-offered"))).toBe("1");
  await page.reload();
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await page.waitForTimeout(800);
  await expect(page.locator("#offline-sheet")).toBeHidden();
});

test("an unavailable offline edition does not suppress the notification offer", async ({ page }) => {
  await emulateStandalone(page, { onboarded: true });
  await page.route("**/offline/manifest.json", (route) => route.fulfill({
    contentType: "application/json",
    body: JSON.stringify({ schema: 1, editions: [] }),
  }));
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect(page.locator("#offline-sheet")).toBeHidden();
  await expect(page.locator('#notify-sheet[data-state="open"]')).toBeVisible();
});

test("the offline offer follows a newer network translation instead of a cached one", async ({ page }) => {
  await emulateStandalone(page, { onboarded: true });
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await page.evaluate(async () => {
    localStorage.removeItem("read-the-bible-offline-offered");
    const response = await fetch("/api/profile/preferences", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ translationPreference: "niv" }),
    });
    if (!response.ok) throw new Error("Could not change translation");
  });

  // The device snapshot still contains ESV, while the authoritative bootstrap
  // now contains NIV. The delayed offer must reconcile with the latter.
  await page.reload();
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect(page.locator('#offline-sheet[data-state="open"]')).toBeVisible();
  await expect(page.locator("#offline-offer-copy")).toContainText("New International Version");
});

test("offline settings move the current-version badge when the version changes", async ({ page }) => {
  await emulateStandalone(page, { offered: true });
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await page.evaluate(async () => {
    const response = await fetch("/api/profile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: `offline-settings-${Date.now()}@example.com`, timeZone: "America/Los_Angeles" }),
    });
    if (!response.ok) throw new Error("Could not save profile");
  });
  await page.goto("/preferences");
  await expect(page.locator('[data-offline-edition="esv"]').locator("xpath=../span")).toContainText("Current reading version");
  await page.goto("/");
  await page.locator("#dock-type").click();
  await page.locator("#prefs-translation").selectOption("niv");
  await expect(page.locator("#chapter-sub")).toContainText("New International Version");
  await page.goto("/preferences");
  await expect(page.locator('[data-offline-edition="niv"]').locator("xpath=../span")).toContainText("Current reading version");
  await expect(page.locator('[data-offline-edition="esv"]').locator("xpath=../span")).not.toContainText("Current reading version");
});

test("an installed reader can download a version and generate a later day offline", async ({ page, context }) => {
  // This test exercises the permanent Preferences path, not the one-time
  // first-launch conversation.
  await emulateStandalone(page, { offered: true });

  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  const expected = await page.evaluate(async () => {
    const bootstrap = await fetch("/api/bootstrap").then((response) => response.json()) as {
      date: string;
      readings: Array<{ reference: string }>;
    };
    const [year, month, day] = bootstrap.date.split("-").map(Number);
    const tomorrow = new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
    const reading = await fetch(`/api/readings?date=${tomorrow}`).then((response) => response.json()) as {
      readings: Array<{ reference: string }>;
    };
    return { today: bootstrap.date, reference: reading.readings[0].reference };
  });

  await page.goto("/preferences");
  await expect(page.locator("#offline-section")).toBeVisible();
  await page.locator("#offline-details > summary").click();
  const esv = page.locator('[data-offline-edition="esv"]');
  await expect(esv).toHaveText("Download");
  await esv.click();
  await expect(page.locator("#offline-message")).toHaveText("ESV is ready offline.", { timeout: 15_000 });
  await expect(esv).toHaveText("Remove");

  // Move the authoritative device anchor back one calendar day while keeping
  // today's server positions. The offline generator must therefore select the
  // next position in every list, which we compare with tomorrow's API result.
  await page.evaluate(async ({ today }) => {
    const scope = localStorage.getItem("read-the-bible-cache-scope");
    if (!scope) throw new Error("Missing reader cache scope");
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open("read-the-bible-offline");
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    const tx = database.transaction("anchors", "readwrite");
    const store = tx.objectStore("anchors");
    const anchor = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const reading = store.get(scope);
      reading.onsuccess = () => resolve(reading.result as Record<string, unknown>);
      reading.onerror = () => reject(reading.error);
    });
    const profile = anchor.profile as Record<string, unknown>;
    if ("email" in profile || typeof profile.hasProfile !== "boolean") {
      throw new Error("Offline anchor retained private profile data");
    }
    const [year, month, day] = today.split("-").map(Number);
    anchor.date = new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
    for (const progress of anchor.progress as Array<Record<string, unknown>>) progress.anchorDate = anchor.date;
    store.put(anchor);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    await caches.delete("reading-data-v2");
  }, expected);

  await context.setOffline(true);
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect(page.locator("#chapter-reference")).toHaveText(expected.reference);
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.readingSource)).toBe("device");
  await expect(page.locator("#chapter-listen")).toBeHidden();
});

test("a delayed prior-plan bootstrap cannot win a real offline reload", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator("#dock-count")).toHaveText("1/10");
  await page.evaluate(() => navigator.serviceWorker.ready);
  const initial = await page.evaluate(async () => fetch("/api/bootstrap").then((response) => response.json())) as {
    planRevision: number;
    plan: { id: string };
  };

  let staleReady!: () => void;
  let releaseStale!: () => void;
  const captured = new Promise<void>((resolve) => { staleReady = resolve; });
  const gate = new Promise<void>((resolve) => { releaseStale = resolve; });
  await page.route("**/api/bootstrap", async (route) => {
    const staleResponse = await route.fetch();
    staleReady();
    await gate;
    await route.fulfill({ response: staleResponse });
  });

  const staleReload = page.reload();
  await captured;
  const current = await context.newPage();
  await current.goto("/about");
  const switched = await current.evaluate(async ({ revision, expectedPlanId }) => {
    const response = await fetch("/api/profile/plan", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ planId: "bible-in-a-year", expectedPlanId, revision }),
    });
    if (!response.ok) throw new Error(`Plan switch failed: ${response.status}`);
    return response.json() as Promise<{ planRevision: number }>;
  }, { revision: initial.planRevision, expectedPlanId: initial.plan.id });
  await current.goto("/");
  await expect(current.locator("#dock-count")).toHaveText("1/3");

  releaseStale();
  await staleReload;
  await page.unroute("**/api/bootstrap");
  await expect.poll(() => page.evaluate((revision) => Object.keys(localStorage).some((key) =>
    key.startsWith("read-the-bible-plan-state-v2/")
    && decodeURIComponent(key).endsWith(`/${revision}:bible-in-a-year`)), switched.planRevision)).toBe(true);

  await current.close();
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#dock-count")).toHaveText("1/3");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.readingSource)).toBe("device");
  const anchor = await page.evaluate(async () => {
    const scope = localStorage.getItem("read-the-bible-cache-scope");
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open("read-the-bible-offline");
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    const request = database.transaction("anchors").objectStore("anchors").get(scope!);
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result as Record<string, unknown>);
      request.onerror = () => reject(request.error);
    });
  });
  expect(anchor).toMatchObject({ planId: "bible-in-a-year", planRevision: switched.planRevision });
});

test("reset closes another page's offline database before deleting it", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  const other = await context.newPage();
  await other.goto("/");
  await expect(other.locator("#chapter-text .verse").first()).toBeVisible();
  await other.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open("read-the-bible-offline");
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    const tx = database.transaction("corpora", "readwrite");
    tx.objectStore("corpora").put({
      id: "reset-marker", hash: "marker", compressedBytes: 1, expandedBytes: 1, installedAt: new Date().toISOString(),
    });
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  });

  await page.goto("/reset");
  await page.waitForURL(/\/$/);
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const opening = indexedDB.open("read-the-bible-offline");
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    const tx = database.transaction("corpora");
    const marker = await new Promise((resolve, reject) => {
      const reading = tx.objectStore("corpora").get("reset-marker");
      reading.onsuccess = () => resolve(reading.result);
      reading.onerror = () => reject(reading.error);
    });
    database.close();
    return marker === undefined;
  })).toBe(true);
});

test("optional reading fonts enter the persistent cache and render offline", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  // Ensure this document is controlled before exercising runtime font fetches.
  await page.reload();
  await page.evaluate(async () => {
    const response = await fetch("/api/profile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: `fonts-${Date.now()}@example.com`, timeZone: "America/Los_Angeles" }),
    });
    if (!response.ok) throw new Error("Could not save test profile");
  });

  await page.goto("/");
  await page.locator("#dock-type").click();
  await expect(page.locator("#prefs-font-options")).toBeVisible();
  const optionalFonts = [
    { value: "lora", family: "Lora Variable", files: ["lora-latin"] },
    { value: "eb-garamond", family: "EB Garamond Variable", files: ["eb-garamond-latin"] },
    { value: "cardo", family: "Cardo", files: ["cardo-latin-400", "cardo-latin-700"] },
  ];
  for (const font of optionalFonts) {
    await page.locator(`#prefs-font-options [data-value="${font.value}"]`).click();
    await page.evaluate(async ({ family }) => {
      await document.fonts.load(`400 18px "${family}"`);
      if (family === "Cardo") await document.fonts.load(`700 18px "${family}"`);
    }, font);
    await expect.poll(() => page.evaluate(async (files) => {
      const cache = await caches.open("fonts-v1");
      const urls = (await cache.keys()).map((request) => request.url);
      return files.every((file) => urls.some((url) => url.includes(file)));
    }, font.files)).toBe(true);
  }

  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  const cachedCardoUrl = await page.evaluate(async () => {
    const urls = (await (await caches.open("fonts-v1")).keys()).map((request) => request.url);
    return urls.find((url) => url.includes("cardo-latin-400")) ?? null;
  });
  expect(cachedCardoUrl).not.toBeNull();
  const cdp = await context.newCDPSession(page);
  await cdp.send("Network.clearBrowserCache");
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect.poll(() => page.evaluate(async () => {
    await document.fonts.ready;
    return document.fonts.check('400 18px "Cardo"');
  })).toBe(true);
  const offlineFontBytes = await page.evaluate(async (url) => {
    const response = await fetch(url!, { cache: "no-store" });
    return response.ok ? (await response.arrayBuffer()).byteLength : 0;
  }, cachedCardoUrl);
  expect(offlineFontBytes).toBeGreaterThan(0);
});

test("profile restore bypasses the prior reader snapshot", async ({ page, context }) => {
  const restoreFailures: string[] = [];
  page.on("requestfailed", (request) => {
    restoreFailures.push(`${request.method()} ${request.url()} — ${request.failure()?.errorText ?? "failed"}`);
  });
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await page.evaluate(async () => {
    const response = await fetch("/api/profile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: `pwa-${Date.now()}@example.com`,
        timeZone: "America/Los_Angeles",
      }),
    });
    if (!response.ok) throw new Error("Could not save test profile");
  });
  const cookie = (await context.cookies()).find((item) => item.name === "read_the_bible_reader");
  expect(cookie?.value).toBeTruthy();

  const restoredReference = await page.evaluate(async () => {
    const response = await fetch("/api/profile/progress", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ days: 1 }),
    });
    if (!response.ok) throw new Error("Could not move test profile");
    const data = await response.json() as { readings: Array<{ reference: string }> };
    return data.readings[0].reference;
  });

  await page.goto("/reset");
  await page.waitForURL("**/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  const newReference = await firstReference(page);
  expect(newReference).not.toBe(restoredReference);

  const restoreNavigation = await page.goto(`/r/${cookie!.value}?to=/preferences`);
  expect(restoreNavigation?.ok(), `restore navigation failed: ${restoreFailures.join("; ")}`).toBe(true);
  let redirectRequest = restoreNavigation!.request();
  while (redirectRequest.redirectedFrom()) redirectRequest = redirectRequest.redirectedFrom()!;
  const restoreResponse = await redirectRequest.response();
  expect(new URL(redirectRequest.url()).pathname).toBe(`/r/${cookie!.value}`);
  expect((await restoreResponse?.allHeaders())?.["set-cookie"],
    `restore response did not commit the requested reader; failures: ${restoreFailures.join("; ")}`)
    .toContain(`read_the_bible_reader=${cookie!.value}`);
  await expect(page.getByRole("heading", { name: "Preferences", exact: true })).toBeVisible();
  // The restore response commits the HttpOnly identity before redirecting.
  // Wait until a fresh bootstrap observes it so this assertion tests snapshot
  // isolation rather than racing cookie propagation into the next navigation.
  await expect.poll(() => page.evaluate(async () => {
    const data = await fetch("/api/bootstrap", { cache: "no-store" }).then((response) => response.json()) as {
      readings: Array<{ reference: string }>;
    };
    return data.readings[0]?.reference;
  })).toBe(restoredReference);
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.readingSource)).toBe("network");
  await expect.poll(() => firstReference(page), {
    message: `restored reading never replaced the reset profile snapshot; failures: ${restoreFailures.join("; ")}`,
  }).toBe(restoredReference);
  expect(page.url()).not.toContain("profile-restored");
});

test("identity rotation cannot restore the prior reader payload after failed loads", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  let bootstrapRequests = 0;
  let readingRequests = 0;
  await page.route("**/api/bootstrap", async (route) => {
    bootstrapRequests += 1;
    await route.abort("failed");
  });
  await page.route("**/api/readings", async (route) => {
    readingRequests += 1;
    await route.abort("failed");
  });

  await page.evaluate(() => dispatchEvent(new Event("read-the-bible:reader-identity-changed")));
  await expect.poll(() => bootstrapRequests).toBe(1);

  // The established page stays visible when a background identity bootstrap
  // fails. A later saved event exercises loadReadings' retained-payload
  // fallback, which must stay empty after rotation instead of reviving that
  // previous reader's Scripture as if it belonged to the new identity.
  await page.evaluate(() => dispatchEvent(new CustomEvent("read-the-bible:translation-saved", {
    detail: { translation: "kjv" },
  })));
  await expect.poll(() => readingRequests).toBe(1);
  await expect(page.locator("#chapter-sub")).toContainText("could not be loaded");
  await expect(page.locator("#chapter-text .verse")).toHaveCount(0);
});

test("audio availability follows the saved translation online and offline", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await page.evaluate(async () => {
    const response = await fetch("/api/profile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: `translation-${Date.now()}@example.com`, timeZone: "America/Los_Angeles" }),
    });
    if (!response.ok) throw new Error("Could not save test profile");
  });
  await page.goto("/");
  await page.locator("#dock-type").click();
  await expect(page.locator("#prefs-translation")).toBeVisible();
  const bsbReady = page.evaluate(() => new Promise<void>((resolve) =>
    addEventListener("read-the-bible:translation-changed", () => resolve(), { once: true })));
  await page.locator("#prefs-translation").selectOption("bsb");
  await bsbReady;
  await page.keyboard.press("Escape");

  await expect(page.locator("#chapter-sub")).toContainText("Berean Standard Bible");
  await expect(page.locator("#chapter-listen")).toBeVisible();
  await expect(page.locator("#chapter-listen")).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 844 });
  const listeningReference = await firstReference(page);
  expect(listeningReference).not.toBeNull();
  await page.locator("#chapter-listen").click();
  await expect(page.locator("#audio-player")).toBeVisible();
  await expect(page.locator("#audio-reference")).toHaveText(listeningReference!);
  const chooseBox = await page.locator("#audio-chapters").boundingBox();
  expect(chooseBox).not.toBeNull();
  expect(chooseBox!.y + chooseBox!.height).toBeLessThanOrEqual(844);

  await page.locator("#audio-chapters").click();
  await expect(page.locator("#audio-sheet")).toBeVisible();
  await expect(page.locator("#audio-queue button")).toHaveCount(10);
  const secondReference = await page.locator("#audio-queue .audio-queue-title strong").nth(1).textContent();
  expect(secondReference).not.toBeNull();
  await page.locator("#audio-queue button").nth(1).click();
  await expect(page.locator("#audio-sheet")).toBeHidden();
  await expect(page.locator("#audio-reference")).toHaveText(secondReference!);
  await expect(page.locator("#chapter-reference")).toHaveText(secondReference!);
  await page.locator("#audio-close").click();
  await expect(page.locator("#audio-player")).toBeHidden();
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();

  await page.locator("#dock-type").click();
  await expect(page.locator("#prefs-translation")).toBeVisible();
  const kjvReady = page.evaluate(() => new Promise<void>((resolve) =>
    addEventListener("read-the-bible:translation-changed", () => resolve(), { once: true })));
  await page.locator("#prefs-translation").selectOption("kjv");
  await kjvReady;
  await page.keyboard.press("Escape");

  await expect(page.locator("#chapter-sub")).toContainText("King James Version");
  await expect(page.locator("#chapter-listen")).toBeHidden();

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await expect(page.locator("#chapter-sub")).toContainText("King James Version");
  await expect(page.locator("#chapter-listen")).toBeHidden();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.readingSource)).toBe("device");
});

test("the corpus URL transition preserves an old resume position", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();

  const reading = await page.evaluate(async () => {
    const response = await fetch("/api/bootstrap");
    if (!response.ok) throw new Error("Could not read bootstrap payload");
    const payload = await response.json() as {
      readings: Array<{
        bookCode: string;
        chapter: number;
        audio: { translation: string; url: string; assetUrl: string } | null;
      }>;
    };
    return payload.readings.find((entry) => entry.audio) ?? null;
  });
  expect(reading?.audio).not.toBeNull();

  const chapter = String(reading!.chapter).padStart(3, "0");
  const stableKey = `${reading!.audio!.translation}/${reading!.bookCode}/${chapter}.mp3`;
  const legacyUrl = `/api/audio/${stableKey}`;
  expect(reading!.audio).toMatchObject({
    url: legacyUrl,
    assetUrl: `/api/audio/${AUDIO_ASSET_VERSION}/${stableKey}`,
  });

  await page.evaluate(({ legacyUrl }) => {
    localStorage.setItem("read-the-bible-audio-positions", JSON.stringify({ [legacyUrl]: 37 }));
  }, { legacyUrl });
  await page.reload();
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();

  const migrated = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("read-the-bible-audio-positions") ?? "{}") as Record<string, number>);
  expect(migrated).toEqual({ [stableKey]: 37 });

  await page.evaluate(() => {
    const audio = document.querySelector("#chapter-audio") as HTMLAudioElement;
    Object.defineProperties(audio, {
      currentTime: { configurable: true, writable: true, value: 0 },
      duration: { configurable: true, value: 120 },
      load: { configurable: true, value: () => {} },
      play: { configurable: true, value: async () => {} },
    });
  });
  await page.locator("#chapter-listen").click();
  const restored = await page.evaluate(() => {
    const audio = document.querySelector("#chapter-audio") as HTMLAudioElement;
    audio.dispatchEvent(new Event("loadedmetadata"));
    return { currentTime: audio.currentTime, pathname: new URL(audio.src).pathname };
  });
  expect(restored).toEqual({
    currentTime: 37,
    pathname: `/api/audio/${AUDIO_ASSET_VERSION}/${stableKey}`,
  });

  const rejected = await page.evaluate(async ({ stableKey, version }) => {
    const [unknown, query] = await Promise.all([
      fetch(`/api/audio/not-${version}/${stableKey}`),
      fetch(`/api/audio/${version}/${stableKey}?nonce=1`),
    ]);
    return [
      { status: unknown.status, cacheControl: unknown.headers.get("cache-control") },
      { status: query.status, cacheControl: query.headers.get("cache-control") },
    ];
  }, { stableKey, version: AUDIO_ASSET_VERSION });
  expect(rejected).toEqual([
    { status: 404, cacheControl: "private, no-store" },
    { status: 404, cacheControl: "private, no-store" },
  ]);
});

test("a new shell upgrades an old device-shaped audio payload", async ({ page }) => {
  let stableKey = "";
  await page.route("**/api/bootstrap", async (route) => {
    const response = await route.fetch();
    const payload = await response.json() as {
      readings: Array<{
        bookCode: string;
        chapter: number;
        audio: { translation: string; assetUrl?: string } | null;
      }>;
    };
    for (const reading of payload.readings) {
      if (!reading.audio) continue;
      if (!stableKey) {
        stableKey = `${reading.audio.translation}/${reading.bookCode}/${String(reading.chapter).padStart(3, "0")}.mp3`;
      }
      delete reading.audio.assetUrl;
    }
    await route.fulfill({ response, json: payload });
  });

  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  expect(stableKey).not.toBe("");
  await page.evaluate(() => {
    const audio = document.querySelector("#chapter-audio") as HTMLAudioElement;
    Object.defineProperties(audio, {
      load: { configurable: true, value: () => {} },
      play: { configurable: true, value: async () => {} },
    });
  });
  await page.locator("#chapter-listen").click();
  await expect.poll(() => page.evaluate(() =>
    new URL((document.querySelector("#chapter-audio") as HTMLAudioElement).src).pathname)).toBe(
    `/api/audio/${AUDIO_ASSET_VERSION}/${stableKey}`,
  );
});

test("rapid preference taps persist and cache the last choice", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await page.evaluate(async () => {
    const response = await fetch("/api/profile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: `rapid-${Date.now()}@example.com`, timeZone: "America/Los_Angeles" }),
    });
    if (!response.ok) throw new Error("Could not save test profile");
  });

  let translationWrites = 0;
  await page.route("**/api/profile/preferences", async (route) => {
    const body = route.request().postDataJSON() as { translationPreference?: string };
    if (body.translationPreference) {
      translationWrites += 1;
      if (translationWrites === 1) await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await route.continue();
  });

  await page.goto("/");
  await page.locator("#dock-type").click();
  await expect(page.locator("#prefs-translation")).toBeVisible();
  await page.locator("#prefs-translation").selectOption("kjv");
  await page.locator("#prefs-translation").selectOption("esv");
  await expect.poll(() => translationWrites).toBe(2);
  await expect.poll(() => page.evaluate(async () => {
    const profile = await fetch("/api/profile", { cache: "no-store" }).then((response) => response.json()) as {
      translationPreference: string;
    };
    return profile.translationPreference;
  })).toBe("esv");

  await page.goto("/");
  await expect(page.locator("#chapter-sub")).toContainText("English Standard Version");
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#chapter-sub")).toContainText("English Standard Version");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.readingSource)).toBe("device");
});

test("a failed latest Aa choice restores and caches the earlier committed choice", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.evaluate(async () => {
    const response = await fetch("/api/profile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: `translation-failure-${Date.now()}@example.com`, timeZone: "America/Los_Angeles" }),
    });
    if (!response.ok) throw new Error("Could not save test profile");
  });

  let translationWrites = 0;
  await page.route("**/api/profile/preferences", async (route) => {
    const body = route.request().postDataJSON() as { translationPreference?: string };
    if (!body.translationPreference) {
      await route.continue();
      return;
    }
    translationWrites += 1;
    if (translationWrites === 1) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      await route.continue();
      return;
    }
    await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Test failure" }) });
  });

  await page.goto("/");
  await page.locator("#dock-type").click();
  await page.locator("#prefs-translation").selectOption("kjv");
  await page.locator("#prefs-translation").selectOption("esv");
  await expect.poll(() => translationWrites).toBe(2);
  await expect(page.locator("#prefs-translation")).toHaveValue("kjv");
  await expect.poll(() => page.evaluate(async () => {
    const profile = await fetch("/api/profile", { cache: "no-store" }).then((response) => response.json()) as {
      translationPreference: string;
    };
    return profile.translationPreference;
  })).toBe("kjv");
  await expect(page.locator("#chapter-sub")).toContainText("King James Version");

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#chapter-sub")).toContainText("King James Version");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.readingSource)).toBe("device");
  // The device snapshot is the last-known successful server state. A new Aa
  // write cannot reach the server offline and must return to that cached KJV,
  // never to the hard-coded first-run BSB default.
  await page.locator("#dock-type").click();
  await page.locator("#prefs-translation").selectOption("esv");
  await expect(page.locator("#prefs-translation")).toHaveValue("kjv");
  await expect(page.locator("#chapter-sub")).toContainText("King James Version");
});

test("failed onboarding and Aa choices return to the authoritative offline version", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await page.evaluate(async () => {
    const response = await fetch("/api/profile/preferences", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ translationPreference: "bsb" }),
    });
    if (!response.ok) throw new Error("Could not establish the BSB baseline");
  });
  await page.reload();
  await expect(page.locator("#chapter-sub")).toContainText("Berean Standard Bible");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.evaluate(() => {
    const state = window as Window & { __failedTranslationWrites?: number };
    state.__failedTranslationWrites = 0;
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url, location.href);
      const body = typeof init?.body === "string" ? JSON.parse(init.body) as { translationPreference?: string } : {};
      if (url.pathname === "/api/profile/preferences" && body.translationPreference) {
        state.__failedTranslationWrites = (state.__failedTranslationWrites ?? 0) + 1;
        return Promise.resolve(new Response(JSON.stringify({ error: "Test failure" }), {
          status: 500,
          headers: { "content-type": "application/json" },
        }));
      }
      return nativeFetch(input, init);
    };
  });
  // Mirror onboarding's exact optimistic ordering: it announces the preview,
  // then attempts the profile write, and deliberately leaves the preview in
  // place if that write fails.
  await page.evaluate(async () => {
    dispatchEvent(new CustomEvent("read-the-bible:preferences", {
      detail: { translationPreference: "kjv" },
    }));
    dispatchEvent(new CustomEvent("read-the-bible:translation-changed", {
      detail: { translation: "kjv" },
    }));
    await fetch("/api/profile/preferences", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ translationPreference: "kjv" }),
    });
  });
  await expect.poll(() => page.evaluate(() =>
    (window as Window & { __failedTranslationWrites?: number }).__failedTranslationWrites)).toBe(1);
  await expect(page.locator("#chapter-sub")).toContainText("King James Version");

  await context.setOffline(true);
  await page.locator("#dock-type").click();
  await page.locator("#prefs-translation").selectOption("esv");
  await expect.poll(() => page.evaluate(() =>
    (window as Window & { __failedTranslationWrites?: number }).__failedTranslationWrites)).toBe(2);
  await expect(page.locator("#prefs-translation")).toHaveValue("bsb");
  await expect(page.locator("#chapter-sub")).toContainText("Berean Standard Bible");
  await expect(page.locator("#chapter-sub")).not.toContainText("could not be loaded");

  await page.reload();
  await expect(page.locator("#chapter-sub")).toContainText("Berean Standard Bible");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.readingSource)).toBe("device");
  await page.locator("#dock-type").click();
  await expect(page.locator("#prefs-translation")).toHaveValue("bsb");
});

test("a saved Aa choice survives offline when its named preview response is delayed", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.locator("#chapter-text .verse").first()).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.evaluate(async () => {
    const response = await fetch("/api/profile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: `translation-race-${Date.now()}@example.com`, timeZone: "America/Los_Angeles" }),
    });
    if (!response.ok) throw new Error("Could not save test profile");
  });

  let releaseNamed = (): void => undefined;
  const namedGate = new Promise<void>((resolve) => { releaseNamed = resolve; });
  await page.route("**/api/readings?translation=kjv", async (route) => {
    await namedGate;
    await route.continue();
  });

  await page.goto("/");
  await page.locator("#dock-type").click();
  await page.locator("#prefs-translation").selectOption("kjv");
  await expect.poll(() => page.evaluate(async () => {
    const profile = await fetch("/api/profile", { cache: "no-store" }).then((response) => response.json()) as {
      translationPreference: string;
    };
    return profile.translationPreference;
  })).toBe("kjv");
  // The PUT has committed while the named preview is still held. The saved
  // event must obtain and persist an authoritative unnamed reading itself.
  await expect(page.locator("#chapter-sub")).toContainText("King James Version");
  releaseNamed();

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#chapter-sub")).toContainText("King James Version");
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.readingSource)).toBe("device");
});
