// The bottom sheet: the one place in the app that layers, floats, and rounds.
//
// It exists because the two things worth interrupting a reader for — the first
// visit, and the first morning in the installed app — are conversations, not
// page furniture. A sheet says "this will be over in a moment" in a vocabulary
// every phone already speaks: it rises from the bottom edge, it is dismissed by
// pushing it back down, and it takes the page with it when it goes.
//
// This module is only the mechanics — rise, dismiss, drag, focus, progress.
// What goes inside is the caller's business.

const DRAG_CLOSE_DISTANCE = 88;
const DRAG_CLOSE_VELOCITY = 0.55; // px per ms
// Longer than the slowest thing leaving — the panel's .34s descent — so nothing
// is taken away mid-transition and the last frame of the exit is a clean one.
const CLOSE_DURATION = 360;

const reducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------------------------------------------------------------------------
// Holding the page still
// ---------------------------------------------------------------------------
// A sheet is modal, so the page under it does not move. `overscroll-behavior`
// on the scrolling part of the sheet was the whole defence before this, and it
// only ever answered for touches that began inside something already
// scrollable — a finger on the title, on the foot, on a sheet short enough not
// to scroll, or dragging the panel down, all went through to the document and
// took the reading with them.
//
// The body is pinned rather than `overflow:hidden` on the root, because iOS
// Safari ignores the latter. Ref-counted: two sheets have never been open at
// once, but the reading page has enough of them that "never" is not worth
// betting the scroll position on.
let lockDepth = 0;
let lockedAt = 0;
const unpinned = new Set<() => void>();

/** Runs once the last sheet has gone and the reading has been put back.
    Nothing can wait on a scroll event for this: the restore is a no-op
    whenever the page is already where it is going — a chapter turned from the
    day's ten sets the pin to the top and then closes the sheet — and a no-op
    scroll fires nothing. Anything painted from the scroll position has to be
    told instead. */
export const onPageUnpinned = (run: () => void): void => { unpinned.add(run); };

const lockPage = (): void => {
  if (lockDepth++ > 0) return;
  lockedAt = window.scrollY;
  // Taking the document out of flow takes its scrollbar with it. On a platform
  // that draws a classic one — anything that is not macOS — the page behind
  // would widen by its width and snap back on the way out, which is a whole
  // reading column reflowing to answer a question about a sheet.
  const gutter = window.innerWidth - document.documentElement.clientWidth;
  const style = document.body.style;
  style.position = "fixed";
  style.top = `${-lockedAt}px`;
  style.left = "0";
  style.right = "0";
  style.width = "100%";
  if (gutter > 0) style.paddingRight = `${gutter}px`;
};

// Where the reading is, whether or not a sheet is holding it still.
//
// A pinned body has no scroll range, so `window.scrollTo` against it does
// nothing at all — silently. Three places in the app move the page while a
// sheet is up or on its way out: turning to a chapter chosen from the day's
// ten, the same from the audio queue, and the walkthrough putting the
// Scripture into the strip above itself. All three went quiet the moment the
// pin was added, and all three are the point of the thing they belong to. The
// pin's own offset is what moves instead, which is also what the page is put
// back to when the last sheet goes.
/** Where the reading will be once the last sheet has gone — `scrollY` while
    nothing is pinned, and the pin's own offset while something is. Anything
    that remembers a scroll position across a sheet has to ask this rather than
    the document, which reads 0 for as long as it is out of flow. */
export const pageScrollY = (): number => (lockDepth > 0 ? lockedAt : window.scrollY);

export const scrollPage = (top: number, smooth = false): void => {
  const y = Math.max(0, Math.round(top));
  const eased = smooth && !reducedMotion();
  if (lockDepth === 0) {
    window.scrollTo({ top: y, left: 0, behavior: eased ? "smooth" : "auto" });
    return;
  }
  lockedAt = y;
  const style = document.body.style;
  style.transition = eased ? "top .5s var(--sheet-ease)" : "";
  style.top = `${-y}px`;
};

