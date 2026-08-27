import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

type ChecklistKey = {
  trackId: string;
  position: number;
  bookCode: string;
  chapter: number;
};

const readingsForSet = (set: number) => Array.from({ length: 10 }, (_, index) => ({
  listId: index + 1,
  listName: `List ${index + 1}`,
  planId: "horner",
  trackId: `track-${index + 1}`,
  trackName: `List ${index + 1}`,
  position: set - 1,
  reference: `Genesis ${set + index}`,
  bookCode: "GEN",
  chapter: set + index,
  verses: [{ verse: 1, text: "Test verse." }],
  audio: null,
}));

const payload = (pacing: "calendar" | "manual", set = 1, checked: ChecklistKey[] = []) => {
  const readings = readingsForSet(set);
  return {
    date: "2026-08-07",
    dateLabel: "August 7, 2026",
    rewindAvailable: pacing === "calendar" ? 6 : 0,
    translation: {
      id: "bsb", shortName: "BSB", name: "Berean Standard Bible",
      note: "Public domain.", href: "https://berean.bible/",
    },
    readings,
    checklist: {
      pacing,
      set,
      checked,
      canAdvance: checked.length === readings.length,
    },
    plan: {
      id: "horner", name: "Grant Horner’s Ten Lists", shortName: "Ten Lists", kind: "repeat",
      dailyLoad: "10 chapters", duration: "Never ends", shape: "10 lists, cycling",
      blurb: "Test plan", method: [], source: null, pacing,
      status: "active", startedOn: "2026-08-01", dayPosition: set - 1, day: set, totalDays: null,
      controls: { shiftDays: pacing === "calendar", startingPositions: pacing === "calendar", restart: false, checklist: true },
      tracks: Array.from({ length: 10 }, (_, index) => ({
        id: `track-${index + 1}`, name: `List ${index + 1}`, summary: "", kind: "repeat", length: 89,
      })),
    },
    planRevision: set,
    profile: {
      email: "reader@example.com", fontPreference: "crimson-pro", translationPreference: "bsb",
      timeZone: "America/Los_Angeles", deliveryHour: 6, onboarding: "completed", isNewReader: false,
    },
  };
};

const installCommonRoutes = async (page: Page, getPayload: () => ReturnType<typeof payload>) => {
  await page.route("**/api/bootstrap", (route) => route.fulfill({ json: getPayload() }));
  await page.route("**/api/readings**", (route) => route.fulfill({ json: getPayload() }));
  await page.route("**/api/debug/info", (route) => route.fulfill({ status: 404, body: "Not found" }));
  await page.route("**/api/telemetry/reading-ready", (route) => route.fulfill({ status: 204 }));
};

test("checklist becomes the remembered view and advances only after all ten readings", async ({ page }) => {
  let pacing: "calendar" | "manual" = "calendar";
  let set = 1;
  let checked: ChecklistKey[] = [];
  await installCommonRoutes(page, () => payload(pacing, set, checked));
  await page.route("**/api/profile/checklist", async (route) => {
    pacing = (await route.request().postDataJSON()).pacing;
    return route.fulfill({ json: payload(pacing, set, checked) });
  });
  await page.route("**/api/profile/checklist/check", async (route) => {
    const body = await route.request().postDataJSON() as ChecklistKey & { checked: boolean };
    checked = checked.filter((key) => key.trackId !== body.trackId || key.position !== body.position);
    if (body.checked) checked.push({
      trackId: body.trackId, position: body.position, bookCode: body.bookCode, chapter: body.chapter,
    });
    return route.fulfill({ json: { checklist: payload(pacing, set, checked).checklist } });
  });
  await page.route("**/api/profile/checklist/advance", (route) => {
    set += 1;
    checked = [];
    return route.fulfill({ json: payload(pacing, set, checked) });
  });

  await page.goto("/");
  await page.locator("#chapter-checklist").click();
  const intro = page.getByRole("dialog", { name: "Use a completion-based checklist" });
  await expect(intro.getByRole("heading", { name: "Read at your own pace" })).toBeVisible();
  await intro.getByRole("button", { name: "Use the checklist" }).click();

  await expect(page.locator("#checklist-view")).toBeVisible();
  await expect(page.locator("#checklist-progress")).toHaveText("0 of 10 read");
  await expect(page.locator("#checklist-next")).toBeDisabled();
  for (const check of await page.locator(".checklist-check").all()) await check.click();
  await expect(page.locator("#checklist-progress")).toHaveText("10 of 10 read");
  await expect(page.locator("#checklist-next")).toHaveText("Start the next set");
  await expect(page.locator("#checklist-next")).toBeEnabled();
  await page.locator("#checklist-next").click();

  await expect(page.locator("#checklist-kicker")).toHaveText("Set 2");
  await expect(page.locator("#checklist-progress")).toHaveText("0 of 10 read");
  await page.reload();
  await expect(page.locator("#checklist-view")).toBeVisible();
  await expect(page.locator("#checklist-kicker")).toHaveText("Set 2");
});

