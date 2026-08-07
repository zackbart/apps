import { expect, test, type Page } from "@playwright/test";

const active = {
  id: "horner", name: "Grant Horner’s Ten Lists", shortName: "Ten Lists", kind: "repeat",
  dailyLoad: "10 chapters", duration: "Never ends", shape: "10 lists, cycling", blurb: "Ten chapters.",
  method: ["Ten lists run side by side."], attribution: "Professor Grant Horner", source: "https://example.test/guide",
  status: "active", startedOn: "2026-01-01", dayPosition: 6, day: 7, totalDays: null,
  tracks: [{ id: "gospels", name: "Gospels", summary: "Matthew through John", kind: "repeat", length: 89 }],
};
const catalogActive = {
  id: active.id, name: active.name, shortName: active.shortName, kind: active.kind,
  dailyLoad: active.dailyLoad, duration: active.duration, shape: active.shape, blurb: active.blurb,
  method: active.method, attribution: active.attribution, source: active.source, totalDays: null,
  tracks: active.tracks, state: "active", day: 7, completedOn: null,
};
const gospels = {
  id: "gospels", name: "The Gospels in 89 Days", shortName: "The Gospels", kind: "finite",
  dailyLoad: "1 chapter", duration: "89 days", shape: "Start to finish, once", blurb: "Matthew through John.",
  method: ["Four accounts, read straight through."], attribution: "Curated for Read the Bible", source: null,
  totalDays: 89, tracks: [{ id: "gospels", name: "Gospels", summary: "Matthew, Mark, Luke, John", kind: "finite", length: 89 }],
  state: "new", day: null, completedOn: null,
};
const psalms = {
  id: "psalms", name: "Psalms & Proverbs, Daily", shortName: "Psalms & Proverbs", kind: "repeat",
  dailyLoad: "2 chapters", duration: "Never ends", shape: "2 lists, cycling", blurb: "A psalm and Proverbs.",
  method: ["Two lists cycle."], attribution: "Curated for Read the Bible", source: null, totalDays: null,
  tracks: [], state: "paused", day: 31, completedOn: null,
};
const profile = {
  email: null, emailsEnabled: false, emailContentPreference: "link", fontPreference: "lexend",
  translationPreference: "bsb", translations: [], kindleAddresses: [], kindleEnabled: false,
  kindleSenderConfirmed: false, kindleSender: null, timeZone: "America/Los_Angeles", deliveryHour: 5,
  plan: active, planRevision: 4, rewindAvailable: 6, lists: [], planStates: [catalogActive, gospels, psalms],
};

const open = async (page: Page): Promise<void> => {
  await page.route("**/api/profile", (route) => route.fulfill({ json: profile }));
  await page.goto("/plan");
  await page.getByRole("button", { name: /Change plan/ }).click();
};

test("restores scroll and focus through internal and browser Back while isolating the modal", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page);
  const dialog = page.getByRole("dialog", { name: "Reading plans" });
  const sheetBody = dialog.locator("[data-sheet-body]");
  const card = dialog.getByRole("button", { name: /The Gospels in 89 Days/ });
  expect(await card.getAttribute("aria-current")).toBeNull();
  await expect(dialog.getByRole("button", { name: /Grant Horner/ })).toHaveAttribute("aria-current", "true");
  await expect(page.locator("main")).toHaveJSProperty("inert", true);
  await expect(page.locator("header")).toHaveJSProperty("inert", true);
  expect(await page.locator("body > :not(#plan-flow)").evaluateAll((nodes) =>
    nodes.every((node) => (node as HTMLElement).inert))).toBe(true);

  const done = dialog.getByRole("button", { name: "Done" });
  const lastCard = dialog.getByRole("button", { name: /Psalms & Proverbs/ });
  await lastCard.focus(); await page.keyboard.press("Tab"); await expect(done).toBeFocused();
  await page.keyboard.press("Shift+Tab"); await expect(lastCard).toBeFocused();

  await sheetBody.evaluate((node) => { node.scrollTop = 90; });
  await card.evaluate((node: HTMLButtonElement) => node.click());
  await expect(dialog.getByRole("heading", { name: "The Gospels in 89 Days" })).toBeFocused();
  await sheetBody.evaluate((node) => { node.scrollTop = 170; });
  await dialog.getByRole("button", { name: "Read The Gospels" }).evaluate((node: HTMLButtonElement) => node.click());
  await expect(dialog.getByRole("heading", { name: "Read The Gospels instead?" })).toBeFocused();
  await sheetBody.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await expect(dialog.getByText("The line", { exact: true })).toBeVisible();
  await expect.poll(async () => {
    const box = await dialog.getByRole("button", { name: "Start The Gospels" }).boundingBox();
    return box ? box.y + box.height : Infinity;
  }).toBeLessThanOrEqual(568);

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog.getByRole("button", { name: "Read The Gospels" })).toBeFocused();
  expect(await sheetBody.evaluate((node) => node.scrollTop)).toBe(170);
  await dialog.locator("[data-plan-back]").first().click();
  await expect(card).toBeFocused();
  expect(await sheetBody.evaluate((node) => node.scrollTop)).toBe(90);

  await card.evaluate((node: HTMLButtonElement) => node.click());
  await page.goBack();
  await expect(card).toBeFocused();
  expect(await sheetBody.evaluate((node) => node.scrollTop)).toBe(90);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await dialog.evaluate((node) => getComputedStyle(node).transitionDuration)).toBe("0s");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /Change plan/ })).toBeFocused();
  await expect(page.locator("main")).toHaveJSProperty("inert", false);
});

test("a stale switch refreshes the selected detail and a delayed success commits once", async ({ page }) => {
  let profileReads = 0;
  let puts = 0;
  const refreshed = { ...profile, planRevision: 5, planStates: [catalogActive, { ...gospels, state: "paused", day: 12 }, psalms] };
  await page.route("**/api/profile", (route) => {
    profileReads += 1;
    return route.fulfill({ json: profileReads > 2 ? refreshed : profile });
  });
  await page.route("**/api/profile/plan", async (route) => {
    puts += 1;
    if (puts === 1) return route.fulfill({ status: 409, json: { code: "stale_plan_state" } });
    await new Promise((resolve) => setTimeout(resolve, 150));
    return route.fulfill({ json: { ok: true, plan: { ...active, id: "gospels" }, planRevision: 6 } });
  });
  await page.goto("/plan");
  await page.getByRole("button", { name: /Change plan/ }).click();
  const dialog = page.getByRole("dialog", { name: "Reading plans" });
  await dialog.getByRole("button", { name: /The Gospels in 89 Days/ }).click();
  await dialog.getByRole("button", { name: "Read The Gospels" }).click();
  await dialog.getByRole("button", { name: "Start The Gospels" }).click();
  await expect(dialog.getByText("Your plan changed elsewhere.")).toBeVisible();
  const resume = dialog.getByRole("button", { name: "Resume at day 12" });
  await expect(resume).toBeFocused();
  await resume.click();
  const confirm = dialog.getByRole("button", { name: "Resume it" });
  await confirm.evaluate((node: HTMLButtonElement) => { node.click(); node.click(); });
  await expect.poll(() => puts).toBe(2);
  await page.waitForTimeout(250);
  expect(puts).toBe(2);
});
