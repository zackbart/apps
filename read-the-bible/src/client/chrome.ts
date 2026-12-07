// The chrome getting out of the way.
//
// The header and the dock answer different questions — where you are in the
// app, and where you are in the reading — but they behave as one thing on
// scroll: both leave on the way down, both return on the way up. Anything
// else and a reader on a phone loses the top of the page to one of them while
// the other is still there.
//
// The hairline under the header appears only once the page has moved, and the
// reading page's progress line sits above the header so it survives the
// collapse.

import { syncThemeColor } from "./shared";
import { onPageUnpinned, pageScrollY } from "./sheet";

const HIDE_AFTER = 140; // don't take the chrome away at the top of a page
const ALWAYS_SHOW_ABOVE = 80;
const THRESHOLD = 6; // ignore the jitter of a settling scroll
// The last screen is not somewhere the reader is passing through, and the page
// is already holding a dock's worth of room open down there. Leaving on the way
// down would spend that room on nothing and take the turn to the next chapter
// away at the moment the text runs out.
const END_REVEAL = 24;
// Below this, an overlap is a browser's own toolbar and worth standing off
// from; above it, the viewport is being resized around something the reader
// opened on purpose — a keyboard — and the page should not chase it.
const MAX_CHROME_INSET = 180;

const topbar = document.getElementById("topbar");
const dock = document.getElementById("dock");
const progress = document.getElementById("reading-progress");

// The browser's own bar is tinted from theme-color, which BaseLayout resolves
// before first paint. A reader who has pinned no surface follows the system,
// and the system can change while the page is open — so every page, not just
// the one carrying the surface picker, keeps the tint in step. Picking a
// surface is the other way it changes, and prefs.ts owns that.
// Held in a const rather than listened to in passing: a query list is only
// guaranteed to outlive the statement that made it if something still refers
// to it.
const systemDark = matchMedia("(prefers-color-scheme: dark)");
systemDark.addEventListener("change", syncThemeColor);

// ---------------------------------------------------------------------------
// Where the bottom of the screen actually is
// ---------------------------------------------------------------------------
//
// A fixed element is placed against the layout viewport, and when a browser's
// bottom bar comes back — by scrolling up, or by tapping the address bar — the
// bar is drawn over a page that has not caught up, and anything pinned near
// the bottom edge is left underneath it. That is the dock half-swallowed by
// the tab bar.
//
// Asking the viewport APIs how tall things are is not enough. Safari on
// iOS 26 resizes the reported viewport when its bar expands but goes on
// rendering fixed elements against the height it used to have, so the numbers
// agree with each other while the picture disagrees with both. So instead of
// trusting the report, the rendering is measured directly: a probe is pinned
// to bottom:0, and wherever the browser actually paints it is where fixed
// bottoms actually are. The gap between that and the bottom of the visual
// viewport is how much of the page's bottom edge is covered, whatever the
// browser, whatever the bug.
//
// Everything that hangs off the bottom edge — the dock, the install bar, the
// sheets, the debug menu — stands off by that much. It is 0px wherever the
// browser renders fixed elements where it says it does, so nothing moves
// where nothing was wrong.

const viewport = window.visualViewport;

// No size, no paint, no pointer: the probe exists only to be laid out. It
// stands exactly where the bottom chrome stands — the same env() plus the
// same var — so measuring the probe is measuring the chrome, with every
// browser quirk included. Whatever env() resolves to, whatever viewport the
// browser actually renders fixed elements against, the probe's distance past
// the visible bottom IS the correction still owed: publish it and the error
// goes to zero, by construction. No arithmetic about safe areas to get wrong
// twice.
const probe = document.createElement("div");
probe.setAttribute("aria-hidden", "true");
probe.style.cssText =
  "position:fixed;left:0;width:1px;height:1px;"
  + "bottom:calc(env(safe-area-inset-bottom,0px) + var(--viewport-bottom,0px));"
  + "visibility:hidden;pointer-events:none;";
document.body.appendChild(probe);

let published = 0;

