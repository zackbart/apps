import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

const translation = { id: "bsb", shortName: "BSB", name: "Berean Standard Bible", note: "Public domain.", href: "https://berean.bible/" };
const track = { id: "canonical", name: "Bible", summary: "Genesis through Revelation", kind: "finite", length: 365 };
const activePlan = {
  id: "bible-in-a-year", name: "Bible in a Year", shortName: "Bible in a Year", kind: "finite",
  dailyLoad: "Three or four whole chapters each day, in canonical order.", duration: "365 days", shape: "Genesis to Revelation, once", blurb: "Read the whole Bible once in 365 days, from Genesis to Revelation.",
  method: ["Three or four whole chapters each day, in canonical order."], source: null,
  status: "active", startedOn: "2025-08-08", dayPosition: 364, day: 365, totalDays: 365, isFinalDay: true, tracks: [track],
};
const paused = { ...activePlan, status: undefined, isFinalDay: undefined, state: "paused", day: 31, completedOn: null };
const finished = { ...activePlan, status: undefined, isFinalDay: undefined, state: "finished", day: 365, completedOn: "2026-08-07" };
const pausedHorner = {
  ...paused, id:"horner", name:"Grant Horner’s Ten Lists", shortName:"Ten Lists", kind:"repeat",
  dailyLoad:"10 chapters", duration:"Never ends", shape:"10 lists, cycling", totalDays:null,
  tracks:[{ id:"gospels", name:"Gospels", summary:"Matthew through John", kind:"repeat", length:89 }],
  state:"paused", day:31,
};
const reading = (reference: string, chapter: number) => ({
  listId: 1, listName: "Bible", trackName: "Bible", reference, bookCode: "REV", chapter,
  verses: [{ verse: 1, text: "Test verse." }], audio: null,
});
const profile = {
  email: "reader@example.com", emailsEnabled: true, emailContentPreference: "link", fontPreference: "crimson-pro",
  translationPreference: "bsb", translations: [translation], kindleAddresses: [], kindleEnabled: false,
  kindleSenderConfirmed: false, kindleSender: null, timeZone: "America/Los_Angeles", deliveryHour: 6,
  plan: null, planRevision: 8, rewindAvailable: 0, lists: [], onboarding: "completed",
  planStates: [pausedHorner, finished], history: [finished, pausedHorner], finale: null,
};
const bootstrapProfile = { email: profile.email, fontPreference: profile.fontPreference,
  translationPreference: profile.translationPreference, timeZone: profile.timeZone,
  deliveryHour: profile.deliveryHour, onboarding: profile.onboarding, isNewReader: false };

const activePayload = {
  date: "2026-08-07", dateLabel: "August 7, 2026", rewindAvailable: 364, translation,
  readings: [reading("Revelation 19", 19), reading("Revelation 20", 20), reading("Revelation 21", 21), reading("Revelation 22", 22)], plan: activePlan, planRevision: 7,
  planStates: [], history: [], finale: null,
  delivery: { email: true, kindle: false, push: false, hour: 6, timeZone: "America/Los_Angeles" },
  profile: bootstrapProfile,
};
const finalePayload = (delivery = activePayload.delivery) => ({
  ...activePayload, readings: [], plan: null, planRevision: 8, delivery,
  history: [finished], planStates: [finished],
  finale: { ...finished, stats: { days: 365, chapters: 1_189, uniqueBooks: 66 } },
});
const noPlanPayload = { ...activePayload, readings: [], plan: null, planRevision: 8,
  history: [finished, pausedHorner], planStates: [pausedHorner, finished], finale: null };

async function routeCommon(page: Page, bootstrap: unknown): Promise<void> {
  await page.route("**/api/bootstrap", (route) => route.fulfill({ json: bootstrap }));
  await page.route("**/api/debug/info", (route) => route.fulfill({ status: 404, body: "Not found" }));
  await page.route("**/api/telemetry/reading-ready", (route) => route.fulfill({ status: 204 }));
}

