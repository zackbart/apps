import { expect, test, type Page } from "@playwright/test";

test.use({ serviceWorkers: "block" });

const translation = { id: "bsb", shortName: "BSB", name: "Berean Standard Bible", note: "Public domain.", href: "https://berean.bible/" };
const track = { id: "gospels", name: "Gospels", summary: "Matthew through John", kind: "finite", length: 89 };
const activePlan = {
  id: "gospels", name: "The Gospels in 89 Days", shortName: "The Gospels", kind: "finite",
  dailyLoad: "1 chapter", duration: "89 days", shape: "Start to finish, once", blurb: "Matthew through John.",
  method: ["Four accounts, read straight through."], attribution: "Curated for Read the Bible", source: null,
  status: "active", startedOn: "2026-05-11", dayPosition: 88, day: 89, totalDays: 89, isFinalDay: true, tracks: [track],
};
const paused = { ...activePlan, status: undefined, isFinalDay: undefined, state: "paused", day: 31, completedOn: null };
const finished = { ...activePlan, status: undefined, isFinalDay: undefined, state: "finished", day: 89, completedOn: "2026-08-07" };
const pausedPsalms = {
  ...paused, id:"psalms", name:"Psalms & Proverbs, Daily", shortName:"Psalms & Proverbs", kind:"repeat",
  dailyLoad:"2 chapters", duration:"Never ends", shape:"2 lists, cycling", totalDays:null,
  tracks:[{ id:"psalms", name:"Psalms", summary:"Psalms", kind:"repeat", length:150 }],
};
const newHorner = {
  ...paused, id:"horner", name:"Grant Horner’s Ten Lists", shortName:"Ten Lists", kind:"repeat",
  dailyLoad:"10 chapters", duration:"Never ends", shape:"10 lists, cycling", totalDays:null,
  tracks:[{ id:"gospels", name:"Gospels", summary:"Matthew through John", kind:"repeat", length:89 }],
  state:"new", day:null,
};
const reading = (reference: string, chapter: number) => ({
  listId: 1, listName: "Gospels", trackName: "Gospels", reference, bookCode: "JHN", chapter,
  verses: [{ verse: 1, text: "Test verse." }], audio: null,
});
const profile = {
  email: "reader@example.com", emailsEnabled: true, emailContentPreference: "link", fontPreference: "crimson-pro",
  translationPreference: "bsb", translations: [translation], kindleAddresses: [], kindleEnabled: false,
  kindleSenderConfirmed: false, kindleSender: null, timeZone: "America/Los_Angeles", deliveryHour: 6,
  plan: null, planRevision: 8, rewindAvailable: 0, lists: [], onboarding: "completed",
  planStates: [newHorner, finished, pausedPsalms], history: [finished, pausedPsalms], finale: null,
};
const bootstrapProfile = { email: profile.email, fontPreference: profile.fontPreference,
  translationPreference: profile.translationPreference, timeZone: profile.timeZone,
  deliveryHour: profile.deliveryHour, onboarding: profile.onboarding, isNewReader: false };

const activePayload = {
  date: "2026-08-07", dateLabel: "August 7, 2026", rewindAvailable: 88, translation,
  readings: [reading("John 20", 20), reading("John 21", 21)], plan: activePlan, planRevision: 7,
  planStates: [], history: [], finale: null,
  delivery: { email: true, kindle: false, push: false, hour: 6, timeZone: "America/Los_Angeles" },
  profile: bootstrapProfile,
};
const finalePayload = (delivery = activePayload.delivery) => ({
  ...activePayload, readings: [], plan: null, planRevision: 8, delivery,
  history: [finished], planStates: [finished],
  finale: { ...finished, stats: { days: 89, chapters: 89, uniqueBooks: 4 } },
});
const noPlanPayload = { ...activePayload, readings: [], plan: null, planRevision: 8,
  history: [finished, pausedPsalms], planStates: [newHorner, finished, pausedPsalms], finale: null };

async function routeCommon(page: Page, bootstrap: unknown): Promise<void> {
  await page.route("**/api/bootstrap", (route) => route.fulfill({ json: bootstrap }));
  await page.route("**/api/debug/info", (route) => route.fulfill({ status: 404, body: "Not found" }));
  await page.route("**/api/telemetry/reading-ready", (route) => route.fulfill({ status: 204 }));
}

test("last-chapter finish waits for the server then reconstructs the finale", async ({ page }) => {
  await routeCommon(page, activePayload);
  await page.route("**/api/profile/plan/finish", async (route) => {
    expect(route.request().postDataJSON()).toMatchObject({ planId: "gospels", revision: 7 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await route.fulfill({ json: { ok: true, plan: null, planRevision: 8 } });
  });
  await page.route("**/api/readings**", (route) => route.fulfill({ json: finalePayload() }));
  await page.goto("/");
  await expect(page.locator("#finish-callout")).toBeHidden();
  await page.locator("#dock-next").click();
  await expect(page.getByRole("button", { name: "Finish the plan" })).toBeVisible();
  await page.getByRole("button", { name: "Finish the plan" }).click();
  await expect(page.locator("#reading-view")).toBeVisible();
  await expect(page.getByRole("heading", { name: "You finished." })).toBeVisible();
  await expect(page.locator("#finale-stats")).toContainText("89");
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
  await page.getByRole("button", { name: /Psalms & Proverbs.*Paused at day 31.*Resume/ }).click();
  await expect(page.getByRole("dialog", { name:"Reading plans" }).getByRole("heading", { name:"Psalms & Proverbs, Daily" })).toBeVisible();
  await expect(page.getByRole("dialog", { name:"Reading plans" }).getByRole("button", { name:"Resume at day 31" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('#plan-history-rows [data-history-plan="horner"]')).toHaveCount(0);
  const finishedGospels = page.getByRole("button", { name:/The Gospels.*Finished.*Read again/ });
  await finishedGospels.click();
  await expect(page.locator("#history-restart-question")).toContainText("The Gospels in 89 Days");
  await page.getByRole("button", { name:"Cancel" }).click();
  await expect(finishedGospels).toBeFocused();
  await finishedGospels.click();
  await expect(page.locator("#history-restart-question")).toContainText("The Gospels in 89 Days");
  await page.getByRole("button", { name:"Restart from day one" }).click();
  await expect.poll(() => restartBody).not.toBeNull();
  expect(restartBody).toMatchObject({ planId:"gospels", revision:8 });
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
