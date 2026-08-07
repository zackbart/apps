import { expect, test, type Page } from "@playwright/test";

const active = {
  id: "horner", name: "Grant Horner’s Ten Lists", shortName: "Ten Lists", kind: "repeat",
  dailyLoad: "10 chapters", duration: "Never ends", shape: "10 lists, cycling", blurb: "Ten chapters.",
  method: ["Ten lists run side by side."], attribution: "Professor Grant Horner", source: "https://example.test/guide",
  status: "active", startedOn: "2026-08-07", dayPosition: 0, day: 1, totalDays: null,
  tracks: [{ id: "gospels", name: "Gospels", summary: "Matthew through John", kind: "repeat", length: 89 }],
};
const year = {
  id: "bible-in-a-year", name: "Bible in a Year", shortName: "Bible in a Year", kind: "finite",
  dailyLoad: "Three or four whole chapters each day, in canonical order.", duration: "365 days", shape: "Genesis to Revelation, once", blurb: "Read the whole Bible once in 365 days, from Genesis to Revelation.",
  method: ["Three or four whole chapters each day, in canonical order."], source: null,
  totalDays: 365, tracks: [{ id: "canonical", name: "Bible", summary: "Genesis through Revelation", kind: "finite", length: 365 }],
  state: "new", day: null, completedOn: null,
};
const catalogActive = { ...active, state: "active", completedOn: null };
delete (catalogActive as Record<string, unknown>).status;
delete (catalogActive as Record<string, unknown>).startedOn;
delete (catalogActive as Record<string, unknown>).dayPosition;

const profile = () => ({
  email: null, emailsEnabled: false, emailContentPreference: "link", fontPreference: "crimson-pro",
  translationPreference: "bsb", translations: [], kindleAddresses: [], kindleEnabled: false,
  kindleSenderConfirmed: false, kindleSender: null, timeZone: "America/Los_Angeles", deliveryHour: 5,
  plan: active, planRevision: 1, rewindAvailable: 0, lists: [], onboarding: null,
  planStates: [catalogActive, year],
});

const bootstrap = (switched = false) => {
  const plan = switched ? { ...active, ...year, status: "active", startedOn: "2026-08-07", dayPosition: 0, day: 1 } : active;
  return {
    date: "2026-08-07", dateLabel: "Friday, August 7", rewindAvailable: 0,
    translation: { id: "bsb", name: "Berean Standard Bible", shortName: "BSB", note: "Modern and literal" },
    readings: [{ listId: 1, listName: "Gospels", trackId: "gospels", trackName: "Gospels", position: 0,
      reference: switched ? "Genesis 1" : "Matthew 1", bookCode: switched ? "GEN" : "MAT", chapter: 1,
      verses: [{ verse: 1, text: "The beginning." }], audio: null }],
    plan, planRevision: switched ? 2 : 1,
    profile: { email: null, fontPreference: "crimson-pro", translationPreference: "bsb",
      timeZone: "America/Los_Angeles", deliveryHour: 5, onboarding: null, isNewReader: true },
  };
};

