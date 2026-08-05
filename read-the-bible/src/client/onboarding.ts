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
import { createSheet } from "./sheet";
import { isIos, standalone } from "./push";
import {
  ONBOARDING_CLOSED_EVENT, TRANSLATION_CHANGED_EVENT, announcePreferences, applyFont,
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

const SHARE_GLYPH = '<svg class="install-share-icon" viewBox="0 0 16 20" aria-label="Share" role="img"><g fill="none" stroke="currentColor" stroke-width="1.5"><path d="M8 12V2M4.5 5 8 1.5 11.5 5"/><path d="M5 8H2v10.5h12V8h-3"/></g></svg>';
// The rounded square with a plus — the exact icon "Add to Home Screen" wears
// in the share menu, so the reader is matching a picture, not parsing words.
const ADD_GLYPH = '<svg viewBox="0 0 20 20" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5"><rect x="1.75" y="1.75" width="16.5" height="16.5" rx="4"/><path d="M10 6.5v7M6.5 10h7"/></g></svg>';
const HOME_GLYPH = '<svg viewBox="0 0 20 20" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2" width="6.6" height="6.6"/><rect x="11.4" y="2" width="6.6" height="6.6"/><rect x="2" y="11.4" width="6.6" height="6.6"/><rect x="11.4" y="11.4" width="6.6" height="6.6"/></g></svg>';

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

/** Answers whether the walkthrough was actually started, so a page that hides
    its own welcome for it can put the welcome back if it was not. */
export const startOnboarding = (profile: Profile): boolean => {
  const root = document.getElementById("onboarding");
  const stepsEl = root?.querySelector<HTMLElement>("[data-steps]");
  if (!root || !stepsEl) return false;

  const steps = Array.from(stepsEl.querySelectorAll<HTMLElement>(".sheet-step"));
  const foot = root.querySelector<HTMLElement>(".sheet-foot");
  const byStep = (key: string): HTMLElement | undefined => steps.find((step) => step.dataset.step === key);
  const find = <T extends HTMLElement>(key: string, selector: string): T | null =>
    byStep(key)?.querySelector<T>(selector) ?? null;
  // HTMLSelectElement does not overlap HTMLElement enough for a direct cast,
  // the same way it does not on the profile page.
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
    // arrives comes from the other side: 12px is enough to read as direction.
    current.style.setProperty("--enter", `${-12 * direction}px`);
    next.style.setProperty("--enter", `${12 * direction}px`);
    current.removeAttribute("data-active");
    current.setAttribute("inert", "");
    next.removeAttribute("inert");
    next.setAttribute("data-active", "");
    current = next;
    layout(next);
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
    const body = document.querySelector<HTMLElement>(".chapter-title");
    if (!body) return;
    // Summed offsetTops rather than a client rect: the page is scaled while
    // it recedes behind the sheet, and a rect would measure the scaled page.
    let top = -12;
    for (let node: HTMLElement | null = body; node; node = node.offsetParent as HTMLElement | null) {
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
    }
    // The install step carries its own "Not now", so the foot's skip would be
    // the same button twice.
    if (foot) foot.hidden = key === "install";
  };

  // ---------------------------------------------------------------------------
  // Step 2 — email
  // ---------------------------------------------------------------------------

  const emailForm = find<HTMLFormElement>("email", "[data-email-form]");
  const emailInput = find<HTMLInputElement>("email", "[data-email-input]");
  const emailMessage = find<HTMLElement>("email", "[data-email-message]");

  emailForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!emailInput || !emailMessage) return;
    const button = emailForm.querySelector<HTMLButtonElement>("button")!;
    const address = emailInput.value.trim();
    if (!address) {
      emailMessage.textContent = "Add an email address, or carry on without one.";
      layout(current);
      return;
    }
    button.disabled = true;
    button.textContent = "Saving…";
    emailMessage.textContent = "";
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
    } finally {
      button.disabled = false;
      button.textContent = "Save my place";
    }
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

  translationGroup?.addEventListener("change", (event) => {
    const value = (event.target as HTMLInputElement).value as TranslationPreference;
    syncChipNote(translationGroup, translationNote);
    layout(current);
    announcePreferences({ translationPreference: value });
    void (async () => {
      // Stored first, or the server answers with the translation just left.
      await savePreference({ translationPreference: value });
      dispatchEvent(new Event(TRANSLATION_CHANGED_EVENT));
    })();
  });

  fontGroup?.addEventListener("change", (event) => {
    const value = (event.target as HTMLInputElement).value as FontPreference;
    applyFont(value);
    syncChipNote(fontGroup, fontNote);
    layout(current);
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
  const deliverySave = find<HTMLButtonElement>("delivery", "[data-delivery-save]");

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

  deliverySave?.addEventListener("click", async () => {
    if (!hourSelect || !zoneSelect || !contentSelect || !deliveryMessage) return;
    deliverySave.disabled = true;
    deliverySave.textContent = "Saving…";
    deliveryMessage.textContent = "";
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
    } finally {
      deliverySave.disabled = false;
      deliverySave.textContent = "Save";
    }
  });

  // ---------------------------------------------------------------------------
  // Step 5 — install
  // ---------------------------------------------------------------------------

  const installCopy = find<HTMLElement>("install", "[data-install-copy]");
  const installAction = find<HTMLButtonElement>("install", "[data-install-action]");
  const finishButton = find<HTMLButtonElement>("install", "[data-finish]");

  const configureInstall = (): void => {
    if (!installCopy || !installAction || !finishButton) return;
    const prompt = installPrompt();
    installAction.hidden = !prompt;
    if (prompt) {
      installCopy.textContent = "From the Home Screen it opens full screen, keeps your place, and can remind you each morning.";
    } else {
      // iOS has no install API, and the sheet navigator.share() opens does
      // not carry "Add to Home Screen" — only Safari's own toolbar share
      // does. No button can do this for the reader, so the instruction
      // carries the whole weight: three steps, wearing the same icons iOS
      // itself will show them.
      installCopy.innerHTML = isIos()
        ? `<ol class="install-steps">
            <li><span class="install-step-icon">${SHARE_GLYPH}</span><span>Tap <strong>Share</strong> in Safari’s toolbar — the bottom of the screen on iPhone.</span></li>
            <li><span class="install-step-icon">${ADD_GLYPH}</span><span>Choose <strong>Add to Home Screen</strong>. It’s a little way down the list — scroll if you don’t see it.</span></li>
            <li><span class="install-step-icon">${HOME_GLYPH}</span><span>Open <strong>Read the Bible</strong> from your Home Screen. It opens full screen and can remind you each morning.</span></li>
          </ol>`
        : "You can add Read the Bible to your Home Screen from your browser’s menu whenever you like. It opens full screen and keeps your place.";
      finishButton.textContent = "Start reading";
      finishButton.className = "action";
    }
    layout(current);
  };

  // The prompt can arrive after the step is already showing.
  addEventListener("read-the-bible:install-ready", () => {
    if (current.dataset.step === "install") configureInstall();
  });

  installAction?.addEventListener("click", async () => {
    const prompt = installPrompt();
    if (!prompt) return;
    installAction.disabled = true;
    prompt.prompt();
    try { await prompt.userChoice; } catch { /* the browser closed it */ }
    installAction.disabled = false;
    sheet.close();
  });

  finishButton?.addEventListener("click", () => sheet.close());

  // ---------------------------------------------------------------------------
  // Common controls
  // ---------------------------------------------------------------------------

  for (const button of Array.from(root.querySelectorAll<HTMLButtonElement>("[data-next]"))) {
    button.addEventListener("click", advance);
  }
  root.querySelector<HTMLButtonElement>("[data-skip]")?.addEventListener("click", () => {
    answered = "skipped";
    sheet.close();
  });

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
