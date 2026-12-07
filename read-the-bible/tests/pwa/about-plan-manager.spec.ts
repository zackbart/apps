import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

const active = {
  id: "horner", name: "Grant Horner’s Ten Lists", shortName: "Ten Lists", kind: "repeat",
  dailyLoad: "10 chapters", duration: "Never ends", shape: "10 lists, cycling", blurb: "Ten chapters.",
  method: ["Ten lists run side by side."], attribution: "Professor Grant Horner", source: "https://example.test/guide",
  status: "active", startedOn: "2026-01-01", dayPosition: 6, day: 7, totalDays: null,
  controls: { shiftDays: true, startingPositions: true, restart: false },
  tracks: [{ id: "gospels", name: "Gospels", summary: "Matthew through John", kind: "repeat", length: 89 }],
};
const horner = {
  id: active.id, name: active.name, shortName: active.shortName, kind: active.kind,
  dailyLoad: active.dailyLoad, duration: active.duration, shape: active.shape, blurb: active.blurb,
  method: active.method, attribution: active.attribution, source: active.source, totalDays: null,
  controls: active.controls, tracks: active.tracks, state: "active", day: 7, completedOn: null,
};
const year = {
  id: "bible-in-a-year", name: "Bible in a Year", shortName: "Bible in a Year", kind: "finite",
  dailyLoad: "Three or four chapters", duration: "365 days", shape: "Genesis to Revelation, once",
  blurb: "Read the whole Bible once in 365 days.", method: ["Read straight through."], source: null,
  totalDays: 365, controls: { shiftDays: true, startingPositions: false, restart: true },
  tracks: [{ id: "canonical", name: "Bible", summary: "Genesis through Revelation", kind: "finite", length: 365 }],
  state: "new", day: null, completedOn: null,
};

const profile = (overrides: Record<string, unknown> = {}) => ({
  email: null, emailsEnabled: false, emailContentPreference: "link", fontPreference: "lexend",
  translationPreference: "bsb", translations: [], kindleAddresses: [], kindleEnabled: false,
  kindleSenderConfirmed: false, kindleSender: null, timeZone: "America/Los_Angeles", deliveryHour: 5,
  plan: active, planRevision: 4, rewindAvailable: 6, lists: [], history: [], finale: null, onboarding: "completed",
  planStates: [horner, year], ...overrides,
});

const routeProfile = async (page: Page, get: () => Record<string, unknown>): Promise<void> => {
  await page.route("**/api/profile", (route) => route.fulfill({ json: get() }));
};

test("compact controls do nothing until changed and More info returns directly to its opener", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  let puts = 0;
  await routeProfile(page, () => profile());
  await page.route("**/api/profile/plan", (route) => { puts += 1; return route.fulfill({ json: { ok: true } }); });
  await page.goto("/about#plans");

  const rows = page.locator(".about-plan-row");
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toHaveCSS("min-height", "44px");
  await expect(page.locator("#about-plan-horner")).toBeChecked();
  await expect(page.locator('[data-about-plan="horner"] [data-about-plan-state]')).toHaveText("Current · day 7");
  await expect(page.locator('[data-about-plan="bible-in-a-year"] [data-about-plan-state]')).toHaveText("Not started");
  const save = page.getByRole("button", { name: "Save active plan" });
  await expect(save).toBeDisabled();
  await save.evaluate((button: HTMLButtonElement) => button.click());
  expect(puts).toBe(0);

  const info = page.getByRole("button", { name: "More info about Bible in a Year" });
  await info.click();
  const dialog = page.getByRole("dialog", { name: "Reading plans" });
  await expect(dialog.getByRole("heading", { name: "Bible in a Year" })).toBeFocused();
  await expect(dialog.locator('[data-plan-view="catalog"]')).toBeHidden();
  await expect(dialog.getByRole("button", { name: /Read Bible in a Year|Resume/ })).toHaveCount(0);
  await page.goBack();
  await expect(dialog).toBeHidden();
  await expect(info).toBeFocused();
});

