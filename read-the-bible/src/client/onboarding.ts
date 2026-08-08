// The first visit.
//
// Someone who has never been here needs three things in this order: to be told
// what this is, to choose what they will read, and then to be left alone with
// the reading. Six short steps in one sheet, over a page that has already
// loaded today's chapters behind it.
//
// It is offered until it is answered. Reaching the end and pressing skip are
// answers, and both are remembered here and on the reader's row; a sheet
// swiped away mid-flow, or a tab closed on step two, is not — the walkthrough
// simply offers itself again on the next visit.
//
// Every step is answered from the same two buttons in the sheet's foot. The
// question above them changes; the buttons stay where the thumb left them, and
// the sheet is one height from the first question to the last.
import { createSheet } from "./sheet";
import { isIos, standalone } from "./push";
import { invalidateReadingSnapshots } from "./reading-cache";
import {
  ONBOARDING_CLOSED_EVENT, PLAN_CHANGED_EVENT, READER_IDENTITY_CHANGED_EVENT,
  announceFontSaved, announcePreferences, announceTranslation, announceTranslationSaved, applyFont,
  detectedTimeZone, escapeHtml, hourLabel, jsonBody, markOnboarded, saveProfilePreference, syncChipNote,
  timeInZone, timeZones, zoneCity, zoneRegion,
  type Bootstrap, type FontPreference, type TranslationPreference,
} from "./shared";

const INSTALL_DISMISSED_KEY = "read-the-bible-install-dismissed";
let onboardingActive = false;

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

const reduced = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;

