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

const topbar = document.getElementById("topbar");
const dock = document.getElementById("dock");
const progress = document.getElementById("reading-progress");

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

paint();
