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
const finiteActive = {
  ...active,
  id: "bible-in-a-year", name: "Bible in a Year", shortName: "Bible in a Year", kind: "finite",
  dailyLoad: "Three or four chapters", duration: "365 days", shape: "Genesis to Revelation, once",
  dayPosition: 41, day: 42, totalDays: 365,
};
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

test("profile-backed delivery controls stay inert until hydration completes", async ({ page }) => {
  let releaseProfile!: () => void;
  const profileGate = new Promise<void>((resolve) => { releaseProfile = resolve; });
  let profileReads = 0;
  const writes: Record<string, unknown>[] = [];
  await page.route("**/api/profile", async (route) => {
    profileReads += 1;
    await profileGate;
    await route.fulfill({ json: profile(active) });
  });
  await page.route("**/api/profile/schedule", (route) => { writes.push({ schedule: route.request().postDataJSON() }); return route.fulfill({ json: { ok: true } }); });
  await page.route("**/api/profile/email", (route) => { writes.push({ email: route.request().postDataJSON() }); return route.fulfill({ json: { ok: true } }); });
  await page.route("**/api/profile/kindle", (route) => { writes.push({ kindle: route.request().postDataJSON() }); return route.fulfill({ json: { ok: true } }); });
  await page.route("**/offline/manifest.json", (route) => route.fulfill({ json: { schema: 1, editions: [] } }));

  const navigation = page.goto("/preferences");
  await expect.poll(() => profileReads).toBe(1);
  const saveButtons = page.getByRole("button", { name: /^Save (schedule|email|Kindle)$/ });
  await expect(saveButtons).toHaveCount(3);
  await expect(page.locator("[data-profile-backed] button[type=submit]:enabled")).toHaveCount(0);
  await expect(page.locator("[data-profile-backed][inert]")).toHaveCount(3);
  await expect(page.getByRole("heading", { name: "Push notifications" })).toBeVisible();
  await expect(page.locator("#offline-section")).toBeVisible();
  await page.evaluate(() => {
    for (const id of ["schedule-form", "delivery-form", "kindle-form"]) {
      document.getElementById(id)?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    }
  });
  await page.waitForTimeout(100);
  expect(writes).toHaveLength(0);

  releaseProfile();
  await navigation;
  await expect(page.locator("[data-profile-backed][inert]")).toHaveCount(0);
  await expect(page.locator("[data-profile-backed] button[type=submit]:enabled")).toHaveCount(3);
  await expect(page.locator("#time-zone")).toHaveValue("America/Los_Angeles");
  await expect(page.locator("#delivery-hour")).toHaveValue("5");
  await expect(page.locator("#daily-email-row")).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#kindle-addresses")).toContainText("reader@kindle.com");
  await page.getByRole("button", { name: "Save schedule" }).click();
  await page.getByRole("button", { name: "Save email" }).click();
  await page.getByRole("button", { name: "Save Kindle" }).click();
  await expect.poll(() => writes.length).toBe(3);
  expect(writes).toEqual([
    { schedule: { timeZone: "America/Los_Angeles", deliveryHour: 5 } },
    { email: { enabled: true, contentPreference: "link" } },
    { kindle: { kindleAddresses: ["reader@kindle.com"], enabled: true, senderConfirmed: true } },
  ]);
});