const savePreference = async (body: Record<string, string>): Promise<void> => {
  try {
    const response = await saveProfilePreference(body);
    if (response.ok && body.translationPreference) {
      announceTranslationSaved(body.translationPreference as TranslationPreference);
    }
    if (response.ok && body.fontPreference) {
      announceFontSaved(body.fontPreference as FontPreference);
    }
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
type Foot = {
  primary: string;
  onPrimary: () => void;
  /** null hides the quiet button entirely, for a step with only one way out. */
  secondary: string | null;
  onSecondary?: () => void;
};

/** Answers whether the walkthrough was actually started, so a page that hides
    its own welcome for it can put the welcome back if it was not. Takes the
    whole bootstrap because the plan step needs the current plan and its
    revision to make the switch safely. */
export const startOnboarding = (bootstrap: Bootstrap): boolean => {
  const profile = bootstrap.profile;
  if (onboardingActive) return true;
  const root = document.getElementById("onboarding");
  const stepsEl = root?.querySelector<HTMLElement>("[data-steps]");
  const primary = root?.querySelector<HTMLButtonElement>("[data-primary]");
  const secondary = root?.querySelector<HTMLButtonElement>("[data-secondary]");
  if (!root || !stepsEl || !primary || !secondary) return false;
  onboardingActive = true;

  const steps = Array.from(stepsEl.querySelectorAll<HTMLElement>(".sheet-step"));
  const body = root.querySelector<HTMLElement>("[data-sheet-body]");
  const byStep = (key: string): HTMLElement | undefined => steps.find((step) => step.dataset.step === key);
  const find = <T extends HTMLElement>(key: string, selector: string): T | null =>
    byStep(key)?.querySelector<T>(selector) ?? null;
  // HTMLSelectElement does not overlap HTMLElement enough for a direct cast,
  // the same way it does not on the Preferences page.
  const findSelect = (key: string, selector: string): HTMLSelectElement | null =>
    (byStep(key)?.querySelector(selector) ?? null) as unknown as HTMLSelectElement | null;

  // The schedule belongs to every delivery method. The install step is not a
  // question at all inside an installed app.
  const skipped = new Set<string>();
  if (standalone()) skipped.add("install");

  let current = steps[0];
  let savedEmail: string | null = null;
  let reachedInstall = false;
  let scheduleBuilt = false;
  let planId = bootstrap.plan?.id ?? null;
  let planRevision = bootstrap.planRevision;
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
      onboardingActive = false;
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

  const setFoot = (plan: Foot): void => {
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

  // The sheet is one height for the whole walkthrough (global.css), so there is
  // nothing to measure and nothing to animate but the step itself.
  const syncProgress = (): void => {
    const order = sequence();
    sheet.setSteps(Math.max(0, order.indexOf(current)), order.length);
  };

  // Whether the step being read has anything under its own bottom edge. Only
  // the plan step ever does — five plans do not fit a well sized for the
  // longest step — but nothing here is about plans, so any step that outgrows
  // the well gets the same fade (global.css).
  const syncOverflow = (): void => {
    stepsEl.toggleAttribute("data-more", current.scrollHeight - current.scrollTop - current.clientHeight > 2);
    stepsEl.toggleAttribute("data-less", current.scrollTop > 2);
  };

  // Why something failed, put where it can be read. Every one of these lines
  // is the last thing in its step, so the step goes to its end — which on the
  // plan step is 400px from where a reader who picked the first plan is
  // looking. Silence is what a failure looked like from up there.
  const revealMessage = (message: HTMLElement | null): void => {
    if (!message?.textContent) return;
    const step = message.closest<HTMLElement>(".sheet-step");
    if (!step) return;
    step.scrollTop = step.scrollHeight;
    syncOverflow();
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
    // Each step scrolls inside itself, so a step left part-way down is put
    // back to its top before it is shown again.
    next.scrollTop = 0;
    current = next;
    if (body) body.scrollTop = 0;
    syncProgress();
    enter(next);
  };

  const advance = (): void => {
    const order = sequence();
    const next = order[order.indexOf(current) + 1];
    if (next) go(next);
    else sheet.close();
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
    // Summed offsetTops rather than a client rect: a page that is transformed
    // behind the sheet would be measured at its transformed size by a rect.
    let top = -12;
    for (let node: HTMLElement | null = title; node; node = node.offsetParent as HTMLElement | null) {
      top += node.offsetTop;
    }
    scrollTo({ top, behavior: reduced() ? "auto" : "smooth" });
  };

  // The step opens on the plan being read rather than on the top of the list.
  // Two plans both fit the well and neither needed finding; five do not, so a
  // reader already on one of the lower ones would arrive at a list with its
  // answer somewhere below the fold and nothing on screen ticked. Set outright
  // rather than scrolled smoothly: the step is still sliding in behind this,
  // and two motions at once reads as a slip.
  const revealChosenPlan = (): void => {
    const step = byStep("plan");
    const tile = planPicker?.querySelector<HTMLInputElement>("input:checked")?.closest<HTMLElement>(".plan-pick");
    if (!step || !tile) return;
    // The step always arrives at its top, so a plan inside the first well-full
    // is already on screen and moving the list would only scroll the heading
    // away to answer a question nobody asked. The fade's own depth comes off
    // the bottom: a plan delivered under the gradient has been washed out
    // rather than shown, which is the opposite of the point.
    const fade = parseFloat(getComputedStyle(stepsEl).getPropertyValue("--step-fade")) || 0;
    if (tile.offsetTop + tile.offsetHeight <= step.clientHeight - fade) return;
    step.scrollTop = Math.max(0, tile.offsetTop - (step.clientHeight - tile.offsetHeight) / 2);
  };

  const enter = (step: HTMLElement): void => {
    const key = step.dataset.step;
    if (key === "plan") revealChosenPlan();
    // On the Scripture step the scrim lifts and the page moves the first
    // chapter into the strip above the sheet, because the point of that step
    // is watching the reading change.
    sheet.setDim(key === "scripture" ? "light" : "full");
    if (key === "scripture") revealReading();
    if (key === "delivery") buildSchedule();
    if (key === "install") {
      reachedInstall = true;
      configureInstall(); // sets its own foot
    } else {
      setFoot(FOOT[key ?? "intro"]);
    }
    // Last, and after everything above: the delivery and install steps write
    // their own contents on the way in, and a step measured before that is
    // measured at a height it is about to stop being.
    syncOverflow();
  };

  // ---------------------------------------------------------------------------
  // Step 3 — email
  // ---------------------------------------------------------------------------

  const emailForm = find<HTMLFormElement>("email", "[data-email-form]");
  const emailInput = find<HTMLInputElement>("email", "[data-email-input]");
  const emailMessage = find<HTMLElement>("email", "[data-email-message]");

  const saveEmail = async (): Promise<void> => {
    if (!emailInput || !emailMessage) return;
    const address = emailInput.value.trim();
    if (!address) {
      emailMessage.textContent = "Enter your email, or choose Not now.";
      revealMessage(emailMessage);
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
          emailMessage.textContent = data.error || "We couldn’t save your choices. Try again.";
          revealMessage(emailMessage);
          return;
        }
        savedEmail = address;
        dispatchEvent(new Event(READER_IDENTITY_CHANGED_EVENT));
        advance();
      } catch {
        emailMessage.textContent = "We couldn’t save your choices. Check your connection and try again.";
        revealMessage(emailMessage);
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
  // Step 2 — the plan. Two tiles, one selected; the foot commits it.
  // ---------------------------------------------------------------------------

  const planPicker = find<HTMLElement>("plan", "[data-plan-picker]");
  const planMessage = find<HTMLElement>("plan", "[data-plan-message]");

  const choosePlan = async (): Promise<void> => {
    const chosen = planPicker?.querySelector<HTMLInputElement>("input:checked")?.value;
    // Reading what they are already reading is not a change: no request, and
    // Continue means continue.
    if (!chosen || chosen === planId) { advance(); return; }
    if (planMessage) planMessage.textContent = "";
    await busy("Starting…", async () => {
      try {
        const response = await fetch("/api/profile/plan", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ planId: chosen, expectedPlanId: planId, revision: planRevision }),
        });
        const data = await jsonBody(response);
        if (!response.ok) {
          if (planMessage) planMessage.textContent = data.error || "The plan could not be changed.";
          revealMessage(planMessage);
          return;
        }
        planId = chosen;
        await invalidateReadingSnapshots(true).catch(() => undefined);
        // The next step asks them to look at the reading behind the sheet, so
        // the reading is the new plan's before they are carried to it.
        const fresh = await fetch("/api/bootstrap", { cache: "no-store" }).catch(() => null);
        if (fresh?.ok) {
          const next = await fresh.json() as Bootstrap;
          planRevision = next.planRevision;
          dispatchEvent(new CustomEvent(PLAN_CHANGED_EVENT, { detail: next }));
        }
        advance();
      } catch {
        if (planMessage) planMessage.textContent = "The plan could not be changed. Check your connection and try again.";
        revealMessage(planMessage);
      }
    });
  };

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
  // Whatever they are on already, or the first plan in the catalog for a reader
  // whose plan is not one the catalog offers.
  if (planId) check(planPicker, planId);
  const firstPlan = planPicker?.querySelector<HTMLInputElement>("input");
  if (planPicker && !planPicker.querySelector("input:checked") && firstPlan) firstPlan.checked = true;

  // The notes under the two groups keep a fixed height, so nothing here changes
  // the step's size and the sheet does not shift under the finger that just
  // tapped it.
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
  // Step 4 — preferred delivery time. No delivery method is enabled here.
  // ---------------------------------------------------------------------------

  const hourSelect = findSelect("delivery", "[data-hour]");
  const zoneSelect = findSelect("delivery", "[data-zone]");
  const scheduleNote = find<HTMLElement>("delivery", "[data-schedule-note]");
  const deliveryMessage = find<HTMLElement>("delivery", "[data-delivery-message]");

  const syncScheduleNote = (): void => {
    if (!scheduleNote || !zoneSelect || !hourSelect) return;
    const now = timeInZone(zoneSelect.value);
    const when = hourLabel(Number(hourSelect.value));
    scheduleNote.textContent = now
      ? `Set for ${when} in ${zoneCity(zoneSelect.value)}, where it is currently ${now}.`
      : `Set for ${when} in ${zoneCity(zoneSelect.value)}.`;
  };

  // Four hundred zones are not built until the step is reached.
  const buildSchedule = (): void => {
    if (scheduleBuilt || !hourSelect || !zoneSelect) return;
    scheduleBuilt = true;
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
    syncScheduleNote();
  };

  hourSelect?.addEventListener("change", syncScheduleNote);
  zoneSelect?.addEventListener("change", syncScheduleNote);

  const saveSchedule = async (): Promise<void> => {
    if (!hourSelect || !zoneSelect || !deliveryMessage) return;
    deliveryMessage.textContent = "";
    await busy("Saving…", async () => {
      try {
        const response = await fetch("/api/profile/schedule", {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            timeZone: zoneSelect.value,
            deliveryHour: Number(hourSelect.value),
          }),
        });
        const data = await jsonBody(response);
        if (!response.ok) {
          deliveryMessage.textContent = data.error || "We couldn’t save that time. Try again.";
          revealMessage(deliveryMessage);
          return;
        }
        await invalidateReadingSnapshots();
        advance();
      } catch {
        deliveryMessage.textContent = "We couldn’t save that time. Check your connection and try again.";
        revealMessage(deliveryMessage);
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
      installCopy.innerHTML = "";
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
      // carries the whole weight: two steps, wearing the same icons iOS
      // itself will show them.
      installCopy.innerHTML = isIos()
        ? `<ol class="install-steps">
            <li><span class="install-step-icon">${SHARE_GLYPH}</span><span>In Safari, tap <strong>Share</strong> in the toolbar.</span></li>
            <li><span class="install-step-icon">${ADD_GLYPH}</span><span>Choose <strong>Add to Home Screen</strong>.</span></li>
          </ol>`
        : "<p>Open your browser’s menu and choose <strong>Add to Home Screen</strong>.</p>";
      // Nothing here to decline: the instruction is the whole step, and the
      // only thing left to do is go and read.
      setFoot({ primary: "Start reading", onPrimary: () => sheet.close(), secondary: null });
    }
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
    if (current.dataset.step !== "install") return;
    configureInstall();
    // The step it just rewrote is the one being read: what fits has changed.
    syncOverflow();
  });

  // ---------------------------------------------------------------------------
  // What the foot says on each step
  // ---------------------------------------------------------------------------

  // Skipping is only offered where it is honest — on the first step, before
  // anything has been asked. Past that the quiet button goes back.
  const skip = (): void => {
    answered = "skipped";
    sheet.close();
  };

  const FOOT: Record<string, Foot> = {
    intro: { primary: "Get started", onPrimary: advance, secondary: "Skip — just read", onSecondary: skip },
    plan: { primary: "Continue", onPrimary: () => void choosePlan(), secondary: "Back", onSecondary: () => go(byStep("intro"), -1) },
    scripture: { primary: "Continue", onPrimary: advance, secondary: "Back", onSecondary: () => go(byStep("plan"), -1) },
    email: { primary: "Save", onPrimary: () => void saveEmail(), secondary: "Not now", onSecondary: advance },
    delivery: { primary: "Continue", onPrimary: () => void saveSchedule(), secondary: "Back", onSecondary: () => go(byStep("email"), -1) },
  };

  setFoot(FOOT.intro);
  syncProgress();

  // Everything that can change what fits, because a fade that is only right
  // on the way in is wrong the moment a step grows under the reader — and the
  // step that grows is usually the one that just wrote the reason a save
  // failed, which is then the thing hidden under the foot.
  //
  // Scroll does not bubble, so the well hears it on the way down. Mutations
  // cover anything written into a step; the well's own box covers a foot that
  // grew a second button and a phone that turned. A late webfont is neither:
  // it changes the height of text already written, so it is asked for once.
  stepsEl.addEventListener("scroll", syncOverflow, true);
  new MutationObserver(syncOverflow).observe(stepsEl, { subtree: true, childList: true, characterData: true });
  new ResizeObserver(syncOverflow).observe(stepsEl);
  document.fonts?.ready.then(syncOverflow, () => { /* the fallback face is what fits */ });

  // The reading is already behind the sheet by the time it rises; the pause is
  // long enough for the page to have settled and read as a place.
  setTimeout(() => {
    reportOnboarding("seen");
    sheet.open();
    enter(current);
  }, reduced() ? 0 : 340);
  return true;
};