test("rapid More info requests are latest-wins with one history entry and the latest opener", async ({ page }) => {
  let profileReads = 0;
  let profileResponses = 0;
  const releases: Array<() => void> = [];
  await page.route("**/api/profile", async (route) => {
    profileReads += 1;
    if (profileReads > 1) await new Promise<void>((resolve) => releases.push(resolve));
    await route.fulfill({ json: profile() });
    profileResponses += 1;
  });
  await page.goto("/about");
  await expect(page.locator("#about-plan-fields")).toBeEnabled();
  const historyBefore = await page.evaluate(() => history.length);
  const hornerInfo = page.getByRole("button", { name: "More info about Grant Horner’s Ten Lists" });
  const yearInfo = page.getByRole("button", { name: "More info about Bible in a Year" });

  await hornerInfo.click();
  await yearInfo.click();
  await expect.poll(() => releases.length).toBe(2);
  releases[1]();

  const dialog = page.getByRole("dialog", { name: "Reading plans" });
  await expect(dialog.getByRole("heading", { name: "Bible in a Year" })).toBeFocused();
  await expect.poll(() => page.evaluate(() => history.length)).toBe(historyBefore + 1);
  releases[0]();
  await expect.poll(() => profileResponses).toBe(3);
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(dialog.getByRole("heading", { name: "Bible in a Year" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => history.length)).toBe(historyBefore + 1);

  await dialog.getByRole("button", { name: "Done" }).first().click();
  await expect(dialog).toBeHidden();
  await expect(yearInfo).toBeFocused();
  await expect.poll(() => page.evaluate(() => history.state?.planFlow ?? null)).toBeNull();
  await expect(page).toHaveURL(/\/about$/);
});

test("Save sends the exact CAS request and resumes a paused plan", async ({ page }) => {
  let current = profile({
    planStates: [horner, { ...year, state: "paused", day: 12 }],
  });
  let body: Record<string, unknown> | null = null;
  await routeProfile(page, () => current);
  await page.route("**/api/profile/plan", async (route) => {
    body = route.request().postDataJSON();
    current = profile({
      plan: { ...active, ...year, status: "active", startedOn: "2026-02-01", dayPosition: 11, day: 12 },
      planRevision: 5,
      planStates: [{ ...horner, state: "paused" }, { ...year, state: "active", day: 12 }],
    });
    return route.fulfill({ json: { ok: true, planRevision: 5 } });
  });
  await page.goto("/about");
  await expect(page.locator('[data-about-plan="bible-in-a-year"] [data-about-plan-state]')).toHaveText("Paused · day 12");
  await page.locator("#about-plan-bible-in-a-year").check();
  await expect(page.getByRole("button", { name: "Save active plan" })).toBeEnabled();
  await page.getByRole("button", { name: "Save active plan" }).click();
  await expect.poll(() => body).not.toBeNull();
  expect(body).toEqual({ planId: "bible-in-a-year", expectedPlanId: "horner", revision: 4 });
  await expect(page.locator("#about-plan-bible-in-a-year")).toBeChecked();
});

test("a stale switch refreshes the authoritative selection", async ({ page }) => {
  let current = profile();
  let profileReads = 0;
  await routeProfile(page, () => { profileReads += 1; return current; });
  await page.route("**/api/profile/plan", (route) => {
    current = profile({
      plan: { ...active, ...year, status: "active", startedOn: "2026-01-01", dayPosition: 19, day: 20 },
      planRevision: 5,
      planStates: [{ ...horner, state: "paused" }, { ...year, state: "active", day: 20 }],
    });
    return route.fulfill({ status: 409, json: { code: "stale_plan_state" } });
  });
  await page.goto("/about");
  await page.locator("#about-plan-bible-in-a-year").check();
  await page.getByRole("button", { name: "Save active plan" }).click();

  await expect(page.locator("#about-plan-bible-in-a-year")).toBeChecked();
  await expect(page.locator('[data-about-plan="bible-in-a-year"] [data-about-plan-state]')).toHaveText("Current · day 20");
  await expect(page.locator("#about-plan-message")).toHaveText("Your plan changed elsewhere. The current plan has been refreshed.");
  await expect(page.locator("#about-plan-save")).toBeDisabled();
  expect(profileReads).toBeGreaterThanOrEqual(2);
});

test("finished-plan retry keeps one restart request ID while another plan is active", async ({ page }) => {
  const finishedYear = { ...year, state: "finished", day: 365, completedOn: "2026-07-14" };
  let current = profile({ planRevision: 8, planStates: [horner, finishedYear] });
  const bodies: Record<string, unknown>[] = [];
  await routeProfile(page, () => current);
  await page.route("**/api/profile/plan/restart", async (route) => {
    bodies.push(route.request().postDataJSON());
    if (bodies.length === 1) return route.abort("failed");
    current = profile({
      plan: { ...active, ...year, status: "active", startedOn: "2026-08-07", dayPosition: 0, day: 1 },
      planRevision: 9,
      planStates: [{ ...horner, state: "paused" }, { ...year, state: "active", day: 1, completedOn: null }],
    });
    return route.fulfill({ json: { ok: true, planRevision: 9 } });
  });
  await page.goto("/about");
  await expect(page.locator('[data-about-plan="bible-in-a-year"] [data-about-plan-state]')).toHaveText("Finished · starts again at day 1");
  await page.locator("#about-plan-bible-in-a-year").check();
  await page.getByRole("button", { name: "Save active plan" }).click();
  await expect(page.locator("#about-plan-message")).toContainText("Check your connection");
  await page.getByRole("button", { name: "Save active plan" }).click();
  await expect.poll(() => bodies.length).toBe(2);
  expect(bodies[0]).toMatchObject({ planId: "bible-in-a-year", revision: 8 });
  expect(bodies[1]).toEqual(bodies[0]);
  expect(bodies[0].requestId).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page.locator("#about-plan-bible-in-a-year")).toBeChecked();
});
