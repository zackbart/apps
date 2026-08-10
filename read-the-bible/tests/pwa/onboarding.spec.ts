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

type Arrangement = { puts: () => number; switchedTo: () => string | null };

async function arrange(page: Page): Promise<Arrangement> {
  let switched = false;
  let putCount = 0;
  let switchedTo: string | null = null;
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
  await page.route("**/api/profile/plan", async (route) => {
    putCount += 1; switched = true;
    switchedTo = (await route.request().postDataJSON()).planId;
    return route.fulfill({ json: { ok: true, plan: bootstrap(true).plan, planRevision: 2 } });
  });
  await page.route("**/api/onboarding", async (route) => {
    onboarding = (await route.request().postDataJSON()).answer;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/");
  await expect(page.getByRole("dialog", { name: "Getting started" })).toBeVisible();
  return { puts: () => putCount, switchedTo: () => switchedTo };
}

test("opens on what the app is, and skipping from there keeps the current plan", async ({ page }) => {
  const state = await arrange(page);
  const dialog = page.getByRole("dialog", { name: "Getting started" });
  await expect(dialog.getByRole("heading", { name: "A few chapters, every morning." })).toBeVisible();
  await expect(dialog.getByRole("progressbar", { name: "Setup progress" })).toHaveAttribute("aria-valuetext", "Step 1 of 6");

  // Swiped away rather than answered: nothing is recorded, and it offers itself
  // again on the next visit.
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

test("a plan is selected in place, and the plan already being read costs no request", async ({ page }) => {
  const state = await arrange(page);
  const dialog = page.getByRole("dialog", { name: "Getting started" });
  const progress = dialog.getByRole("progressbar", { name: "Setup progress" });
  await dialog.getByRole("button", { name: "Get started" }).click();
  await expect(dialog.getByRole("heading", { name: "Choose how you’ll read" })).toBeVisible();
  await expect(progress).toHaveAttribute("aria-valuetext", "Step 2 of 6");

  // Every plan is pickable in place — nothing here opens a page about a plan.
  await expect(dialog.locator("[data-plan-picker] input")).toHaveCount(5);
  await expect(dialog.locator('[data-plan-picker] input[value="horner"]')).toBeChecked();
  await expect(dialog.getByRole("button", { name: /^Read/ })).toHaveCount(0);

  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByRole("heading", { name: "Make it yours" })).toBeVisible();
  expect(state.puts()).toBe(0);
  // One sheet for the whole walkthrough: the plan step never handed off.
  expect(await page.locator('.sheet-root[data-state="open"]').count()).toBe(1);

  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog.getByRole("heading", { name: "Choose how you’ll read" })).toBeVisible();
  await expect(progress).toHaveAttribute("aria-valuetext", "Step 2 of 6");
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog.getByRole("heading", { name: "A few chapters, every morning." })).toBeVisible();
});

test("choosing the other plan switches it and replaces the reading behind the sheet", async ({ page }) => {
  const state = await arrange(page);
  const dialog = page.getByRole("dialog", { name: "Getting started" });
  await dialog.getByRole("button", { name: "Get started" }).click();
  await dialog.getByText("Bible in a Year").click();
  await expect(dialog.locator('[data-plan-picker] input[value="bible-in-a-year"]')).toBeChecked();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByRole("heading", { name: "Make it yours" })).toBeVisible();
  expect(state.puts()).toBe(1);
  expect(state.switchedTo()).toBe("bible-in-a-year");
  await expect(page.locator("#chapter-reference")).toHaveText("Genesis 1");
  expect(await page.locator('.sheet-root[data-state="open"]').count()).toBe(1);
});

test("later steps keep the six-step count and the approved Back actions", async ({ page }) => {
  await arrange(page);
  const dialog = page.getByRole("dialog", { name: "Getting started" });
  const progress = dialog.getByRole("progressbar", { name: "Setup progress" });
  await dialog.getByRole("button", { name: "Get started" }).click();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(progress).toHaveAttribute("aria-valuetext", "Step 3 of 6");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByRole("heading", { name: "Save your choices" })).toBeVisible();
  await expect(progress).toHaveAttribute("aria-valuetext", "Step 4 of 6");
  await expect(dialog.getByRole("button", { name: "Save", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Not now" }).click();
  await expect(dialog.getByRole("heading", { name: "Choose a time" })).toBeVisible();
  await expect(progress).toHaveAttribute("aria-valuetext", "Step 5 of 6");
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog.getByRole("heading", { name: "Save your choices" })).toBeVisible();
  await expect(progress).toHaveAttribute("aria-valuetext", "Step 4 of 6");
});

test("the sheet is one height on a short phone, on every surface", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await arrange(page);
  const dialog = page.getByRole("dialog", { name: "Getting started" });
  const panel = page.locator("#onboarding .sheet");
  const primary = dialog.locator("[data-primary]");
  const opening = (await panel.boundingBox())!.height;

  const colors = new Set<string>();
  for (const theme of ["paper", "sepia", "night"] as const) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    colors.add(await dialog.evaluate((node) => getComputedStyle(node).backgroundColor));
    const box = await primary.boundingBox();
    expect(box && box.y + box.height).toBeLessThanOrEqual(568);
    await testInfo.attach(`onboarding-${theme}-320x568`, { body: await page.screenshot(), contentType: "image/png" });
  }
  expect(colors.size).toBe(3);

  // The whole point of the fixed height: the panel and the foot under the
  // reader's thumb are in the same place on every step.
  const footTop = (await primary.boundingBox())!.y;
  for (const step of ["Choose how you’ll read", "Make it yours", "Save your choices"]) {
    await dialog.locator("[data-primary]").click();
    await expect(dialog.getByRole("heading", { name: step })).toBeVisible();
    expect((await panel.boundingBox())!.height).toBeCloseTo(opening, 1);
    expect((await primary.boundingBox())!.y).toBeCloseTo(footTop, 1);
  }
});