test("failed profile hydration keeps delivery inert and offers a working retry", async ({ page }) => {
  let failProfile = true;
  let writes = 0;
  await page.route("**/api/profile", (route) => failProfile
    ? route.fulfill({ status: 503, json: { error: "Unavailable" } })
    : route.fulfill({ json: profile(active) }));
  for (const path of ["schedule", "email", "kindle"]) {
    await page.route(`**/api/profile/${path}`, (route) => { writes += 1; return route.fulfill({ json: { ok: true } }); });
  }
  await page.route("**/offline/manifest.json", (route) => route.fulfill({ json: { schema: 1, editions: [] } }));

  await page.goto("/preferences");
  await expect(page.locator("#profile-load-state")).toBeVisible();
  await expect(page.locator("#profile-load-message")).toContainText("could not be loaded");
  await expect(page.getByRole("button", { name: "Try again" })).toBeEnabled();
  await expect(page.locator("[data-profile-backed] button[type=submit]:enabled")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Push notifications" })).toBeVisible();
  await expect(page.locator("#offline-section")).toBeVisible();
  await page.evaluate(() => {
    for (const id of ["schedule-form", "delivery-form", "kindle-form"]) {
      document.getElementById(id)?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    }
  });
  await page.waitForTimeout(100);
  expect(writes).toBe(0);

  failProfile = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("#profile-load-state")).toBeHidden();
  await expect(page.locator("[data-profile-backed] button[type=submit]:enabled")).toHaveCount(3);
  await expect(page.locator("#time-zone")).toHaveValue("America/Los_Angeles");
  await expect(page.locator("#delivery-hour")).toHaveValue("5");
  expect(writes).toBe(0);
});

test("Preferences keeps schedule independent and exposes every delivery channel", async ({ page }) => {
  await mockProfile(page);
  const requests: Record<string, unknown>[] = [];
  await page.route("**/api/profile/email", (route) => { requests.push({ email: route.request().postDataJSON() }); return route.fulfill({ json: { ok: true } }); });
  await page.route("**/api/profile/schedule", (route) => { requests.push({ schedule: route.request().postDataJSON() }); return route.fulfill({ json: { ok: true } }); });
  await page.route("**/api/profile/kindle", (route) => { requests.push({ kindle: route.request().postDataJSON() }); return route.fulfill({ json: { ok: true } }); });
  await page.goto("/preferences");

  await expect(page.locator('a[href="/about#plans"]')).toHaveCount(0);
  await expect(page.locator('a[href="/plan"]')).toHaveCount(0);
  await expect(page.locator("#translation-options, #font-options")).toHaveCount(0);
  await expect(page.locator("#email-plan-summary")).toHaveText("Ten Lists");
  await expect(page.locator("#kindle-plan-summary")).toHaveText("Ten Lists");
  await expect(page.locator("#push-plan-summary")).toHaveText("Ten Lists");
  await expect(page.locator("#plan-section select, #plan-section [role=progressbar]")).toHaveCount(0);

  await page.getByRole("button", { name: "Save schedule" }).click();
  await page.getByRole("button", { name: "Save email" }).click();
  await page.getByRole("button", { name: "Save Kindle" }).click();
  await expect.poll(() => requests.length).toBe(3);
  expect(requests).toEqual([
    { schedule: { timeZone: "America/Los_Angeles", deliveryHour: 5 } },
    { email: { enabled: true, contentPreference: "link" } },
    { kindle: { kindleAddresses: ["reader@kindle.com"], enabled: true, senderConfirmed: true } },
  ]);
});

test("Preferences keeps delivery and downloads visible when nothing is scheduled and fails quietly", async ({ page }) => {
  await mockProfile(page, null);
  await page.goto("/preferences");
  await expect(page.locator('a[href="/about#plans"]')).toHaveCount(0);
  await expect(page.locator('a[href="/plan"]')).toHaveCount(0);
  await expect(page.locator("#email-plan-summary, #kindle-plan-summary, #push-plan-summary")).toHaveText(["Nothing scheduled", "Nothing scheduled", "Nothing scheduled"]);
  await expect(page.getByRole("heading", { name: "Email" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Kindle" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Push notifications" })).toBeVisible();
  await expect(page.getByText("Available in the Home Screen app")).toHaveCount(2);

  await page.unroute("**/api/profile");
  await page.route("**/api/profile", (route) => route.fulfill({ status: 503 }));
  await page.reload();
  await expect(page.locator("#profile-copy")).toHaveText("How the reading reaches you, and what stays on this device.");
});

test("all delivery methods remain available for a finite plan", async ({ page }) => {
  await mockProfile(page, finiteActive);
  await page.goto("/preferences");
  await expect(page.locator("#email-plan-summary, #kindle-plan-summary, #push-plan-summary"))
    .toHaveText(["Bible in a Year", "Bible in a Year", "Bible in a Year"]);
  await expect(page.locator("#daily-email-row, #kindle-enabled-row, #notify-section")).toHaveCount(3);
});

