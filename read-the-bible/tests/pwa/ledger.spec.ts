import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

type PlanKind = "repeat" | "finite";
type Controls = { shiftDays: boolean; startingPositions: boolean; restart: boolean };

const payload = (
  kind: PlanKind,
  day: number,
  totalDays: number | null,
  count: number,
  revision = 1,
  controls: Controls | undefined = kind === "repeat"
    ? { shiftDays: true, startingPositions: true, restart: false }
    : { shiftDays: true, startingPositions: false, restart: true },
) => ({
  date: "2026-08-07",
  dateLabel: "August 7, 2026",
  rewindAvailable: Math.max(0, day - 1),
  translation: {
    id: "bsb", shortName: "BSB", name: "Berean Standard Bible",
    note: "Public domain.", href: "https://berean.bible/",
  },
  readings: Array.from({ length: count }, (_, index) => ({
    listId: index + 1,
    listName: kind === "repeat" ? `List ${index + 1}` : "Canonical reading",
    planId: kind === "repeat" ? "horner" : "bible-in-a-year",
    trackId: kind === "repeat" ? `track-${index}` : "canonical",
    trackName: kind === "repeat" ? `List ${index + 1}` : "Canonical reading",
    position: day - 1,
    reference: index === count - 1 && day === totalDays ? "Revelation 22" : `Genesis ${index + 1}`,
    bookCode: index === count - 1 && day === totalDays ? "REV" : "GEN",
    chapter: index + 1,
    verses: [{ verse: 1, text: "Test verse." }],
    audio: null,
  })),
  plan: {
    id: kind === "repeat" ? "horner" : "bible-in-a-year",
    name: kind === "repeat" ? "Grant Horner’s Ten Lists" : "Bible in a Year",
    shortName: kind === "repeat" ? "Ten Lists" : "Bible in a Year",
    kind,
    dailyLoad: `${count} chapters`, duration: kind === "repeat" ? "Never ends" : "365 days",
    shape: "Test shape", blurb: "Test plan", method: [], source: null,
    status: "active", startedOn: "2026-08-07", dayPosition: day - 1, day, totalDays,
    ...(controls ? { controls } : {}),
    tracks: Array.from({ length: count }, (_, index) => ({
      id: kind === "repeat" ? `track-${index}` : "canonical",
      name: `List ${index + 1}`, summary: "", kind, length: totalDays ?? 89,
    })),
  },
  planRevision: revision,
  profile: {
    email: "reader@example.com", fontPreference: "crimson-pro", translationPreference: "bsb",
    timeZone: "America/Los_Angeles", deliveryHour: 6, onboarding: "completed", isNewReader: false,
  },
});

const install = async (page: Page, get: () => ReturnType<typeof payload>) => {
  await page.route("**/api/bootstrap", (route) => route.fulfill({ json: get() }));
  await page.route("**/api/readings**", (route) => route.fulfill({ json: get() }));
  await page.route("**/api/debug/info", (route) => route.fulfill({ status: 404, body: "Not found" }));
  await page.route("**/api/telemetry/reading-ready", (route) => route.fulfill({ status: 204 }));
};

const rejectDeviceCache = (page: Page): Promise<void> => page.addInitScript(() => {
  CacheStorage.prototype.open = () => Promise.reject(new Error("Device cache unavailable"));
});

test("repeat Day 1 stages forward, saves once with exact CAS, and keeps plan management off Home", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await rejectDeviceCache(page);
  let current = payload("repeat", 1, null, 10, 4);
  await install(page, () => current);
  const writes: Record<string, unknown>[] = [];
  await page.route("**/api/profile/progress", (route) => {
    writes.push(route.request().postDataJSON());
    current = payload("repeat", 3, null, 10, 5);
    return route.fulfill({ json: current });
  });
  await page.goto("/");

  await expect(page.locator("#plan-ledger")).not.toHaveAttribute("role", "button");
  await expect(page.locator("#plan-flow, [data-plan-card]")).toHaveCount(0);
  await expect(page.locator("#finale-restart-open, #plan-history, #history-restart-confirm")).toHaveCount(0);
  await page.locator("#today-date").click();
  const dialog = page.getByRole("dialog", { name: "Adjust your reading place" });
  await expect(dialog).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.locator("#place-back")).toBeDisabled();
  await expect(page.locator("#place-boundary")).toHaveText("Day 1 is the beginning of this plan.");
  await page.locator("#place-forward").click();
  await page.locator("#place-forward").click();
  await expect(page.locator("#place-shift")).toHaveText("2 days forward");
  await expect(page.locator("#place-context")).toHaveText("Day 3 · cycling");
  expect(writes).toHaveLength(0);
  await page.getByRole("button", { name: "Save 2 days forward" }).click();

  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toEqual({ planId: "horner", revision: 4, days: 2 });
  await expect(dialog).toBeHidden();
  await expect(page.locator("#ledger-place")).toHaveText("Day 3 · cycling");
});

test("a dismissed in-flight save keeps its lock and applies the one committed response", async ({ page }) => {
  let current = payload("repeat", 8, null, 10, 4);
  await install(page, () => current);
  let writes = 0;
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/profile/progress", async (route) => {
    writes += 1;
    await delayed;
    current = payload("repeat", 9, null, 10, 5);
    return route.fulfill({ json: current });
  });
  await page.goto("/");
  await page.locator("#today-date").click();
  await page.locator("#place-forward").click();
  await page.getByRole("button", { name: "Save 1 day forward" }).click();

  await expect.poll(() => writes).toBe(1);
  await expect(page.locator("#place-cancel")).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Adjust your reading place" })).toBeHidden();
  await expect(page.locator("#today-date")).toBeDisabled();
  await page.locator("#today-date").evaluate((button: HTMLButtonElement) => button.click());
  expect(writes).toBe(1);

  release();
  await expect(page.locator("#ledger-place")).toHaveText("Day 9 · cycling");
  await expect(page.locator("#today-date")).toBeEnabled();
  expect(writes).toBe(1);
});