test("the catalog says it runs on past the foot, and opens on the plan being read", async ({ page }) => {
  // A phone, where the well holds two plans and a slice of a third.
  await page.setViewportSize({ width: 390, height: 844 });
  await arrange(page);
  const dialog = page.getByRole("dialog", { name: "Getting started" });
  // The fade belongs to the sheet's well now, not to the walkthrough's own
  // step container: every sheet in the app says "there is more under your
  // thumb" the same way.
  const well = page.locator("#onboarding [data-sheet-well]");
  const step = page.locator("#onboarding .sheet-step[data-active]");
  await dialog.getByRole("button", { name: "Get started" }).click();
  await expect(dialog.getByRole("heading", { name: "Choose how you’ll read" })).toBeVisible();

  // Five plans do not fit a well sized for the longest step, and a list sliced
  // by the foot with nothing said about it reads as a list that ends there.
  expect(await step.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(0);
  await expect(well).toHaveAttribute("data-more", "");
  await expect(well).not.toHaveAttribute("data-less", "");
  // The fade lifts at the end, or the last plan is left looking cut off too.
  await step.evaluate((node) => { node.scrollTop = node.scrollHeight; });
  await expect(well).not.toHaveAttribute("data-more", "");
  await expect(well).toHaveAttribute("data-less", "");

  // A plan under the fold is still a plan being read. Coming back to the step
  // puts it on screen rather than opening on a list with nothing ticked.
  await dialog.locator(".plan-pick", { hasText: "Life Journal" }).click();
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog.getByRole("heading", { name: "A few chapters, every morning." })).toBeVisible();
  await dialog.getByRole("button", { name: "Get started" }).click();
  await expect(dialog.getByRole("heading", { name: "Choose how you’ll read" })).toBeVisible();
  expect(await step.evaluate((node) => {
    const tile = node.querySelector("input:checked")?.closest(".plan-pick");
    if (!tile) return null;
    const well = node.getBoundingClientRect();
    const box = tile.getBoundingClientRect();
    return box.top >= well.top - 1 && box.bottom <= well.bottom + 1;
  })).toBe(true);
  // Put there by the app rather than by their own thumb, so the top edge has
  // to say the list carries on above it as well — and say it in pixels. The
  // fade is generated content over positioned steps, so it is only a fade if
  // it is painted above them; the attribute alone proves nothing.
  await expect(well).toHaveAttribute("data-less", "");
  const faded = await well.screenshot({ animations: "disabled" });
  await well.evaluate((node) => node.removeAttribute("data-less"));
  await expect(well).not.toHaveAttribute("data-less", "");
  await expect.poll(async () => (await well.screenshot({ animations: "disabled" })).equals(faded)).toBe(false);

  // A plan inside the first well-full needs no finding, and scrolling the
  // heading away to centre it would be an answer to a question nobody asked.
  await dialog.locator(".plan-pick", { hasText: "Bible in a Year" }).click();
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog.getByRole("heading", { name: "A few chapters, every morning." })).toBeVisible();
  await dialog.getByRole("button", { name: "Get started" }).click();
  await expect(dialog.getByRole("heading", { name: "Choose how you’ll read" })).toBeVisible();
  expect(await step.evaluate((node) => node.scrollTop)).toBe(0);

  // And a refused change is explained at the end of a step that is now 400px
  // longer than the well. From the top of it, a failure looked like nothing
  // happening at all.
  await page.route("**/api/profile/plan", (route) => route.fulfill({
    status: 409, json: { error: "The plan could not be changed." },
  }));
  await dialog.getByRole("button", { name: "Continue" }).click();
  const message = dialog.locator("[data-plan-message]");
  await expect(message).toHaveText("The plan could not be changed.");
  expect(await message.evaluate((node) => {
    const well = node.closest(".sheet-step")!.getBoundingClientRect();
    const box = node.getBoundingClientRect();
    return box.top >= well.top - 1 && box.bottom <= well.bottom + 1;
  })).toBe(true);
  await expect(well).not.toHaveAttribute("data-more", "");
});