test("an emailless reader can save a shared schedule and add email inline", async ({ page }) => {
  const anonymous = { ...profile(active), email: null, emailsEnabled: false };
  let savedIdentity = false;
  const requests: Record<string, unknown>[] = [];
  await page.route("**/api/profile", (route) => {
    if (route.request().method() === "POST") {
      savedIdentity = true;
      requests.push({ identity: route.request().postDataJSON() });
      return route.fulfill({ json: { ok: true, existing: false } });
    }
    return route.fulfill({ json: savedIdentity ? { ...anonymous, email: "new@example.com" } : anonymous });
  });
  await page.route("**/api/profile/email", (route) => { requests.push({ email: route.request().postDataJSON() }); return route.fulfill({ json: { ok: true } }); });
  await page.route("**/api/profile/schedule", (route) => { requests.push({ schedule: route.request().postDataJSON() }); return route.fulfill({ json: { ok: true } }); });
  await page.route("**/offline/manifest.json", (route) => route.fulfill({ json: { schema: 1, editions: [] } }));
  await page.goto("/preferences");
  await page.getByLabel("Your email").fill("new@example.com");
  await page.getByRole("switch", { name: /Daily email/ }).click();
  await page.getByRole("button", { name: "Save email" }).click();
  await expect(page.locator("#profile-email-row")).toBeHidden();
  await page.getByRole("button", { name: "Save schedule" }).click();
  await expect.poll(() => requests.length).toBe(3);
  expect(requests[0]).toEqual({ identity: { email: "new@example.com", timeZone: "America/Los_Angeles" } });
  expect(requests[1]).toEqual({ email: { enabled: true, contentPreference: "link" } });
  expect(requests[2]).toEqual({ schedule: { timeZone: "America/Los_Angeles", deliveryHour: 5 } });
});

test("failed profile reload after inline identity keeps every profile control gated until retry", async ({ page }) => {
  const anonymous = { ...profile(active), email: null, emailsEnabled: false };
  const saved = { ...anonymous, email: "new@example.com" };
  let profileReads = 0;
  let retryCanSucceed = false;
  let emailWrites = 0;
  await page.route("**/api/profile", (route) => {
    if (route.request().method() === "POST") return route.fulfill({ json: { ok: true, existing: false } });
    profileReads += 1;
    if (profileReads === 1) return route.fulfill({ json: anonymous });
    return retryCanSucceed
      ? route.fulfill({ json: saved })
      : route.fulfill({ status: 503, json: { error: "Unavailable" } });
  });
  await page.route("**/api/profile/email", (route) => {
    emailWrites += 1;
    return route.fulfill({ json: { ok: true } });
  });
  await page.route("**/offline/manifest.json", (route) => route.fulfill({ json: { schema: 1, editions: [] } }));

  await page.goto("/preferences");
  await page.getByLabel("Your email").fill("new@example.com");
  await page.getByRole("switch", { name: /Daily email/ }).click();
  await page.getByRole("button", { name: "Save email" }).click();
  await expect(page.locator("#profile-load-state")).toBeVisible();
  await expect(page.locator("[data-profile-backed][inert]")).toHaveCount(3);
  await expect(page.locator("[data-profile-backed] :is(input, select, button):enabled")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Try again" })).toBeEnabled();
  expect(emailWrites).toBe(0);

  retryCanSucceed = true;
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("#profile-load-state")).toBeHidden();
  await expect(page.locator("[data-profile-backed][inert]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save email" })).toBeEnabled();
  await expect(page.locator("#profile-email-row")).toBeHidden();
  expect(emailWrites).toBe(0);
});