test("last-chapter finish waits for the server then reconstructs the finale", async ({ page }) => {
  await routeCommon(page, activePayload);
  await page.route("**/api/profile/plan/finish", async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ planId: "bible-in-a-year", revision: 7 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await route.fulfill({ json: { ok: true, plan: null, planRevision: 8 } });
  });
  await page.route("**/api/readings**", (route) => route.fulfill({ json: finalePayload() }));
  await page.goto("/");
  await expect(page.locator("#finish-callout")).toBeHidden();
  await page.locator("#dock-next").click();
  await page.locator("#dock-next").click();
  await page.locator("#dock-next").click();
  await expect(page.getByRole("button", { name: "Finish the plan" })).toBeVisible();
  await page.getByRole("button", { name: "Finish the plan" }).click();
  await expect(page.locator("#reading-view")).toBeVisible();
  await expect(page.getByRole("heading", { name: "You finished." })).toBeVisible();
  await expect(page.locator("#finale-stats")).toContainText("1,189");
  await expect(page.locator("#finale-delivery")).toContainText("Email delivery pauses here");
  await expect(page.locator("#plan-ledger")).toBeHidden();
  await expect(page.locator("#dock")).toBeHidden();
  await expect(page.locator("#audio-player")).toBeHidden();
});

for (const [name, delivery, expected] of [
  ["none", { email:false, kindle:false, push:false, hour:6, timeZone:"America/Los_Angeles" }, null],
  ["email", { email:true, kindle:false, push:false, hour:6, timeZone:"America/Los_Angeles" }, "Email delivery pauses"],
  ["Kindle", { email:false, kindle:true, push:false, hour:7, timeZone:"America/New_York" }, "Kindle delivery pauses"],
  ["all", { email:true, kindle:true, push:true, hour:8, timeZone:"America/Los_Angeles" }, "Email, Kindle, and notifications"],
] as const) {
  test(`finale derives ${name} delivery copy and survives reload`, async ({ page }) => {
    await routeCommon(page, finalePayload(delivery));
    await page.goto("/");
    const copy = page.locator("#finale-delivery");
    if (expected === null) await expect(copy).toBeHidden(); else await expect(copy).toContainText(expected);
    await page.reload();
    await expect(page.getByRole("heading", { name: "You finished." })).toBeVisible();
  });
}

test("no-plan history opens the selected paused day and selected finished restart", async ({ page }) => {
  await routeCommon(page, noPlanPayload);
  await page.route("**/api/profile", (route) => route.fulfill({ json: profile }));
  let restartBody: Record<string, unknown> | null = null;
  await page.route("**/api/profile/plan/restart", (route) => {
    restartBody = route.request().postDataJSON();
    return route.fulfill({ json: { ok:true, planRevision:9 } });
  });
  await page.route("**/api/readings**", (route) => route.fulfill({ json: { ...activePayload, planRevision:9, plan:{ ...activePlan, day:1, dayPosition:0, isFinalDay:false } } }));
  await page.goto("/");
  await page.getByRole("button", { name: /Ten Lists.*Paused at day 31.*Resume/ }).click();
  await expect(page.getByRole("dialog", { name:"Reading plans" }).getByRole("heading", { name:"Grant Horner’s Ten Lists" })).toBeVisible();
  await expect(page.getByRole("dialog", { name:"Reading plans" }).getByRole("button", { name:"Resume at day 31" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('#plan-history-rows [data-history-plan="horner"]')).toHaveCount(1);
  const finishedYear = page.getByRole("button", { name:/Bible in a Year.*Finished.*Read again/ });
  await finishedYear.click();
  await expect(page.locator("#history-restart-question")).toContainText("Bible in a Year");
  await page.getByRole("button", { name:"Cancel" }).click();
  await expect(finishedYear).toBeFocused();
  await finishedYear.click();
  await expect(page.locator("#history-restart-question")).toContainText("Bible in a Year");
  await page.getByRole("button", { name:"Restart from day one" }).click();
  await expect.poll(() => restartBody).not.toBeNull();
  expect(restartBody).toMatchObject({ planId:"bible-in-a-year", revision:8 });
});

test("finale remains accessible at 320px across themes and reduced motion", async ({ page }) => {
  await routeCommon(page, finalePayload());
  await page.setViewportSize({ width:320, height:700 });
  await page.emulateMedia({ reducedMotion:"reduce" });
  await page.goto("/");
  for (const theme of ["paper", "sepia", "night"] as const) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    await expect(page.getByRole("button", { name:"Choose what’s next" })).toBeInViewport();
    if (process.env.LEDGER_SCREENSHOTS) await page.screenshot({ path:`/tmp/brs-issue-86-screenshots/finale-${theme}-320.png`, fullPage:true });
  }
  await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toBeVisible();
});
