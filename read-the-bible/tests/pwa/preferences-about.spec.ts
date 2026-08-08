import { expect, test, type Page } from "@playwright/test";

const active = {
  id: "horner", name: "Grant Horner’s Ten Lists", shortName: "Ten Lists", kind: "repeat",
  dailyLoad: "10 chapters", duration: "Never ends", shape: "10 lists, cycling", blurb: "Ten chapters.",
  method: ["Ten lists run side by side."], attribution: "Professor Grant Horner", source: "https://example.test/guide",
  status: "active", startedOn: "2026-01-01", dayPosition: 411, day: 412, totalDays: null,
  tracks: [{ id: "gospels", name: "Gospels", summary: "Matthew through John", kind: "repeat", length: 89 }],
};
const catalog = [
  { ...active, status: undefined, startedOn: undefined, dayPosition: undefined, state: "active", completedOn: null },
  { ...active, id: "bible-in-a-year", name: "Bible in a Year", shortName: "Bible in a Year", kind: "finite", dailyLoad: "Three or four whole chapters each day, in canonical order.", duration: "365 days", shape: "Genesis to Revelation, once", attribution: undefined, source: null, totalDays: 365, state: "new", day: null, completedOn: null },
];
const profile = (plan: typeof active | null) => ({
  email: "reader@example.com", emailsEnabled: true, emailContentPreference: "link", fontPreference: "lexend",
  translationPreference: "bsb", translations: [], kindleAddresses: ["reader@kindle.com"], kindleEnabled: true,
  kindleSenderConfirmed: true, kindleSender: "from@readthebible.nyc", timeZone: "America/Los_Angeles", deliveryHour: 5,
  plan, planRevision: 4, rewindAvailable: 6, lists: [], planStates: catalog,
});

async function mockProfile(page: Page, plan: typeof active | null = active): Promise<void> {
  await page.route("**/api/profile", (route) => route.fulfill({ json: profile(plan) }));
  await page.route("**/offline/manifest.json", (route) => route.fulfill({ json: { schema: 1, editions: [] } }));
}

test("Preferences has one plan entry and preserves delivery and reading request contracts", async ({ page }) => {
  await mockProfile(page);
  const requests: Record<string, unknown>[] = [];
  await page.route("**/api/profile/email", (route) => { requests.push({ email: route.request().postDataJSON() }); return route.fulfill({ json: { ok: true } }); });
  await page.route("**/api/profile/kindle", (route) => { requests.push({ kindle: route.request().postDataJSON() }); return route.fulfill({ json: { ok: true } }); });
  await page.route("**/api/profile/preferences", (route) => { requests.push({ reading: route.request().postDataJSON() }); return route.fulfill({ json: { ok: true } }); });
  await page.goto("/preferences");

  await expect(page.locator('a[href="/about#plans"]')).toHaveCount(1);
  await expect(page.locator('a[href="/plan"]')).toHaveCount(0);
  await expect(page.locator("#plan-name")).toContainText("Grant Horner’s Ten ListsDay 412 · cycling");
  await expect(page.locator("#email-plan-summary")).toHaveText("Ten Lists");
  await expect(page.locator("#kindle-plan-summary")).toHaveText("Ten Lists");
  await expect(page.locator("#push-plan-summary")).toHaveText("Ten Lists");
  await expect(page.locator("#plan-section select, #plan-section [role=progressbar]")).toHaveCount(0);

  await page.getByRole("button", { name: "Save email" }).click();
  await page.getByRole("button", { name: "Save Kindle" }).click();
  await page.locator('#translation-options input[value="esv"]').check({ force: true });
  await expect.poll(() => requests.length).toBe(3);
  expect(requests).toEqual([
    { email: { enabled: true, contentPreference: "link", timeZone: "America/Los_Angeles", deliveryHour: 5 } },
    { kindle: { kindleAddresses: ["reader@kindle.com"], enabled: true, senderConfirmed: true } },
    { reading: { translationPreference: "esv" } },
  ]);
});

test("Preferences keeps the same single row when nothing is scheduled and fails quietly", async ({ page }) => {
  await mockProfile(page, null);
  await page.goto("/preferences");
  await expect(page.locator('a[href="/about#plans"]')).toHaveCount(1);
  await expect(page.locator('a[href="/plan"]')).toHaveCount(0);
  await expect(page.locator("#plan-name")).toContainText("No planNothing scheduled");
  await expect(page.locator("#email-plan-summary, #kindle-plan-summary, #push-plan-summary")).toHaveText(["Nothing scheduled", "Nothing scheduled", "Nothing scheduled"]);

  await page.unroute("**/api/profile");
  await page.route("**/api/profile", (route) => route.fulfill({ status: 503 }));
  await page.reload();
  await expect(page.locator("#profile-copy")).toHaveText("When the reading arrives, and what it is set in.");
  await expect(page.locator("#plan-name")).toContainText("No planNothing scheduled");
});

test("About uses the shipped catalog and shared detail while retaining source credits", async ({ page }) => {
  await mockProfile(page);
  await page.goto("/about");
  await expect(page.locator(".steps > li")).toHaveCount(4);
  await expect(page.locator("[data-about-plan-summary]")).toHaveText("Two curated plans. One cycles indefinitely; one has a last day.");
  await expect(page.locator('#plans input[name="active-plan"]')).toHaveCount(2);
  await expect(page.locator('#about-plan-horner')).toBeChecked();
  await expect(page.locator('[data-about-plan="horner"] [data-about-plan-state]')).toContainText("Current");
  await expect(page.locator("#about-plan-save")).toBeDisabled();
  await expect(page.locator("#type-sheet")).toHaveCount(0);
  await expect(page.getByText("JavaScripture")).toBeVisible();
  await expect(page.getByText("BibleTranslations")).toBeVisible();
  await page.getByRole("button", { name: "More info about Grant Horner’s Ten Lists" }).click();
  const dialog = page.getByRole("dialog", { name: "Reading plans" });
  await expect(dialog.getByRole("heading", { name: "Grant Horner’s Ten Lists" })).toBeFocused();
  await expect(dialog.getByRole("link", { name: /Professor Grant Horner’s original guide/ })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /You’re reading this|Resume at day/ })).toHaveCount(0);
  await expect(page.locator("main").getByRole("link", { name: /Horner/ })).toHaveCount(0);
});