test("finite controls stop at Day 1 and at the final day", async ({ page }) => {
  let current = payload("finite", 1, 365, 3);
  await install(page, () => current);
  await page.goto("/");
  await page.locator("#today-date").click();
  await expect(page.locator("#place-back")).toBeDisabled();
  await expect(page.locator("#place-forward")).toBeEnabled();
  await expect(page.locator("#place-boundary")).toHaveText("Day 1 is the beginning of this plan.");
  await page.locator("#place-cancel").click();

  current = payload("finite", 365, 365, 1, 2);
  await page.reload();
  await page.locator("#today-date").click();
  await expect(page.locator("#place-forward")).toBeDisabled();
  await expect(page.locator("#place-back")).toBeEnabled();
  await expect(page.locator("#place-boundary")).toHaveText("Day 365 is the last day.");
});

test("a forged stale response is ignored in favor of authoritative bootstrap state", async ({ page }) => {
  await rejectDeviceCache(page);
  let current = payload("repeat", 5, null, 10, 6);
  await install(page, () => current);
  let body: Record<string, unknown> | null = null;
  await page.route("**/api/profile/progress", (route) => {
    body = route.request().postDataJSON();
    current = payload("repeat", 9, null, 10, 7);
    return route.fulfill({
      status: 409,
      json: { error: "Forged stale state", rewindAvailable: 999, planRevision: 999, plan: { day: 999 } },
    });
  });
  await page.goto("/");
  await page.locator("#today-date").click();
  await page.locator("#place-back").click();
  await page.getByRole("button", { name: "Save 1 day back" }).click();

  await expect.poll(() => body).not.toBeNull();
  expect(body).toEqual({ planId: "horner", revision: 6, days: -1 });
  await expect(page.locator("#place-message")).toHaveText("Your plan changed elsewhere. Today’s reading has been refreshed.");
  await expect(page.locator("#place-shift")).toHaveText("Today");
  await expect(page.locator("#place-context")).toHaveText("Day 9 · cycling");
  await expect(page.locator("#ledger-place")).toHaveText("Day 9 · cycling");
  await expect(page.locator("#place-back")).toBeEnabled();
});

test("old cached payloads without controls retain the safe plan-kind defaults", async ({ page }) => {
  const old = payload("finite", 364, 365, 3, 3, undefined);
  delete (old.plan as Record<string, unknown>).controls;
  await install(page, () => old);
  await page.goto("/");

  await expect(page.locator("#today-date")).toBeEnabled();
  await page.locator("#today-date").click();
  await expect(page.locator("#place-back")).toBeEnabled();
  await expect(page.locator("#place-forward")).toBeEnabled();
  await page.locator("#place-forward").click();
  await expect(page.locator("#place-forward")).toBeDisabled();
  await expect(page.locator("#place-boundary")).toHaveText("Day 365 is the last day.");
});

test("a plan that disables shifting exposes no day mutation control", async ({ page }) => {
  const locked = payload("repeat", 12, null, 10, 3, {
    shiftDays: false, startingPositions: true, restart: false,
  });
  await install(page, () => locked);
  await page.goto("/");
  await expect(page.locator("#today-date")).toBeDisabled();
  await expect(page.locator("#place-sheet")).toBeHidden();
});

test("repeat shifts cap both directions at the API's 3,650-day request limit", async ({ page }) => {
  const current = payload("repeat", 5_001, null, 10, 3);
  await install(page, () => current);
  await page.goto("/");
  await page.locator("#today-date").click();

  await page.evaluate(() => {
    const back = document.getElementById("place-back") as HTMLButtonElement;
    for (let index = 0; index < 3_651; index += 1) back.click();
  });
  await expect(page.locator("#place-shift")).toHaveText("3,650 days back");
  await expect(page.locator("#place-back")).toBeDisabled();
  await expect(page.locator("#place-boundary")).toHaveText("You can move up to 3,650 days at a time.");

  await page.locator("#place-cancel").click();
  await page.locator("#today-date").click();
  await page.evaluate(() => {
    const forward = document.getElementById("place-forward") as HTMLButtonElement;
    for (let index = 0; index < 3_651; index += 1) forward.click();
  });
  await expect(page.locator("#place-shift")).toHaveText("3,650 days forward");
  await expect(page.locator("#place-forward")).toBeDisabled();
  await expect(page.locator("#place-boundary")).toHaveText("You can move up to 3,650 days at a time.");
});

test("day sheet numbers rows by ordinal for a two-chapter day", async ({ page }) => {
  const current = payload("finite", 20, 365, 2);
  await install(page, () => current);
  await page.goto("/");
  await page.locator("#dock-where").click();
  await expect(page.locator("#day-list .number")).toHaveText(["01", "02"]);
  await page.locator("#day-list .sheet-row").nth(1).click();
  await expect(page.locator("#dock-count")).toHaveText("2/2");
  await expect(page.locator("#chapter-sub")).toHaveText("Chapter 2 of 2 · Canonical reading · Berean Standard Bible");
});