test("inline identity keeps Save email busy after successful profile reload", async ({ page }) => {
  const anonymous = { ...profile(active), email: null, emailsEnabled: false };
  let savedIdentity = false;
  let releaseEmail!: () => void;
  const emailGate = new Promise<void>((resolve) => { releaseEmail = resolve; });
  let emailWriteStarted = false;
  await page.route("**/api/profile", (route) => {
    if (route.request().method() === "POST") {
      savedIdentity = true;
      return route.fulfill({ json: { ok: true, existing: false } });
    }
    return route.fulfill({ json: savedIdentity ? { ...anonymous, email: "new@example.com" } : anonymous });
  });
  await page.route("**/api/profile/email", async (route) => {
    emailWriteStarted = true;
    await emailGate;
    await route.fulfill({ json: { ok: true } });
  });
  await page.route("**/offline/manifest.json", (route) => route.fulfill({ json: { schema: 1, editions: [] } }));

  await page.goto("/preferences");
  await page.getByLabel("Your email").fill("new@example.com");
  await page.getByRole("switch", { name: /Daily email/ }).click();
  await page.getByRole("button", { name: "Save email" }).click();
  await expect.poll(() => emailWriteStarted).toBe(true);
  await expect(page.locator("#delivery-form")).not.toHaveAttribute("inert", "");
  await expect(page.getByRole("button", { name: "Saving…" })).toBeDisabled();

  releaseEmail();
  await expect(page.getByRole("button", { name: "Save email" })).toBeEnabled();
  await expect(page.locator("#delivery-message")).toContainText("Saved.");
});

test("Aa changes the live reading version and preserves the last rapid choice", async ({ page }) => {
  const writes: string[] = [];
  const readingPayload = (translation: string) => ({
    date: "2026-08-07", dateLabel: "August 7, 2026", rewindAvailable: 0,
    translation: { id: translation, shortName: translation.toUpperCase(), name: translation === "esv" ? "English Standard Version" : translation === "kjv" ? "King James Version" : "Berean Standard Bible", note: "Test version.", href: "https://example.test" },
    readings: [{ listId: 1, listName: "Gospels", reference: "John 1", bookCode: "JHN", chapter: 1, verses: [{ verse: 1, text: `${translation} text` }], audio: null }],
    profile: { email: "reader@example.com", fontPreference: "lexend", translationPreference: "bsb", timeZone: "America/Los_Angeles", deliveryHour: 5, onboarding: "completed", isNewReader: false },
    plan: active, planRevision: 4,
  });
  await page.route("**/api/bootstrap", (route) => route.fulfill({ json: readingPayload("bsb") }));
  await page.route("**/api/readings**", (route) => {
    const translation = new URL(route.request().url()).searchParams.get("translation") ?? "bsb";
    return route.fulfill({ json: readingPayload(translation) });
  });
  await page.route("**/api/profile/preferences", async (route) => {
    const translation = (route.request().postDataJSON() as { translationPreference: string }).translationPreference;
    writes.push(translation);
    if (writes.length === 1) await new Promise((resolve) => setTimeout(resolve, 250));
    return route.fulfill({ json: { ok: true, translationPreference: translation } });
  });
  await page.route("**/api/debug/info", (route) => route.fulfill({ status: 404 }));
  await page.route("**/api/telemetry/reading-ready", (route) => route.fulfill({ status: 204 }));

  await page.goto("/");
  await expect(page.locator("#chapter-reference")).toHaveText("John 1");
  await page.locator("#dock-type").click();
  await expect(page.locator("#prefs-translation")).toBeVisible();
  await page.locator("#prefs-translation").selectOption("kjv");
  await page.locator("#prefs-translation").selectOption("esv");
  await expect.poll(() => writes).toEqual(["kjv", "esv"]);
  await expect(page.locator("#prefs-translation")).toHaveValue("esv");
  await expect(page.locator("#chapter-sub")).toContainText("English Standard Version");
});

test("About uses the shipped catalog and shared detail while retaining source credits", async ({ page }) => {
  await mockProfile(page);
  await page.goto("/about");
  await expect(page.locator(".steps > li")).toHaveCount(4);
  await expect(page.locator("[data-about-plan-summary]")).toHaveText("Five curated plans. One cycles indefinitely; four have a last day.");
  await expect(page.locator('#plans input[name="active-plan"]')).toHaveCount(5);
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
