// The reader's complaint, in a test: the page behind a sheet used to move.
//
// `overscroll-behavior` on the scrolling part of a sheet was the whole defence
// before this, and it only ever answered for touches that began inside
// something already scrollable. A finger on the title, on the foot, on a sheet
// short enough not to scroll, or dragging the panel down, went through to the
// document and took the reading with it. The page is pinned now for as long as
// any sheet is up, and put back exactly where it was on the way out.
//
// What is asserted here is the contract, not the mechanism: the well still
// scrolls, the document does not move while a sheet is open, and the reader
// lands back on the line they left. `touch-action` is deliberately not tested
// — CDP's synthesized gestures do not honour it, so a test written against it
// would pass whatever the CSS said. The rules that matter are on the parts of
// a sheet that do not scroll, never above the well, so no reading of the spec
// can make the well unscrollable.
import { expect, test } from "@playwright/test";

test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

test("the page behind a sheet holds still, and the well still scrolls", async ({ page }) => {
  await page.goto("/about");
  await page.waitForFunction(() => Boolean(document.getElementById("plan-flow")));

  // Scrolled first, so "the page did not move" is a claim with somewhere to
  // move from.
  await page.evaluate(() => window.scrollTo(0, 200));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(200);

  await expect.poll(() => page.evaluate(() => {
    dispatchEvent(new CustomEvent("read-the-bible:open-plan-flow", { detail: { source: "plan" } }));
    return document.getElementById("plan-flow")?.dataset.state ?? null;
  })).toBe("open");

  // Pinned, and pinned at the line that was being read rather than at the top.
  expect(await page.evaluate(() => getComputedStyle(document.body).position)).toBe("fixed");
  expect(await page.evaluate(() => document.body.style.top)).toBe("-200px");
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  // A swipe up the middle of the well moves the catalog and nothing else.
  const body = page.locator("#plan-flow [data-sheet-body]");
  expect(await body.evaluate((node) => node.scrollHeight - node.clientHeight)).toBeGreaterThan(60);
  const box = (await body.boundingBox())!;
  const client = await page.context().newCDPSession(page);
  await client.send("Input.synthesizeScrollGesture", {
    x: Math.round(box.x + box.width / 2),
    y: Math.round(box.y + 120),
    xDistance: 0,
    yDistance: -160,
    gestureSourceType: "touch",
    speed: 800,
  });
  await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBeGreaterThan(20);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(await page.evaluate(() => getComputedStyle(document.body).position)).toBe("fixed");

  // And out again, onto the same line.
  await page.locator("#plan-flow [data-plan-close]").click();
  await expect(page.locator("#plan-flow")).toBeHidden();
  expect(await page.evaluate(() => getComputedStyle(document.body).position)).toBe("static");
  expect(await page.evaluate(() => window.scrollY)).toBe(200);
});

// The pin's sharpest edge: a pinned document has no scroll range, so every
// `window.scrollTo` in the app goes quiet without saying so. Turning to a
// chapter chosen from the day's ten is the one a reader meets every morning —
// it scrolls to the top of the new chapter and reveals the chrome, both while
// the sheet is still up.
test("a chapter turned from the day's ten opens at its top, with the chrome back", async ({ page }) => {
  await page.goto("/");
  const onboarding = page.locator("#onboarding");
  await expect(onboarding).toBeVisible();
  await onboarding.locator("[data-secondary]").click();
  await expect(onboarding).toBeHidden();

  // Well down the chapter, and the chrome hidden by having gone there.
  await page.evaluate(() => window.scrollTo(0, 900));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(900);

  await page.locator("#dock-reference").evaluate((node: HTMLButtonElement) => node.click());
  await expect(page.locator("#day-sheet")).toBeVisible();
  await page.locator("#day-list .sheet-row").nth(1).click();
  await expect(page.locator("#day-sheet")).toBeHidden();

  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await expect(page.locator(".topbar")).not.toHaveAttribute("data-hidden", "");
  await expect(page.locator(".dock")).not.toHaveAttribute("data-hidden", "");
  // Everything else painted from the scroll position, too. The unpin restores
  // a page that is often already where it is going, and a scroll that does not
  // move fires no event — so the reading-progress bar and the header hairline
  // have to be told the reading moved rather than left to notice.
  await expect.poll(() => page.evaluate(() =>
    document.getElementById("reading-progress")!.style.width)).toBe("0%");
  await expect(page.locator(".topbar")).not.toHaveAttribute("data-scrolled", "");
});

// Two sheets have never been open at once by design, but the reading page has
// enough of them that "never" is not worth betting the reader's place on: the
// pin is counted, so the first one to open takes the position and the last one
// to close gives it back.
test("stacked sheets hand the reading place back only once they have all gone", async ({ page }) => {
  await page.goto("/");
  // A fresh reader meets the walkthrough first. Waited for and dismissed
  // rather than raced past: it arrives a third of a second after the reading
  // does, and a test that opens its own sheet in that gap is testing the
  // walkthrough by accident.
  const onboarding = page.locator("#onboarding");
  await expect(onboarding).toBeVisible();
  await onboarding.locator("[data-secondary]").click();
  await expect(onboarding).toBeHidden();
  await expect.poll(() => page.evaluate(() => document.querySelectorAll('.sheet-root[data-state="open"]').length)).toBe(0);

  await page.evaluate(() => window.scrollTo(0, 300));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(300);

  // Both opened through their own buttons, but pressed rather than tapped:
  // the dock hides itself on the way down the page, and this test is about
  // what the pin does with two sheets, not about reaching them.
  await page.locator("#dock-reference").evaluate((node: HTMLButtonElement) => node.click());
  await expect(page.locator("#day-sheet")).toBeVisible();
  await page.locator("#today-date").evaluate((node: HTMLButtonElement) => node.click());
  await expect(page.locator("#place-sheet")).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).position)).toBe("fixed");

  await page.locator("#place-cancel").click();
  await expect(page.locator("#place-sheet")).toBeHidden();
  // One still up: the page stays where it is.
  expect(await page.evaluate(() => getComputedStyle(document.body).position)).toBe("fixed");
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  await page.locator("#day-sheet-done").click();
  await expect(page.locator("#day-sheet")).toBeHidden();
  expect(await page.evaluate(() => getComputedStyle(document.body).position)).toBe("static");
  expect(await page.evaluate(() => window.scrollY)).toBe(300);
});
