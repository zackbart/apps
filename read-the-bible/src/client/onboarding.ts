// The first visit.
//
// Someone who has never been here does not need a tour; they need to know what
// the ten lists are, that today is their day one, and then to be left alone
// with the reading. So this is five short questions in a sheet, every one of
// them skippable, over a page that has already loaded the chapters behind it.
//
// It is offered until it is answered. Reaching the end and pressing skip are
// answers, and both are remembered here and on the reader's row; a sheet
// swiped away mid-flow, or a tab closed on step two, is not — the walkthrough
// simply offers itself again on the next visit.
//
// Every step is answered from the same two buttons in the sheet's foot. The
// question above them changes; the buttons stay where the thumb left them.
import { createSheet } from "./sheet";
import { isIos, standalone } from "./push";
import {
  ONBOARDING_CLOSED_EVENT, announcePreferences, announceTranslation, applyFont,
  detectedTimeZone, escapeHtml, hourLabel, jsonBody, markOnboarded, syncChipNote,
  timeInZone, timeZones, zoneCity, zoneRegion,
  type FontPreference, type Profile, type TranslationPreference,
} from "./shared";

const INSTALL_DISMISSED_KEY = "read-the-bible-install-dismissed";

// The install bar's deferred prompt, captured once in BaseLayout and shared,
// because the same invitation is made in two places and the browser hands the
// event out only once.
type InstallPrompt = Event & { prompt: () => void; userChoice: Promise<{ outcome: string }> };
const installPrompt = (): InstallPrompt | null =>
  (window as Window & { __rtbInstall?: { deferred: InstallPrompt | null } }).__rtbInstall?.deferred ?? null;

// The icons iOS itself shows, at the size the instructions set them: the reader
// is matching a picture, not parsing words.
const SHARE_GLYPH = '<svg viewBox="0 0 16 20" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5"><path d="M8 12V2M4.5 5 8 1.5 11.5 5"/><path d="M5 8H2v10.5h12V8h-3"/></g></svg>';
const ADD_GLYPH = '<svg viewBox="0 0 20 20" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5"><rect x="1.75" y="1.75" width="16.5" height="16.5" rx="4"/><path d="M10 6.5v7M6.5 10h7"/></g></svg>';
const HOME_GLYPH = '<svg viewBox="0 0 20 20" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2" width="6.6" height="6.6" rx="1.6"/><rect x="11.4" y="2" width="6.6" height="6.6" rx="1.6"/><rect x="2" y="11.4" width="6.6" height="6.6" rx="1.6"/><rect x="11.4" y="11.4" width="6.6" height="6.6" rx="1.6"/></g></svg>';

const reduced = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

const savePreference = async (body: Record<string, string>): Promise<void> => {
  try {
    await fetch("/api/profile/preferences", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    // The choice is already applied here; the profile catches up next time.
  }
};

// How the walkthrough went, told to the reader's row so the outcomes can be
// read off the table. "seen" goes when the sheet rises; an answer replaces it.
const reportOnboarding = (answer: "seen" | "completed" | "skipped"): void => {
  void fetch("/api/onboarding", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ answer }),
    // The completed/skipped report often races a page close; keepalive lets
    // the browser finish it on the way out.
    keepalive: true,
  }).catch(() => { /* the row stays 'seen'; next visit reports again */ });
};

/** What the foot offers on a given step. The primary is always the way on. */
type Plan = {
  primary: string;
  onPrimary: () => void;
  /** null hides the quiet button entirely, for a step with only one way out. */
  secondary: string | null;
  onSecondary?: () => void;
};

/** Answers whether the walkthrough was actually started, so a page that hides
    its own welcome for it can put the welcome back if it was not. */
