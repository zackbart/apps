import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

type PlanKind = "repeat" | "finite";

const payload = (kind: PlanKind, day: number, totalDays: number | null, count: number) => ({
  date: "2026-08-07",
  dateLabel: "August 7, 2026",
  rewindAvailable: Math.max(0, day - 1),
  translation: {
    id: "bsb", shortName: "BSB", name: "Berean Standard Bible",
    note: "Public domain.", href: "https://berean.bible/",
  },
  readings: Array.from({ length: count }, (_, index) => ({
    listId: index === 0 ? 42 : index + 10,
    listName: kind === "repeat" ? `List ${index + 1}` : "Chronological reading",
    trackName: kind === "repeat" ? `List ${index + 1}` : "Chronological reading",
    reference: index === count - 1 && day === totalDays ? "Revelation 22" : `Genesis ${index + 1}`,
    bookCode: index === count - 1 && day === totalDays ? "REV" : "GEN",
    chapter: index + 1,
    verses: [{ verse: 1, text: "Test verse." }],
    audio: null,
  })),
  plan: {
    id: kind === "repeat" ? "horner" : "chronological",
    name: kind === "repeat" ? "Professor Grant Horner’s Bible-Reading System" : "The Bible in a Year, Chronologically",
    shortName: kind === "repeat" ? "Horner" : "Chronological",
    kind,
    dailyLoad: `${count} chapters`, duration: kind === "repeat" ? "Ongoing" : "365 days",
    shape: "Test shape", blurb: "Test plan", method: [],
    attribution: kind === "repeat" ? "Professor Grant Horner" : "Curated for Read the Bible",
    source: kind === "repeat" ? "/about" : null,
    status: "active", dayPosition: day - 1, day, totalDays,
    tracks: Array.from({ length: count }, (_, index) => ({
      id: `track-${index}`, name: `List ${index + 1}`, summary: "", kind, length: totalDays ?? 89,
    })),
  },
  planRevision: 1,
  profile: {
    email: "reader@example.com", fontPreference: "crimson-pro", translationPreference: "bsb",
    timeZone: "America/Los_Angeles", deliveryHour: 6,
  },
});

const install = async (page: Page, data: ReturnType<typeof payload>) => {
  await page.route("**/api/bootstrap", (route) => route.fulfill({ json: data }));
  await page.route("**/api/readings**", (route) => route.fulfill({ json: data }));
  await page.route("**/api/debug/info", (route) => route.fulfill({ status: 404, body: "Not found" }));
  await page.route("**/api/telemetry/reading-ready", (route) => route.fulfill({ status: 204 }));
};

const capture = async (page: Page, name: string, theme: "paper" | "sepia" | "night") => {
  if (!process.env.LEDGER_SCREENSHOTS) return;
  await page.setViewportSize({ width: 320, height: 700 });
  await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
  await page.screenshot({ path: `/tmp/brs-issue-81-screenshots/${name}-${theme}-320.png`, fullPage: true });
};

test("repeating Ledger is unfilled and navigates to the unified plan page", async ({ page }) => {
  await install(page, payload("repeat", 47, null, 10));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");

  const ledger = page.getByRole("button", { name: /Horner.*day 47.*cycling.*plan.*place/i });
  await expect(ledger).toBeVisible();
  await expect(page.locator("#chapter-list")).toHaveText("Today");
  await expect(page.locator("#ledger-place")).toHaveText("Day 47 · cycling");
  await expect(page.locator("#ledger-progress")).toHaveAttribute("x2", "0");
  await capture(page, "horner", "paper");
  await ledger.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/plan$/);
  await expect(page.locator("#place-sheet")).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Your reading plan and place" })).toHaveCount(0);
});