test("each fade tells the truth about the step under it", async ({ page }) => {
  // The short phone, where the steps that write their own contents on the way
  // in — the schedule, the install instruction — are the ones that overflow.
  await page.setViewportSize({ width: 320, height: 568 });
  await arrange(page);
  // The only walk in this file that goes on past the delivery step, so the
  // only one that saves a schedule. `**/api/profile` does not cover it, and a
  // step that fails to save is a step this test never leaves. The first save
  // is refused, to write a message into a step that is already scrolled down.
  let refuse = true;
  await page.route("**/api/profile/schedule", (route) => {
    const answer = refuse ? { status: 500, json: { error: "The schedule could not be saved." } } : { json: { ok: true } };
    refuse = false;
    return route.fulfill(answer);
  });
  const dialog = page.getByRole("dialog", { name: "Getting started" });
  const step = page.locator("#onboarding .sheet-step[data-active]");
  const honest = () => step.evaluate((node) => {
    const well = node.closest("[data-sheet-well]")!;
    return well.hasAttribute("data-more") === (node.scrollHeight - node.scrollTop - node.clientHeight > 2)
      && well.hasAttribute("data-less") === (node.scrollTop > 2);
  });

  // Anchored on the step rather than on a heading: an inactive step is only
  // transparent, so every heading in the sheet is "visible" the whole way
  // through and waiting on one waits for nothing.
  for (const [key, label] of [
    ["intro", "Get started"], ["plan", "Continue"], ["scripture", "Continue"],
    ["email", "Not now"], ["delivery", "Continue"],
  ] as const) {
    await expect(step).toHaveAttribute("data-step", key);
    expect(await honest()).toBe(true);
    if (key !== "delivery") {
      await dialog.getByRole("button", { name: label, exact: true }).click();
      continue;
    }
    // A refused save writes its reason into a step already scrolled to the
    // bottom, which puts the reason itself under the foot. The fade has to
    // come back, or the reader is told nothing twice over.
    await step.evaluate((node) => { node.scrollTop = node.scrollHeight; });
    await expect(page.locator("#onboarding [data-sheet-well]")).not.toHaveAttribute("data-more", "");
    await dialog.getByRole("button", { name: label, exact: true }).click();
    await expect(dialog.getByText("The schedule could not be saved.")).toBeAttached();
    expect(await honest()).toBe(true);
    await dialog.getByRole("button", { name: label, exact: true }).click();
  }
  await expect(step).toHaveAttribute("data-step", "install");
  expect(await honest()).toBe(true);

  // The install step is rewritten under the reader when a late prompt lands,
  // which changes what fits on it.
  await page.evaluate(() => {
    (window as unknown as { __rtbInstall: unknown }).__rtbInstall = {
      deferred: { prompt() { /* never taken */ }, userChoice: new Promise(() => { /* never settles */ }) },
    };
    dispatchEvent(new CustomEvent("read-the-bible:install-ready"));
  });
  await expect(dialog.getByRole("button", { name: "Add to Home Screen" })).toBeVisible();
  expect(await honest()).toBe(true);
});

test("the sheet takes focus without wearing a ring of its own", async ({ page }) => {
  await arrange(page);
  const dialog = page.getByRole("dialog", { name: "Getting started" });
  // The panel is focused on open so a keyboard and a screen reader land inside
  // it, and it is the room rather than a control in it. The global focus ring
  // on it read as a hairline of ink laid across the top edge of the sheet —
  // the rest of the ring is off the bottom of the screen — on any sheet that
  // opened without a click first, which is the walkthrough on a first visit.
  await expect(dialog).toBeFocused();
  expect(await dialog.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe("none");

  // What a keyboard is actually steering still shows where it is.
  await page.keyboard.press("Tab");
  const focused = page.locator("#onboarding [data-primary]");
  await expect(focused).toBeFocused();
  expect(await focused.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe("solid");
});

test("installed onboarding drops the install step from the count", async ({ page }) => {
  await page.addInitScript(() => {
    const native = window.matchMedia.bind(window);
    window.matchMedia = (query: string) => query === "(display-mode: standalone)"
      ? { matches: true, media: query, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false } as MediaQueryList
      : native(query);
  });
  await arrange(page);
  const dialog = page.getByRole("dialog", { name: "Getting started" });
  const progress = dialog.getByRole("progressbar", { name: "Setup progress" });
  await expect(progress).toHaveAttribute("aria-valuetext", "Step 1 of 5");
  await dialog.getByRole("button", { name: "Get started" }).click();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(progress).toHaveAttribute("aria-valuetext", "Step 4 of 5");
  await dialog.getByRole("button", { name: "Not now" }).click();
  await expect(progress).toHaveAttribute("aria-valuetext", "Step 5 of 5");
});

test("only the day's ten pushes the reading back behind it", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await arrange(page);
  const dialog = page.getByRole("dialog", { name: "Getting started" });
  const scale = () => page.locator("main.page").evaluate((node) => getComputedStyle(node).transform);
  // The walkthrough is a conversation over a page that stays put.
  expect(await scale()).toBe("none");
  await dialog.getByRole("button", { name: "Skip — just read" }).click();
  await expect(dialog).toBeHidden();

  await page.locator("#dock-where").click();
  const daySheet = page.getByRole("dialog", { name: "Today’s chapters" });
  await expect(daySheet).toBeVisible();
  await expect.poll(scale).not.toBe("none");
});