test("an offline check survives reload and syncs when the service returns", async ({ page }) => {
  const first = readingsForSet(1)[0];
  let checked: ChecklistKey[] = [];
  let attempts = 0;
  let online = false;
  await installCommonRoutes(page, () => payload("manual", 1, checked));
  await page.route("**/api/profile/checklist/check", async (route) => {
    attempts += 1;
    if (!online) return route.fulfill({ status: 503, json: { error: "Unavailable" } });
    const body = await route.request().postDataJSON() as ChecklistKey & { checked: boolean };
    checked = body.checked
      ? [{ trackId: body.trackId, position: body.position, bookCode: body.bookCode, chapter: body.chapter }]
      : [];
    return route.fulfill({ json: { checklist: payload("manual", 1, checked).checklist } });
  });

  await page.goto("/");
  await page.locator(".checklist-check").first().click();
  await expect(page.locator(".checklist-check").first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#checklist-message")).toContainText("Saved on this device");
  await expect.poll(() => attempts).toBe(1);

  online = true;
  await page.reload();
  await expect.poll(() => attempts).toBe(2);
  await expect.poll(() => checked).toEqual([{
    trackId: first.trackId, position: first.position, bookCode: first.bookCode, chapter: first.chapter,
  }]);
  await expect.poll(() => page.evaluate(() => localStorage.getItem("read-the-bible-checklist-queue"))).toBeNull();
  await page.reload();
  await expect(page.locator(".checklist-check").first()).toHaveAttribute("aria-pressed", "true");
});

test("an installed manual checklist stays pinned when the date rolls over offline", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-08-07T18:00:00Z") });
  let online = true;
  await page.route("**/api/bootstrap", (route) => online
    ? route.fulfill({ json: payload("manual") })
    : route.abort("internetdisconnected"));
  await page.route("**/api/readings**", (route) => route.fulfill({ json: payload("manual") }));
  await page.route("**/api/debug/info", (route) => route.fulfill({ status: 404, body: "Not found" }));
  await page.route("**/api/telemetry/reading-ready", (route) => route.fulfill({ status: 204 }));

  await page.goto("/");
  await expect(page.locator("#checklist-view")).toBeVisible();
  await expect(page.locator(".checklist-reference strong").first()).toHaveText("Genesis 1");
  await expect.poll(() => page.evaluate(async () => {
    const cache = await caches.open("reading-data-v2");
    return (await cache.keys()).length;
  })).toBeGreaterThan(0);

  await page.clock.setFixedTime(new Date("2026-08-08T18:00:00Z"));
  online = false;
  await page.reload();
  await expect(page.locator("#checklist-view")).toBeVisible();
  await expect(page.locator("#checklist-kicker")).toHaveText("Set 1");
  await expect(page.locator(".checklist-reference strong").first()).toHaveText("Genesis 1");
  expect(await page.locator("#chapter-checklist").evaluate((button: HTMLButtonElement) => button.hidden)).toBe(false);
});
