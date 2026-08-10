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
const year = {
  id: "bible-in-a-year", name: "Bible in a Year", shortName: "Bible in a Year", kind: "finite",
  dailyLoad: "Three or four whole chapters each day, in canonical order.", duration: "365 days", shape: "Genesis to Revelation, once", blurb: "Read the whole Bible once in 365 days, from Genesis to Revelation.",
  method: ["Three or four whole chapters each day, in canonical order."], source: null,
  totalDays: 365, tracks: [{ id: "canonical", name: "Bible", summary: "Genesis through Revelation", kind: "finite", length: 365 }],
  state: "new", day: null, completedOn: null,
};
const profile = {
  email: null, emailsEnabled: false, emailContentPreference: "link", fontPreference: "lexend",
  translationPreference: "bsb", translations: [], kindleAddresses: [], kindleEnabled: false,
  kindleSenderConfirmed: false, kindleSender: null, timeZone: "America/Los_Angeles", deliveryHour: 5,
  plan: active, planRevision: 4, rewindAvailable: 6, lists: [], planStates: [catalogActive, year],
};

const open = async (page: Page): Promise<void> => {
  await page.route("**/api/profile", (route) => route.fulfill({ json: profile }));
  await page.route("**/api/bootstrap", (route) => route.fulfill({ status: 503 }));
  await page.goto("/about");
  await page.evaluate(() => {
    const trigger = document.createElement("button");
    trigger.id = "plan-test-trigger";
    trigger.textContent = "Open plan flow";
    document.querySelector("main")?.appendChild(trigger);
    trigger.focus();
  });
  await expect.poll(() => page.evaluate(() => {
    dispatchEvent(new CustomEvent("read-the-bible:open-plan-flow"));
    return document.getElementById("plan-flow")?.dataset.state ?? null;
  })).toBe("open");
};

test("restores scroll and focus through internal and browser Back while isolating the modal", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await open(page);
  const dialog = page.getByRole("dialog", { name: "Reading plans" });
  await expect(dialog.locator("[data-plan-catalog-summary]")).toHaveText("Five curated plans. One cycles indefinitely; four have a last day.");
  await expect(dialog.locator("[data-plan-card]")).toHaveCount(5);
  const sheetBody = dialog.locator("[data-sheet-body]");
  const card = dialog.getByRole("button", { name: /Bible in a Year/ });
  expect(await card.getAttribute("aria-current")).toBeNull();
  await expect(dialog.getByRole("button", { name: /Grant Horner/ })).toHaveAttribute("aria-current", "true");
  await expect(page.locator("main")).toHaveJSProperty("inert", true);
  await expect(page.locator("header")).toHaveJSProperty("inert", true);
  expect(await page.locator("body > :not(#plan-flow)").evaluateAll((nodes) =>
    nodes.every((node) => (node as HTMLElement).inert))).toBe(true);

  const done = dialog.getByRole("button", { name: "Done" });
  const lastCard = card;
  await lastCard.focus(); await page.keyboard.press("Tab"); await expect(done).toBeFocused();
  await page.keyboard.press("Shift+Tab"); await expect(lastCard).toBeFocused();

  const catalogScroll = await sheetBody.evaluate((node) => { node.scrollTop = 90; return node.scrollTop; });
  await card.evaluate((node: HTMLButtonElement) => node.click());
  await expect(dialog.getByRole("heading", { name: "Bible in a Year" })).toBeFocused();
  // Asked for rather than asserted: the detail view lost its own heading and
  // its own button bar to the sheet's title and foot, so how far it scrolls is
  // a layout fact now. What has to hold is the round trip.
  const detailScroll = await sheetBody.evaluate((node) => { node.scrollTop = 170; return node.scrollTop; });
  expect(detailScroll).toBeGreaterThan(0);
  await dialog.getByRole("button", { name: "Read Bible in a Year" }).evaluate((node: HTMLButtonElement) => node.click());
  await expect(dialog.getByRole("heading", { name: "Read Bible in a Year instead?" })).toBeFocused();
  await sheetBody.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await expect(dialog.getByText("The line", { exact: true })).toBeVisible();
  await expect.poll(async () => {
    const box = await dialog.getByRole("button", { name: "Start Bible in a Year" }).boundingBox();
    return box ? box.y + box.height : Infinity;
  }).toBeLessThanOrEqual(568);

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog.getByRole("button", { name: "Read Bible in a Year" })).toBeFocused();
  expect(await sheetBody.evaluate((node) => node.scrollTop)).toBe(detailScroll);
  await dialog.locator("[data-plan-back]").first().click();
  await expect(card).toBeFocused();
  expect(await sheetBody.evaluate((node) => node.scrollTop)).toBe(catalogScroll);

  await card.evaluate((node: HTMLButtonElement) => node.click());
  await page.goBack();
  await expect(card).toBeFocused();
  expect(await sheetBody.evaluate((node) => node.scrollTop)).toBe(catalogScroll);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await dialog.evaluate((node) => getComputedStyle(node).transitionDuration)).toBe("0s");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.locator("#plan-test-trigger")).toBeFocused();
  await expect(page.locator("main")).toHaveJSProperty("inert", false);
});

