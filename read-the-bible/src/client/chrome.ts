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
// A fixed element is placed against the layout viewport, and on iOS that
// viewport keeps the height it had while Safari's toolbar was collapsed. Let
// the toolbar back — by scrolling up, or by tapping the address bar — and it
// is drawn over the bottom of a page that still believes it is that tall, so
// anything pinned near the bottom edge is left underneath it. That is the dock
// half-swallowed by the tab bar.
//
// The visual viewport knows the truth, so it is asked how much of the bottom
// is currently covered, and everything that hangs off the bottom edge — the
// dock, the install bar, the sheets, the debug menu — stands off by that much.
// It is 0px wherever the browser gets this right, so nothing moves where
// nothing was wrong.

const viewport = window.visualViewport;

const syncViewportBottom = (): void => {
  if (!viewport) return;
  // While pinch-zoomed the visual viewport is a window onto the page rather
  // than a shortened screen, and the difference means something else entirely.
  const covered = viewport.scale > 1.01
    ? 0
    : document.documentElement.clientHeight - viewport.height - viewport.offsetTop;
  const inset = covered > 0 && covered < MAX_CHROME_INSET ? Math.round(covered) : 0;
  document.documentElement.style.setProperty("--viewport-bottom", `${inset}px`);
};

if (viewport) {
  viewport.addEventListener("resize", syncViewportBottom);
  viewport.addEventListener("scroll", syncViewportBottom);
}
addEventListener("orientationchange", () => setTimeout(syncViewportBottom, 120));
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
  syncViewportBottom();
  revealChrome();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") syncViewportBottom();
});

paint();