export const startOnboarding = (profile: Profile): boolean => {
  const root = document.getElementById("onboarding");
  const stepsEl = root?.querySelector<HTMLElement>("[data-steps]");
  const primary = root?.querySelector<HTMLButtonElement>("[data-primary]");
  const secondary = root?.querySelector<HTMLButtonElement>("[data-secondary]");
  if (!root || !stepsEl || !primary || !secondary) return false;

  const steps = Array.from(stepsEl.querySelectorAll<HTMLElement>(".sheet-step"));
  const body = root.querySelector<HTMLElement>("[data-sheet-body]");
  const byStep = (key: string): HTMLElement | undefined => steps.find((step) => step.dataset.step === key);
  const find = <T extends HTMLElement>(key: string, selector: string): T | null =>
    byStep(key)?.querySelector<T>(selector) ?? null;
  // HTMLSelectElement does not overlap HTMLElement enough for a direct cast,
  // the same way it does not on the Preferences page.
  const findSelect = (key: string, selector: string): HTMLSelectElement | null =>
    (byStep(key)?.querySelector(selector) ?? null) as unknown as HTMLSelectElement | null;

  // The delivery step is only a question for someone who left an email; the
  // install step is not a question at all inside an installed app.
  const skipped = new Set<string>(["delivery"]);
  if (standalone()) skipped.add("install");

  let current = steps[0];
  let savedEmail: string | null = null;
  let reachedInstall = false;
  let deliveryBuilt = false;
  // How this walkthrough ended. Only the skip button and reaching the last
  // step are answers; a sheet swiped away mid-flow, or a tab closed on step
  // two, leaves this null — and an unanswered walkthrough offers itself again
  // on the next visit.
  let answered: "completed" | "skipped" | null = null;

  const sequence = (): HTMLElement[] =>
    steps.filter((step) => !skipped.has(step.dataset.step ?? ""));

  const sheet = createSheet("onboarding", {
    onClose: () => {
      // Closing on the final step — however it is closed — is completion:
      // there was nothing left to see.
      const order = sequence();
      if (!answered && order[order.length - 1] === current) answered = "completed";
      if (answered) {
        markOnboarded(answered);
        reportOnboarding(answered);
      }
      // Only someone who actually reached the invitation has declined it; a
      // reader who left at step one still meets the install bar on a later
      // visit, the way they always did.
      if (reachedInstall) {
        try { localStorage.setItem(INSTALL_DISMISSED_KEY, "1"); } catch { /* private mode */ }
      }
      dispatchEvent(new CustomEvent(ONBOARDING_CLOSED_EVENT, { detail: { email: savedEmail } }));
    },
  });
  if (!sheet) return false;

  // ---------------------------------------------------------------------------
  // The foot
  // ---------------------------------------------------------------------------

  let onPrimary = (): void => { /* replaced on every step */ };
  let onSecondary = (): void => { /* replaced on every step */ };
  // Bumped every time the foot is re-labelled, so a save that finishes by
  // moving to the next step cannot put the previous step's label back.
  let footVersion = 0;

  const setFoot = (plan: Plan): void => {
    footVersion += 1;
    primary.textContent = plan.primary;
    primary.disabled = false;
    onPrimary = plan.onPrimary;
    secondary.hidden = plan.secondary === null;
    if (plan.secondary !== null) secondary.textContent = plan.secondary;
    onSecondary = plan.onSecondary ?? (() => { /* hidden */ });
  };

  primary.addEventListener("click", () => onPrimary());
  secondary.addEventListener("click", () => onSecondary());

  // A button that is saving says so, and cannot be pressed twice. If the save
  // carried the reader onward, the step it landed on owns the label now.
  const busy = async (label: string, work: () => Promise<void>): Promise<void> => {
    const was = primary.textContent;
    const version = footVersion;
    primary.disabled = true;
    primary.textContent = label;
    try {
      await work();
    } finally {
      if (footVersion === version) {
        primary.disabled = false;
        primary.textContent = was;
      }
    }
  };

  // ---------------------------------------------------------------------------
  // Moving between steps
  // ---------------------------------------------------------------------------

  // Every step is absolutely placed in the same well, so the well's height is
  // what animates; the incoming step is measured before it is shown.
  const layout = (step: HTMLElement): void => {
    stepsEl.style.height = `${step.offsetHeight + 8}px`;
  };

  // The well's height is in pixels, so anything that reflows the step behind
  // it — a rotation, a keyboard opening over the email field, a phone's URL
  // bar collapsing — leaves that number describing the wrong step. Measured
  // again without a transition, because a resize is not a change of step and
  // should not look like one.
  let remeasure = 0;
  addEventListener("resize", () => {
    if (!sheet.isOpen()) return;
    clearTimeout(remeasure);
    remeasure = window.setTimeout(() => {
      stepsEl.style.transition = "none";
      layout(current);
      void stepsEl.offsetHeight;
      stepsEl.style.transition = "";
    }, 120);
  });

  const syncProgress = (): void => {
    const order = sequence();
    const index = order.indexOf(current);
    sheet.setProgress(order.length ? (index + 1) / order.length : 1);
  };

  const go = (next: HTMLElement | undefined, direction: 1 | -1 = 1): void => {
    if (!next || next === current) return;
    // The step that leaves goes the way the reader came from, and the one that
    // arrives comes from the other side: 14px is enough to read as direction.
    current.style.setProperty("--enter", `${-14 * direction}px`);
    next.style.setProperty("--enter", `${14 * direction}px`);
    current.removeAttribute("data-active");
    current.setAttribute("inert", "");
    next.removeAttribute("inert");
    next.setAttribute("data-active", "");
    current = next;
    // A step that scrolled starts the next one part-way down otherwise.
    if (body) body.scrollTop = 0;
    syncProgress();
    // Arriving is what fills a step in — the delivery step builds its four
    // hundred zones here, the install step picks its instructions — so the
    // well is measured after that, not before. Measuring first animated the
    // sheet to the height of an empty step and then corrected itself.
    enter(next);
    layout(next);
  };

  const advance = (): void => {
    const order = sequence();
    const next = order[order.indexOf(current) + 1];
    if (next) go(next);
    else sheet.close();
  };

  const skip = (): void => {
    answered = "skipped";
    sheet.close();
  };

  // ---------------------------------------------------------------------------
  // What each step does when it arrives
  // ---------------------------------------------------------------------------

  // The strip of page left above the sheet is a few lines tall, so it is the
  // Scripture itself that is put there — the title and the first verses, where
  // a change of translation or face can actually be seen.
  const revealReading = (): void => {
    const title = document.querySelector<HTMLElement>(".chapter-title");
    if (!title) return;
    // Summed offsetTops rather than a client rect: the page is scaled while
    // it recedes behind the sheet, and a rect would measure the scaled page.
    let top = -12;
    for (let node: HTMLElement | null = title; node; node = node.offsetParent as HTMLElement | null) {
      top += node.offsetTop;
    }
    scrollTo({ top, behavior: reduced() ? "auto" : "smooth" });
  };

  const enter = (step: HTMLElement): void => {
    const key = step.dataset.step;
    // On the Scripture step the scrim lifts and the page moves the first
    // chapter into the strip above the sheet, because the point of that step
    // is watching the reading change.
    sheet.setDim(key === "scripture" ? "light" : "full");
    if (key === "scripture") revealReading();
    if (key === "delivery") buildDelivery();
    if (key === "install") {
      reachedInstall = true;
      configureInstall();
      return; // configureInstall sets its own foot
    }
    setFoot(PLANS[key ?? "intro"]);
  };

  // ---------------------------------------------------------------------------
  // Step 2 — email
  // ---------------------------------------------------------------------------

  const emailForm = find<HTMLFormElement>("email", "[data-email-form]");
  const emailInput = find<HTMLInputElement>("email", "[data-email-input]");
  const emailMessage = find<HTMLElement>("email", "[data-email-message]");

  const saveEmail = async (): Promise<void> => {
    if (!emailInput || !emailMessage) return;
    const address = emailInput.value.trim();
    if (!address) {
      emailMessage.textContent = "Add an email address, or carry on without one.";
      layout(current);
      return;
    }
    emailMessage.textContent = "";
    await busy("Saving…", async () => {
      try {
        const response = await fetch("/api/profile", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: address, timeZone: detectedTimeZone() }),
        });
        const data = await jsonBody(response);
        if (!response.ok) {
          emailMessage.textContent = data.error || "Your place could not be saved.";
          layout(current);
          return;
        }
        savedEmail = address;
        // Now that there is somewhere to send it, when it arrives is worth asking.
        skipped.delete("delivery");
        advance();
      } catch {
        emailMessage.textContent = "Your place could not be saved. Check your connection and try again.";
        layout(current);
      }
    });
  };

  // The form carries no button of its own — the foot is the button — but a
  // reader who presses Enter in the field still means "save this".
  emailForm?.addEventListener("submit", (event) => {
    event.preventDefault();
    void saveEmail();
  });

  // ---------------------------------------------------------------------------
  // Step 3 — translation and type, applied live to the reading behind
  // ---------------------------------------------------------------------------

  const translationGroup = find<HTMLElement>("scripture", "[data-translation]");
  const translationNote = find<HTMLElement>("scripture", "[data-translation-note]");
  const fontGroup = find<HTMLElement>("scripture", "[data-font]");
  const fontNote = find<HTMLElement>("scripture", "[data-font-note]");

  const check = (group: HTMLElement | null, value: string): void => {
    const input = group?.querySelector<HTMLInputElement>(`input[value="${value}"]`);
    if (input) input.checked = true;
  };

  check(translationGroup, profile.translationPreference);
  check(fontGroup, profile.fontPreference);
  syncChipNote(translationGroup, translationNote);
  syncChipNote(fontGroup, fontNote);

  // Neither of these re-measures the well: the notes under the two groups keep
  // a fixed height, so nothing here changes the step's size and the sheet does
  // not shift under the finger that just tapped it.
  translationGroup?.addEventListener("change", (event) => {
    const value = (event.target as HTMLInputElement).value as TranslationPreference;
    syncChipNote(translationGroup, translationNote);
    announcePreferences({ translationPreference: value });
    // The reading answers on the tap: it is asked for by name, so it does not
    // wait on the save, and the page cancels whichever request it has open.
    announceTranslation(value);
    void savePreference({ translationPreference: value });
  });

  fontGroup?.addEventListener("change", (event) => {
    const value = (event.target as HTMLInputElement).value as FontPreference;
    applyFont(value);
    syncChipNote(fontGroup, fontNote);
    announcePreferences({ fontPreference: value });
    void savePreference({ fontPreference: value });
  });

  // ---------------------------------------------------------------------------
  // Step 4 — delivery
  // ---------------------------------------------------------------------------

  const hourSelect = findSelect("delivery", "[data-hour]");
  const zoneSelect = findSelect("delivery", "[data-zone]");
  const contentSelect = findSelect("delivery", "[data-content]");
  const scheduleNote = find<HTMLElement>("delivery", "[data-schedule-note]");
  const deliveryMessage = find<HTMLElement>("delivery", "[data-delivery-message]");

  const syncScheduleNote = (): void => {
    if (!scheduleNote || !zoneSelect || !hourSelect) return;
    const now = timeInZone(zoneSelect.value);
    const when = hourLabel(Number(hourSelect.value));
    scheduleNote.textContent = now
      ? `Arrives at ${when} in ${zoneCity(zoneSelect.value)}, where it is currently ${now}.`
      : `Arrives at ${when} in ${zoneCity(zoneSelect.value)}.`;
    layout(current);
  };

  // Four hundred zones are not built until the step is reached; nobody who
  // skips the email should pay for them.
  const buildDelivery = (): void => {
    if (deliveryBuilt || !hourSelect || !zoneSelect || !contentSelect) return;
    deliveryBuilt = true;
    hourSelect.innerHTML = Array.from({ length: 24 }, (_, hour) =>
      `<option value="${hour}">${hourLabel(hour)}</option>`).join("");
    zoneSelect.innerHTML = Object.entries(
      timeZones().reduce<Record<string, string[]>>((groups, zone) => {
        (groups[zoneRegion(zone)] ??= []).push(zone);
        return groups;
      }, {}),
    ).map(([region, zones]) =>
      `<optgroup label="${escapeHtml(region)}">${zones.map((zone) =>
        `<option value="${escapeHtml(zone)}">${escapeHtml(zoneCity(zone))}</option>`).join("")}</optgroup>`,
    ).join("");
    hourSelect.value = String(profile.deliveryHour);
    zoneSelect.value = detectedTimeZone();
    if (!zoneSelect.value) zoneSelect.value = profile.timeZone;
    contentSelect.value = profile.emailContentPreference;
    syncScheduleNote();
  };

  hourSelect?.addEventListener("change", syncScheduleNote);
  zoneSelect?.addEventListener("change", syncScheduleNote);

  const saveDelivery = async (): Promise<void> => {
    if (!hourSelect || !zoneSelect || !contentSelect || !deliveryMessage) return;
    deliveryMessage.textContent = "";
    await busy("Saving…", async () => {
      try {
        const response = await fetch("/api/profile/email", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            enabled: true,
            contentPreference: contentSelect.value,
            timeZone: zoneSelect.value,
            deliveryHour: Number(hourSelect.value),
          }),
        });
        const data = await jsonBody(response);
        if (!response.ok) {
          deliveryMessage.textContent = data.error || "Your delivery settings could not be saved.";
          layout(current);
          return;
        }
        advance();
      } catch {
        deliveryMessage.textContent = "That could not be saved. Check your connection and try again.";
        layout(current);
      }
    });
  };

  // ---------------------------------------------------------------------------
  // Step 5 — install
  // ---------------------------------------------------------------------------

  const installCopy = find<HTMLElement>("install", "[data-install-copy]");

  const configureInstall = (): void => {
    if (!installCopy) return;
    const prompt = installPrompt();
    if (prompt) {
      installCopy.innerHTML = "<p>From the Home Screen it opens full screen, keeps your place, and can remind you each morning.</p>";
      setFoot({
        primary: "Add to Home Screen",
        onPrimary: () => void addToHomeScreen(),
        secondary: "Not now",
        onSecondary: () => sheet.close(),
      });
    } else {
      // iOS has no install API, and the sheet navigator.share() opens does
      // not carry "Add to Home Screen" — only Safari's own toolbar share
      // does. No button can do this for the reader, so the instruction
      // carries the whole weight: three steps, wearing the same icons iOS
      // itself will show them.
      installCopy.innerHTML = isIos()
        ? `<ol class="install-steps">
            <li><span class="install-step-icon">${SHARE_GLYPH}</span><span>Tap <strong>Share</strong> in Safari’s toolbar, at the bottom of the screen.</span></li>
            <li><span class="install-step-icon">${ADD_GLYPH}</span><span>Choose <strong>Add to Home Screen</strong> — a little way down the list.</span></li>
            <li><span class="install-step-icon">${HOME_GLYPH}</span><span>Open it from your Home Screen. It runs full screen and can remind you each morning.</span></li>
          </ol>`
        : "<p>You can add Read the Bible to your Home Screen from your browser’s menu whenever you like. It opens full screen and keeps your place.</p>";
      // Nothing here to decline: the instruction is the whole step, and the
      // only thing left to do is go and read.
      setFoot({ primary: "Start reading", onPrimary: () => sheet.close(), secondary: null });
    }
    layout(current);
  };

  const addToHomeScreen = async (): Promise<void> => {
    const prompt = installPrompt();
    if (!prompt) return;
    primary.disabled = true;
    prompt.prompt();
    try { await prompt.userChoice; } catch { /* the browser closed it */ }
    primary.disabled = false;
    sheet.close();
  };

  // The prompt can arrive after the step is already showing.
  addEventListener("read-the-bible:install-ready", () => {
    if (current.dataset.step === "install") configureInstall();
  });

  // ---------------------------------------------------------------------------
  // What the foot says on each step
  // ---------------------------------------------------------------------------

  const PLANS: Record<string, Plan> = {
    intro: { primary: "Begin", onPrimary: advance, secondary: "Skip — just read", onSecondary: skip },
    email: { primary: "Save my place", onPrimary: () => void saveEmail(), secondary: "I’ll just read", onSecondary: advance },
    scripture: { primary: "Continue", onPrimary: advance, secondary: "Skip — just read", onSecondary: skip },
    delivery: { primary: "Save", onPrimary: () => void saveDelivery(), secondary: "Not now", onSecondary: advance },
  };

  setFoot(PLANS.intro);

  // The reading is already behind the sheet by the time it rises; the pause is
  // long enough for the page to have settled and read as a place.
  setTimeout(() => {
    sheet.open();
    reportOnboarding("seen");
    // Height is only measurable once the sheet is displayed, and the first one
    // is a starting position rather than a change, so it is not animated.
    stepsEl.style.transition = "none";
    layout(current);
    void stepsEl.offsetHeight;
    stepsEl.style.transition = "";
    syncProgress();
  }, reduced() ? 0 : 340);
  return true;
};