const unlockPage = (): void => {
  if (lockDepth === 0 || --lockDepth > 0) return;
  const style = document.body.style;
  style.position = "";
  style.top = "";
  style.left = "";
  style.right = "";
  style.width = "";
  style.transition = "";
  style.paddingRight = "";
  // Instant, and before the sheet has finished going down: the page has to be
  // back where it was by the time it is visible again, or the descent uncovers
  // the top of the reading instead of the line someone left off on.
  window.scrollTo({ top: lockedAt, left: 0, behavior: "instant" });
  for (const run of unpinned) run();
};

export type SheetOptions = {
  /** Runs whenever the sheet closes, however it was closed. */
  onClose?: (reason: SheetCloseReason) => void;
};

export type SheetCloseReason = "scrim" | "escape" | "drag" | "code";

export type Sheet = {
  root: HTMLElement;
  panel: HTMLElement;
  isOpen: () => boolean;
  open: () => void;
  close: (reason?: SheetCloseReason) => void;
  /** Which of how many, zero-based. Draws the row of dots under the handle. */
  setSteps: (index: number, total: number) => void;
  /** "light" lifts the scrim so the reading behind can be seen changing. */
  setDim: (level: "full" | "light") => void;
  /** The heading in the fixed bar, for a sheet whose view changes under it. */
  setTitle: (text: string) => void;
  /** The heading element, for a caller that has to put focus on it. */
  heading: HTMLElement | null;
  /** Which element inside the well actually scrolls. The body by default; a
      stepped sheet names the step it is showing. Null puts it back. */
  setScroller: (element: HTMLElement | null) => void;
  /** Re-ask whether either edge of the well has anything under it. */
  syncEdges: () => void;
};

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

// A pointer that starts on a control is that control's; only the rest of the
// sheet is draggable.
const isControl = (target: EventTarget | null): boolean =>
  target instanceof Element && Boolean(target.closest("input,select,textarea,button,a,label"));