// The foot outlives the view it was labelled for, so the disabled state
// captured before a request can no longer be trusted afterwards. The sharpest
// case: somebody switched to this very plan on another device, so the 409
// sends the reader back to a detail page for the plan they are now reading —
// where the button has to say "You're reading this" and refuse to be pressed.
// Restoring the pre-request snapshot over the top of that offered to switch
// them to the plan they were already on, over and over.
test("a stale switch that lands on the plan now being read leaves nothing to press", async ({ page }) => {
  let puts = 0;
  const refreshed = {
    ...profile,
    plan: { ...active, id: "bible-in-a-year", name: year.name, shortName: year.shortName },
    planRevision: 5,
    planStates: [{ ...catalogActive, state: "paused", day: 7 }, { ...year, state: "active", day: 1 }],
  };
  await page.route("**/api/profile", (route) => route.fulfill({ json: puts > 0 ? refreshed : profile }));
  await page.route("**/api/profile/plan", (route) => {
    puts += 1;
    return route.fulfill({ status: 409, json: { code: "plan_already_active" } });
  });
  await page.route("**/api/bootstrap", (route) => route.fulfill({ status: 503 }));
  await page.goto("/about");
  await expect.poll(() => page.evaluate(() => {
    dispatchEvent(new CustomEvent("read-the-bible:open-plan-flow"));
    return document.getElementById("plan-flow")?.dataset.state ?? null;
  })).toBe("open");
  const dialog = page.getByRole("dialog", { name: "Reading plans" });
  await dialog.getByRole("button", { name: /Bible in a Year/ }).click();
  await dialog.getByRole("button", { name: "Read Bible in a Year" }).click();
  await dialog.getByRole("button", { name: "Start Bible in a Year" }).click();
  await expect(dialog.getByText("Your plan changed elsewhere.")).toBeVisible();

  const primary = dialog.locator("[data-plan-primary]");
  await expect(primary).toHaveText("You’re reading this");
  await expect(primary).toBeDisabled();
  // And it is no longer wired to the errand it was on when it was pressed.
  await expect(primary).not.toHaveAttribute("data-plan-confirm", "");
  expect(puts).toBe(1);
});

test("a stale switch refreshes the selected detail and a delayed success commits once", async ({ page }) => {
  let puts = 0;
  const refreshed = { ...profile, planRevision: 5, planStates: [catalogActive, { ...year, state: "paused", day: 12 }] };
  await page.route("**/api/profile", (route) => {
    return route.fulfill({ json: puts > 0 ? refreshed : profile });
  });
  await page.route("**/api/profile/plan", async (route) => {
    puts += 1;
    if (puts === 1) return route.fulfill({ status: 409, json: { code: "stale_plan_state" } });
    await new Promise((resolve) => setTimeout(resolve, 150));
    return route.fulfill({ json: { ok: true, plan: { ...active, id: "bible-in-a-year" }, planRevision: 6 } });
  });
  await page.route("**/api/bootstrap", (route) => route.fulfill({ status: 503 }));
  await page.goto("/about");
  await expect.poll(() => page.evaluate(() => {
    dispatchEvent(new CustomEvent("read-the-bible:open-plan-flow"));
    return document.getElementById("plan-flow")?.dataset.state ?? null;
  })).toBe("open");
  const dialog = page.getByRole("dialog", { name: "Reading plans" });
  await dialog.getByRole("button", { name: /Bible in a Year/ }).click();
  await dialog.getByRole("button", { name: "Read Bible in a Year" }).click();
  await dialog.getByRole("button", { name: "Start Bible in a Year" }).click();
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