test("repeating track save restores day controls after authoritative reload", async ({ page }) => {
  const reading = payload("repeat", 47, null, 10);
  const profile = {
    ...reading.profile,
    emailsEnabled: false, emailContentPreference: "link", translations: [], kindleAddresses: [],
    kindleEnabled: false, kindleSenderConfirmed: false, kindleSender: null,
    date: reading.date, plan: { ...reading.plan, startedOn: "2026-06-22" }, planRevision: 4,
    rewindAvailable: 46,
    lists: reading.plan.tracks.map((track, index) => ({
      id: index + 1, trackId: track.id, name: track.name, position: 0,
      options: [{ position: 0, reference: "Genesis 1" }, { position: 1, reference: "Genesis 2" }],
    })),
  };
  let profileReads = 0;
  await page.route("**/api/profile", route => {
    const read = profileReads++;
    return route.fulfill({ json: {
      ...profile,
      planRevision: 4 + read,
      plan: { ...profile.plan, dayPosition: 46 + Math.max(0, read - 1), day: 47 + Math.max(0, read - 1) },
    } });
  });
  let positionWrites = 0;
  await page.route("**/api/profile/positions", route => positionWrites++ === 0
    ? route.fulfill({ json: { ok: true, date: reading.date, planId: "horner", planRevision: 5 } })
    : route.fulfill({ status: 409, json: { code: "stale_plan_state", error: "The reading plan changed." } }));
  await page.goto("/plan");
  await expect(page.locator("#day-back")).toBeEnabled();
  // The native select is intentionally transparent beneath the drawn picker.
  await page.locator("#track-fields select").first().selectOption("1", { force: true });
  await page.getByRole("button", { name: "Save starting chapters" }).click();
  await expect(page.locator("#tracks-message")).toHaveText("Starting chapters saved.");
  await expect(page.locator("#day-back")).toBeEnabled();
  await expect(page.locator("#day-forward")).toBeDisabled();

  await page.locator("#track-fields select").first().selectOption("1", { force: true });
  await page.getByRole("button", { name: "Save starting chapters" }).click();
  await expect(page.locator("#tracks-message")).not.toHaveText("Saving…");
  await expect(page.locator("#tracks-message")).toHaveText("Your plan changed elsewhere. Starting chapters were refreshed.");
  await expect(page.locator("#day-message")).toHaveText("Your plan changed elsewhere. This page has been refreshed.");
  await expect(page.locator("#day-number")).toHaveText("Day 48");
  await expect(page.locator("#day-back")).toBeEnabled();
});

for (const day of [47, 364, 365]) {
  test(`finite Ledger renders exact progress on day ${day}`, async ({ page }) => {
    const count = day === 365 ? 1 : 3;
    await install(page, payload("finite", day, 365, count));
    await page.goto("/");

    const ledger = page.locator("#plan-ledger");
    await expect(ledger).toHaveAttribute("aria-label", new RegExp(`day ${day} of 365`, "i"));
    await expect(page.locator("#ledger-place")).toHaveText(`Day ${day} · 365`);
    const progress = Number(await page.locator("#ledger-progress").getAttribute("x2"));
    expect(progress).toBeCloseTo(day / 365 * 100, 4);
    await capture(page, `finite-day-${day}`, day === 47 ? "sepia" : day === 364 ? "night" : "paper");

    await page.locator("#dock-where").click();
    await expect(page.getByRole("dialog", { name: "Today’s chapters" })).toBeVisible();
    await expect(page.locator("#day-sheet .sheet-title h2")).toHaveText("Today’s reading");
    await expect(page.locator("#day-list .sheet-row")).toHaveCount(count);
    await expect(page.locator("#day-sheet-meta")).toHaveText(`Day ${day}`);
    if (count === 1) {
      await expect(page.locator("#dock-prev")).toBeDisabled();
      await expect(page.locator("#dock-next")).toBeDisabled();
    }
  });
}

test("day sheet numbers rows by ordinal for a two-chapter day", async ({ page }) => {
  await install(page, payload("finite", 20, 365, 2));
  await page.goto("/");
  await page.locator("#dock-where").click();
  await expect(page.locator("#day-list .number")).toHaveText(["01", "02"]);
  await page.locator("#day-list .sheet-row").nth(1).click();
  await expect(page.locator("#dock-count")).toHaveText("2/2");
  await expect(page.locator("#chapter-sub")).toHaveText("Chapter 2 of 2 · Chronological reading · Berean Standard Bible");
});
