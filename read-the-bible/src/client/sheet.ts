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
// Longer than the slowest thing leaving — the scrim's .34s fade — so nothing
// is taken away mid-transition and the last frame of the exit is a clean one.
const CLOSE_DURATION = 380;

const reducedMotion = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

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
  /** 0–1. Drives the hairline progress bar across the top. */
  setProgress: (fraction: number) => void;
  /** "light" lifts the scrim so the reading behind can be seen changing. */
  setDim: (level: "full" | "light") => void;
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

  const setProgress = (fraction: number): void => {
    root.style.setProperty("--sheet-progress", String(Math.min(1, Math.max(0, fraction))));
    const bar = root.querySelector("[data-sheet-progress]");
    bar?.setAttribute("aria-valuenow", String(Math.round(fraction * 100)));
  };

  const setDim = (level: "full" | "light"): void => {
    root.dataset.dim = level;
  };

  const doOpen = (): void => {
    if (open) return;
    open = true;
    clearTimeout(closeTimer);
    restoreFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setBackgroundInert(true);
    root.hidden = false;
    // The sheet is laid out at its resting position before the state flips, or
    // the browser has nothing to animate from.
    void root.offsetHeight;
    root.dataset.state = "open";
    // The panel itself takes focus rather than the first field: a keyboard
    // should not spring up before anyone has asked for one.
    panel.focus({ preventScroll: true });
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
  // reason a long step can still be read with a thumb.
  let pointer = -1;
  let startY = 0;
  let lastY = 0;
  let lastTime = 0;
  let velocity = 0;
  let offset = 0;

  const grip = root.querySelector<HTMLElement>("[data-sheet-grip]");

  const beginDrag = (event: PointerEvent): void => {
    if (!open || pointer !== -1 || event.button !== 0) return;
    const onGrip = Boolean(grip && event.target instanceof Node && grip.contains(event.target));
    if (!onGrip && (body.scrollTop > 0 || isControl(event.target))) return;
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
    setProgress,
    setDim,
  };
};
