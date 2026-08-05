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

const HIDE_AFTER = 140; // don't take the chrome away at the top of a page
const ALWAYS_SHOW_ABOVE = 80;
const THRESHOLD = 6; // ignore the jitter of a settling scroll
// Below this, an overlap is a browser's own toolbar and worth standing off
// from; above it, the viewport is being resized around something the reader
// opened on purpose — a keyboard — and the page should not chase it.
const MAX_CHROME_INSET = 180;

const topbar = document.getElementById("topbar");
const dock = document.getElementById("dock");
const progress = document.getElementById("reading-progress");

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
// lives in <body> so it is subject to everything the dock is subject to. Its
// padding resolves env() so the safe area can be read back as a number; the
// padding grows the box upward while bottom:0 pins the edge being measured.
const probe = document.createElement("div");
probe.setAttribute("aria-hidden", "true");
probe.style.cssText =
  "position:fixed;bottom:0;left:0;width:1px;height:1px;box-sizing:border-box;"
  + "padding-bottom:env(safe-area-inset-bottom,0px);"
  + "visibility:hidden;pointer-events:none;";
document.body.appendChild(probe);

let published = -1;

const syncViewportBottom = (): void => {
  if (!viewport) return;
  // While pinch-zoomed the visual viewport is a window onto the page rather
  // than a shortened screen, and the difference means something else entirely.
  const covered = viewport.scale > 1.01
    ? 0
    : probe.getBoundingClientRect().bottom - (viewport.offsetTop + viewport.height);
  // Everything that consumes --viewport-bottom adds env(safe-area-inset-bottom)
  // of its own, and a toolbar that covers the bottom edge covers the safe area
  // with it — so only the part of the overlap the safe area does not already
  // answer for is published. Otherwise the dock stands off twice and floats
  // high above the bar.
  const safe = parseFloat(getComputedStyle(probe).paddingBottom) || 0;
  // covered > 1, not > 0: sub-pixel disagreement between a client rect and
  // the visual viewport is rounding, not a toolbar.
  const inset = covered > 1 && covered < MAX_CHROME_INSET
    ? Math.max(0, Math.round(covered - safe))
    : 0;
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

  if (progress) {
    const max = document.documentElement.scrollHeight - innerHeight;
    progress.style.width = `${max > 0 ? Math.min(100, (y / max) * 100) : 0}%`;
  }

  topbar?.toggleAttribute("data-scrolled", y > 2);

  // A sheet is up: the page behind it is not being read, and chrome that
  // slides while a modal is open reads as a glitch.
  if (document.querySelector('.sheet-root[data-state="open"]')) {
    last = y;
    return;
  }

  if (y > last + THRESHOLD && y > HIDE_AFTER) {
    topbar?.setAttribute("data-hidden", "");
    dock?.setAttribute("data-hidden", "");
  } else if (y < last - THRESHOLD || y < ALWAYS_SHOW_ABOVE) {
    topbar?.removeAttribute("data-hidden");
    dock?.removeAttribute("data-hidden");
  }
  last = y;
};

addEventListener("scroll", () => {
  if (!frame) frame = requestAnimationFrame(paint);
}, { passive: true });

// Whatever put the reader here — a turned page, a sheet closing — the chrome
// comes back rather than staying hidden from the last gesture.
export const revealChrome = (): void => {
  topbar?.removeAttribute("data-hidden");
  dock?.removeAttribute("data-hidden");
  last = scrollY;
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