async function arrange(page: Page): Promise<{ puts: () => number }> {
  let switched = false;
  let putCount = 0;
  let firstBootstrap = true;
  let onboarding: "seen" | "completed" | "skipped" | null = null;
  await page.route("**/api/bootstrap", (route) => {
    const data = bootstrap(switched);
    data.profile.isNewReader = firstBootstrap;
    data.profile.onboarding = onboarding;
    firstBootstrap = false;
    return route.fulfill({ json: data });
  });
  await page.route("**/api/profile", (route) => route.fulfill({ json: {
    ...profile(),
    ...(switched ? { plan: bootstrap(true).plan, planRevision: 2, planStates: [
      { ...catalogActive, state: "paused", day: 1 }, { ...year, state: "active", day: 1 },
    ] } : {}),
  } }));
  await page.route("**/api/profile/plan", (route) => {
    putCount += 1; switched = true;
    return route.fulfill({ json: { ok: true, plan: bootstrap(true).plan, planRevision: 2 } });
  });
  await page.route("**/api/onboarding", async (route) => {
    onboarding = (await route.request().postDataJSON()).answer;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/");
  await expect(page.getByRole("dialog", { name: "Reading plans" })).toBeVisible();
  return { puts: () => putCount };
}

test("skip keeps Ten Lists, while abandon stays reopenable", async ({ page }) => {
  const state = await arrange(page);
  const dialog = page.getByRole("dialog", { name: "Reading plans" });
  await expect(dialog.locator("[data-plan-catalog-summary]")).toHaveText("Two curated plans. One cycles indefinitely; one has a last day.");
  await expect(dialog.locator("[data-plan-card]")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("read-the-bible-onboarded"))).toBeNull();
  await page.reload();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Skip — just read" }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem("read-the-bible-onboarded"))).toBe("skipped");
  expect(state.puts()).toBe(0);
  await expect(page.locator("#ledger-name")).toContainText("Ten Lists");
});

test("default advances directly; another plan switches, refreshes, and never stacks sheets", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const state = await arrange(page);
  const dialog = page.getByRole("dialog", { name: "Reading plans" });
  const planProgress = dialog.getByRole("progressbar", { name: "Setup progress" });
  await expect(planProgress).toHaveAttribute("aria-valuenow", "20");
  const planBody = dialog.locator("[data-sheet-body]");
  const catalogScroll = await planBody.evaluate((node) => {
    const spacer = document.createElement("div");
    spacer.dataset.testScroll = "";
    spacer.style.height = "240px";
    node.append(spacer);
    node.scrollTop = 55;
    return node.scrollTop;
  });
  expect(catalogScroll).toBeGreaterThan(0);
  const defaultAction = dialog.getByRole("button", { name: "Read the Ten Lists" });
  await defaultAction.focus();
  await defaultAction.evaluate((node: HTMLButtonElement) => node.click());
  const onboardingDialog = page.getByRole("dialog", { name: "Getting started" });
  await expect(onboardingDialog.getByRole("heading", { name: "Make it yours" })).toBeVisible();
  await expect(onboardingDialog.getByRole("progressbar", { name: "Setup progress" })).toHaveAttribute("aria-valuenow", "40");
  expect(state.puts()).toBe(0);
  expect(await page.locator('.sheet-root[data-state="open"]').count()).toBe(1);

  await onboardingDialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog).toBeVisible();
  await expect(defaultAction).toBeFocused();
  await expect.poll(() => planBody.evaluate((node) => node.scrollTop)).toBe(catalogScroll);
  await expect(planProgress).toHaveAttribute("aria-valuenow", "20");
  const yearScroll = await planBody.evaluate((node) => {
    node.scrollTop = 35;
    return node.scrollTop;
  });
  const yearCard = dialog.getByRole("button", { name: /Bible in a Year/ });
  await yearCard.focus();
  await yearCard.evaluate((node: HTMLButtonElement) => node.click());
  await dialog.getByRole("button", { name: "Read Bible in a Year" }).click();
  await dialog.getByRole("button", { name: "Start Bible in a Year" }).click();
  await expect(page.getByRole("dialog", { name: "Getting started" }).getByRole("heading", { name: "Make it yours" })).toBeVisible();
  expect(state.puts()).toBe(1);
  expect(await page.locator('.sheet-root[data-state="open"]').count()).toBe(1);
  await expect(page.locator("#chapter-reference")).toHaveText("Genesis 1");
  await onboardingDialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog).toBeVisible();
  await expect(yearCard).toBeFocused();
  await expect.poll(() => planBody.evaluate((node) => node.scrollTop)).toBe(yearScroll);
});

test("later steps use the five-step progress and approved Back actions", async ({ page }) => {
  await arrange(page);
  await page.getByRole("dialog", { name: "Reading plans" }).getByRole("button", { name: "Read the Ten Lists" }).click();
  const dialog = page.getByRole("dialog", { name: "Getting started" });
  const progress = dialog.getByRole("progressbar", { name: "Setup progress" });
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByRole("heading", { name: "Save your choices" })).toBeVisible();
  await expect(progress).toHaveAttribute("aria-valuenow", "60");
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Not now" }).click();
  await expect(dialog.getByRole("heading", { name: "Choose a time" })).toBeVisible();
  await expect(progress).toHaveAttribute("aria-valuenow", "80");
  await expect(dialog.getByRole("button", { name: "Continue" })).toBeVisible();
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog.getByRole("heading", { name: "Save your choices" })).toBeVisible();
  await expect(progress).toHaveAttribute("aria-valuenow", "60");
});

test("plan choice fits a short phone on every surface", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await arrange(page);
  const dialog = page.getByRole("dialog", { name: "Reading plans" });
  const action = dialog.getByRole("button", { name: "Read the Ten Lists" });
  const colors = new Set<string>();
  for (const theme of ["paper", "sepia", "night"] as const) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    colors.add(await dialog.evaluate((node) => getComputedStyle(node).backgroundColor));
    const box = await action.boundingBox();
    expect(box && box.y + box.height).toBeLessThanOrEqual(568);
    await testInfo.attach(`plan-${theme}-320x568`, { body: await page.screenshot(), contentType: "image/png" });
  }
  expect(colors.size).toBe(3);
});

test("installed onboarding removes install from the shared progress denominator", async ({ page }) => {
  await page.addInitScript(() => {
    const native = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => query === "(display-mode: standalone)"
      ? { matches: true, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false } as MediaQueryList
      : native(query);
  });
  await arrange(page);
  const plans = page.getByRole("dialog", { name: "Reading plans" });
  await expect(plans.getByRole("progressbar", { name: "Setup progress" })).toHaveAttribute("aria-valuenow", "25");
  await plans.getByRole("button", { name: "Read the Ten Lists" }).click();
  const dialog = page.getByRole("dialog", { name: "Getting started" });
  const progress = dialog.getByRole("progressbar", { name: "Setup progress" });
  await expect(progress).toHaveAttribute("aria-valuenow", "50");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(progress).toHaveAttribute("aria-valuenow", "75");
  await dialog.getByRole("button", { name: "Not now" }).click();
  await expect(progress).toHaveAttribute("aria-valuenow", "100");
});