const syncViewportBottom = (): void => {
  if (!viewport) return;
  // What the inset would have to be for the probe to land exactly on the
  // visible bottom: what it is now, plus how far below that bottom the probe
  // actually rendered. (The rect read forces layout, so the previous write is
  // always reflected — the loop cannot chase its own tail.) While pinch-zoomed
  // the visual viewport is a window onto the page rather than a shortened
  // screen, and the difference means something else entirely.
  const wanted = viewport.scale > 1.01
    ? 0
    : published + probe.getBoundingClientRect().bottom
      - (viewport.offsetTop + viewport.height);
  // > 1, not > 0: sub-pixel disagreement between a client rect and the visual
  // viewport is rounding, not a toolbar.
  const inset = wanted > 1 && wanted < MAX_CHROME_INSET ? Math.round(wanted) : 0;
  if (inset === published) return;
  published = inset;
  document.documentElement.style.setProperty("--viewport-bottom", `${inset}px`);
};

// A toolbar animates over a third of a second or so, and its events arrive
// whenever they please — sometimes mid-animation, sometimes only once it is
// done. Rather than guess which, any viewport event starts a short per-frame
// watch that measures until the geometry has held still for a dozen frames,
// so the dock rides the bar as closely as the browser reports it instead of
// lurching after it. Between events the loop does not exist, so a page at
// rest — which is almost always — pays nothing.
const SETTLED_FRAMES = 12;
let stable = 0;
let watchFrame = 0;

const watch = (): void => {
  const before = published;
  syncViewportBottom();
  stable = published === before ? stable + 1 : 0;
  watchFrame = stable < SETTLED_FRAMES ? requestAnimationFrame(watch) : 0;
};

const requestSync = (): void => {
  stable = 0;
  if (!watchFrame) watchFrame = requestAnimationFrame(watch);
};

if (viewport) {
  viewport.addEventListener("resize", requestSync);
  viewport.addEventListener("scroll", requestSync);
}
// The layout viewport moves without the visual viewport noticing on iOS 26,
// where the bar resizes the window itself.
addEventListener("resize", requestSync);
addEventListener("orientationchange", requestSync);
syncViewportBottom();

let last = scrollY;
let frame = 0;

const paint = (): void => {
  frame = 0;
  const y = scrollY;

  // A sheet is up: the page behind it is pinned (sheet.ts) and not being read.
  // Nothing here is measurable while it is — a pinned body takes the document
  // out of flow, so scrollY reads 0 and the page has no scroll height — and
  // chrome that slides while a modal is open reads as a glitch either way. The
  // unpin restores the scroll position, which fires this again with real
  // numbers.
  if (document.querySelector('.sheet-root[data-state="open"]')) return;

  if (progress) {
    const max = document.documentElement.scrollHeight - innerHeight;
    progress.style.width = `${max > 0 ? Math.min(100, (y / max) * 100) : 0}%`;
  }

  topbar?.toggleAttribute("data-scrolled", y > 2);

  if (y > last + THRESHOLD && y > HIDE_AFTER) {
    topbar?.setAttribute("data-hidden", "");
    dock?.setAttribute("data-hidden", "");
  } else if (y < last - THRESHOLD || y < ALWAYS_SHOW_ABOVE) {
    topbar?.removeAttribute("data-hidden");
    dock?.removeAttribute("data-hidden");
  }

  // The bottom of the page keeps the dock, and only the dock: the room down
  // there is already being held for it, and the header has no such claim — it
  // would come back over a line the reader is still on.
  if (document.documentElement.scrollHeight - (y + innerHeight) <= END_REVEAL) {
    dock?.removeAttribute("data-hidden");
  }

  last = y;
};

addEventListener("scroll", () => {
  if (!frame) frame = requestAnimationFrame(paint);
}, { passive: true });

// A sheet was up, so paint() has been standing down for as long as it was —
// and the page may have moved underneath it, without a scroll event to say so.
// The reading-progress bar and the header's hairline are painted from the
// scroll position and from nowhere else, so a chapter turned from the day's
// ten opened at its top with the bar still two thirds across.
onPageUnpinned(() => {
  if (!frame) frame = requestAnimationFrame(paint);
});

// Whatever put the reader here — a turned page, a sheet closing — the chrome
// comes back rather than staying hidden from the last gesture.
export const revealChrome = (): void => {
  topbar?.removeAttribute("data-hidden");
  dock?.removeAttribute("data-hidden");
  // Not `scrollY`: while a sheet holds the page still the document is out of
  // flow and reads 0, so recording that would make the restore on the way out
  // look like a long scroll down and hide the chrome this just revealed.
  last = pageScrollY();
};

// Coming back to a page that was restored from the back/forward cache, or left
// in another tab, is the other way to find the chrome parked somewhere the
// reader cannot reach: whatever the last gesture was, it no longer applies.
addEventListener("pageshow", () => {
  requestSync();
  revealChrome();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") requestSync();
});

paint();