export const createSheet = (id: string, options: SheetOptions = {}): Sheet | null => {
  const root = document.getElementById(id);
  const panel = root?.querySelector<HTMLElement>("[data-sheet-panel]");
  const scrim = root?.querySelector<HTMLElement>("[data-sheet-scrim]");
  const body = root?.querySelector<HTMLElement>("[data-sheet-body]");
  if (!root || !panel || !scrim || !body) return null;

  let open = false;
  let closeTimer = 0;
  let restoreFocus: HTMLElement | null = null;
  const backgroundInert = new Map<HTMLElement, boolean>();

  const setBackgroundInert = (inert: boolean): void => {
    if (inert) {
      backgroundInert.clear();
      for (const sibling of Array.from(root.parentElement?.children ?? [])) {
        if (!(sibling instanceof HTMLElement) || sibling === root) continue;
        backgroundInert.set(sibling, sibling.inert);
        sibling.inert = true;
      }
      return;
    }
    for (const [sibling, wasInert] of backgroundInert) {
      if (sibling.isConnected) sibling.inert = wasInert;
    }
    backgroundInert.clear();
  };

  // A page control, the way a phone does it: one dot per step, the one you are
  // on stretched into a lozenge, the ones behind you filled and the ones ahead
  // quiet. It says "this is short" without drawing a bar that implies a
  // percentage nobody is measuring.
  const dots = root.querySelector<HTMLElement>("[data-sheet-dots]");
  const setSteps = (index: number, total: number): void => {
    if (!dots) return;
    while (dots.children.length > total) dots.lastElementChild!.remove();
    while (dots.children.length < total) dots.appendChild(document.createElement("span"));
    Array.from(dots.children).forEach((dot, position) => {
      dot.toggleAttribute("data-on", position === index);
      dot.toggleAttribute("data-done", position < index);
    });
    dots.setAttribute("aria-valuemax", String(total));
    dots.setAttribute("aria-valuenow", String(index + 1));
    dots.setAttribute("aria-valuetext", `Step ${index + 1} of ${total}`);
  };

  const setDim = (level: "full" | "light"): void => {
    root.dataset.dim = level;
  };

  const heading = root.querySelector<HTMLElement>("[data-sheet-heading]");
  const setTitle = (text: string): void => {
    if (heading) heading.textContent = text;
  };

  // -------------------------------------------------------------------------
  // The edges of the well
  // -------------------------------------------------------------------------
  // A list sliced clean by the foot reads as a list that ends there. The last
  // of the page dissolves into the paper instead, which is the phone's own way
  // of saying there is more under your thumb — and the top edge does the same,
  // because a view that opens part-way down (the plan step, a restored scroll
  // position) has no memory of scrolling to explain why it begins mid-air.
  //
  // This used to belong to the walkthrough alone. It belongs to the well now,
  // so every sheet that outgrows its height says so the same way.
  const well = root.querySelector<HTMLElement>("[data-sheet-well]");
  let scroller: HTMLElement = body;

  const syncEdges = (): void => {
    if (!well) return;
    const room = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    well.toggleAttribute("data-more", room > 2);
    well.toggleAttribute("data-less", scroller.scrollTop > 2);
  };

  const setScroller = (element: HTMLElement | null): void => {
    scroller = element ?? body;
    syncEdges();
  };

  if (well) {
    // Scroll does not bubble, so the well hears it on the way down. Mutations
    // cover anything written into a view — usually the line saying why a save
    // failed, which is exactly the thing that must not be left under the fade.
    // The well's own box covers a foot that grew a second button and a phone
    // that turned. A late webfont is neither: it changes the height of text
    // already written, so it is asked for once.
    well.addEventListener("scroll", syncEdges, true);
    // `hidden` is watched as well as content, because a sheet that reveals a
    // block already in its markup — the offline-audio panel, a plan-flow view
    // — changes what fits without adding a node or a character. Only `hidden`,
    // so the well's own data-more/data-less can never feed this back to
    // itself.
    new MutationObserver(syncEdges).observe(well, {
      subtree: true, childList: true, characterData: true, attributeFilter: ["hidden"],
    });
    new ResizeObserver(syncEdges).observe(well);
    document.fonts?.ready.then(syncEdges, () => { /* the fallback face is what fits */ });
  }

  const doOpen = (): void => {
    if (open) return;
    open = true;
    clearTimeout(closeTimer);
    restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBackgroundInert(true);
    // A sheet that is opening is not background, whatever a sheet already up
    // decided about it a moment ago. Two have never been open at once by
    // design, but when it happened the one on top was inert — visible, on the
    // screen, and refusing every tap — because the first sheet had marked all
    // of its siblings on the way in and nothing ever unmarked the one that
    // then opened.
    root.inert = false;
    lockPage();
    root.hidden = false;
    // The sheet is laid out at its resting position before the state flips, or
    // the browser has nothing to animate from.
    void root.offsetHeight;
    root.dataset.state = "open";
    // The panel itself takes focus rather than the first field: a keyboard
    // should not spring up before anyone has asked for one.
    panel.focus({ preventScroll: true });
    // Measurable at last: a hidden well has no scroll range, so the fades can
    // only be settled once the sheet is on screen.
    syncEdges();
  };

  const doClose = (reason: SheetCloseReason = "code"): void => {
    if (!open) return;
    open = false;
    root.dataset.state = "closing";
    panel.style.transform = "";
    scrim.style.opacity = "";
    document.documentElement.style.removeProperty("--sheet-pull");
    root.removeAttribute("data-dragging");
    setBackgroundInert(false);
    unlockPage();
    const finish = (): void => {
      root.hidden = true;
      delete root.dataset.state;
    };
    if (reducedMotion()) finish();
    else closeTimer = window.setTimeout(finish, CLOSE_DURATION);
    if (restoreFocus?.isConnected) restoreFocus.focus({ preventScroll: true });
    restoreFocus = null;
    options.onClose?.(reason);
  };

  scrim.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    doClose("scrim");
  });

  addEventListener("keydown", (event) => {
    if (!open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      doClose("escape");
      return;
    }
    // A modal sheet keeps the tab order to itself; the page behind is not
    // reachable while it is up.
    if (event.key !== "Tab") return;
    const focusable = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE))
      .filter((element) => element.offsetParent !== null || element === panel);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey && (active === first || active === panel)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  });

  // -------------------------------------------------------------------------
  // Push it back down
  // -------------------------------------------------------------------------
  // Dragging starts on the grip always, and anywhere else only when the
  // content is already scrolled to its top — the same rule iOS uses, and the
  // reason a long step can still be read with a thumb. What scrolls is not
  // always the body: a fixed-height stepped sheet scrolls each step inside it,
  // so the question is asked of everything between the finger and the panel.
  const scrolled = (target: EventTarget | null): boolean => {
    for (let node = target instanceof Element ? target : null; node && node !== panel; node = node.parentElement) {
      if (node.scrollTop > 0) return true;
    }
    return false;
  };

  let pointer = -1;
  let startY = 0;
  let lastY = 0;
  let lastTime = 0;
  let velocity = 0;
  let offset = 0;

  const grip = root.querySelector<HTMLElement>("[data-sheet-grip]");

  const beginDrag = (event: PointerEvent): void => {
    // A wide screen presents this component as a centred dialog. Dragging it
    // down has no spatial meaning there, and can leave an inline transform
    // fighting the dialog's scale transition after a window resize.
    if (matchMedia("(min-width: 60em)").matches || !open || pointer !== -1 || event.button !== 0) return;
    const onGrip = Boolean(grip && event.target instanceof Node && grip.contains(event.target));
    if (!onGrip && (scrolled(event.target) || isControl(event.target))) return;
    pointer = event.pointerId;
    startY = lastY = event.clientY;
    lastTime = event.timeStamp;
    velocity = 0;
    offset = 0;
  };

  const moveDrag = (event: PointerEvent): void => {
    if (event.pointerId !== pointer) return;
    const delta = event.clientY - startY;
    if (offset === 0 && delta < 4) return;
    if (!root.hasAttribute("data-dragging")) {
      root.setAttribute("data-dragging", "");
      panel.setPointerCapture(pointer);
    }
    // Downward only, with resistance if someone pulls up.
    offset = delta > 0 ? delta : delta / 4;
    const elapsed = event.timeStamp - lastTime;
    if (elapsed > 0) velocity = (event.clientY - lastY) / elapsed;
    lastY = event.clientY;
    lastTime = event.timeStamp;
    panel.style.transform = `translateY(${Math.max(0, offset)}px)`;
    const fade = Math.max(0, 1 - Math.max(0, offset) / (panel.offsetHeight || 400));
    scrim.style.opacity = String(fade);
    // The receded page follows the pull (global.css reads this), so dragging
    // the sheet down brings the page back up under the same finger.
    document.documentElement.style.setProperty("--sheet-pull", String(1 - fade));
  };

  const endDrag = (event: PointerEvent): void => {
    if (event.pointerId !== pointer) return;
    const dragged = root.hasAttribute("data-dragging");
    pointer = -1;
    root.removeAttribute("data-dragging");
    if (!dragged) return;
    if (offset > DRAG_CLOSE_DISTANCE || velocity > DRAG_CLOSE_VELOCITY) {
      doClose("drag");
      return;
    }
    // Not far enough: it springs back to where it was, and the page settles
    // back down behind it.
    panel.style.transform = "";
    scrim.style.opacity = "";
    document.documentElement.style.removeProperty("--sheet-pull");
  };

  panel.addEventListener("pointerdown", beginDrag);
  panel.addEventListener("pointermove", moveDrag);
  panel.addEventListener("pointerup", endDrag);
  panel.addEventListener("pointercancel", endDrag);

  return {
    root,
    panel,
    isOpen: () => open,
    open: doOpen,
    close: doClose,
    setSteps,
    setDim,
    setTitle,
    heading,
    setScroller,
    syncEdges,
  };
};
