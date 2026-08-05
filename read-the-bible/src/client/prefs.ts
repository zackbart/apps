// The preferences menu in the masthead. One control for the surface, the
// reading face, the translation, and the three device-local text settings.
//
// Split of storage: surface and the text settings are properties of where you
// are sitting, so they stay in localStorage; the face and the translation are
// what you read, so they go to the profile and follow you into the email.
import {
  FONT_BASE_SIZE, PREFERENCES_EVENT, TEXT_RANGES, THEME_COLORS, TRANSLATION_CHANGED_EVENT,
  announcePreferences, applyFont, applyText, applyTheme, isFont, isSurfaceChoice, readText,
  resolvedTheme, surfaceChoice, syncChipNote,
  type FontPreference, type PreferenceSync, type Profile, type TextPreference,
  type TranslationPreference,
} from "./shared";

const masthead = document.getElementById("masthead");
const toggle = document.getElementById("prefs-toggle") as HTMLButtonElement | null;
const panel = document.getElementById("prefs");
const themeMeta = document.getElementById("theme-color");

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const systemDark = matchMedia("(prefers-color-scheme: dark)");

// ---------------------------------------------------------------------------
// Surface
// ---------------------------------------------------------------------------

const syncThemeColor = (): void => {
  themeMeta?.setAttribute("content", THEME_COLORS[resolvedTheme()]);
};

// Colors normally snap. Switching surface is the one moment where a reader is
// looking at the whole page change at once, so the old page cross-fades into
// the new one — as one snapshot, via a view transition, because transitioning
// every element's colors separately left form controls and light-dark() tokens
// flashing out of step with each other.
const crossfade = (run: () => void): void => {
  const doc = document as Document & { startViewTransition?: (update: () => void) => void };
  if (reducedMotion.matches || !doc.startViewTransition) {
    run();
    return;
  }
  doc.startViewTransition(run);
};

systemDark.addEventListener("change", syncThemeColor);
syncThemeColor();

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

let open = false;

const setOpen = (next: boolean): void => {
  if (!masthead || !toggle || !panel || next === open) return;
  open = next;
  masthead.toggleAttribute("data-prefs-open", next);
  toggle.setAttribute("aria-expanded", String(next));
  // The panel follows the nav in the DOM, so tab order carries into it on its
  // own; it only has to be taken back out of the order when it is closed.
  panel.toggleAttribute("inert", !next);
  if (next) syncFromProfile();
};

const close = (returnFocus = false): void => {
  if (!open) return;
  setOpen(false);
  if (returnFocus) toggle?.focus();
};

toggle?.addEventListener("click", () => setOpen(!open));

addEventListener("keydown", (event) => {
  if (event.key === "Escape") close(true);
});

// Outside-click on pointerdown so a drag that started inside the panel and
// ended outside it does not close the menu.
addEventListener("pointerdown", (event) => {
  if (!open || !masthead) return;
  if (!masthead.contains(event.target as Node)) close();
});

// ---------------------------------------------------------------------------
// Text settings
// ---------------------------------------------------------------------------

const readouts = Array.from(document.querySelectorAll<HTMLOutputElement>(".stepper-value"));
const textControls = document.getElementById("text-controls");

const currentFont = (): FontPreference => {
  const font = document.documentElement.dataset.font;
  return isFont(font) ? font : "crimson-pro";
};

const readoutText = (key: TextPreference, value: number): string => {
  if (key === "weight") return String(value);
  // Size is stored as an offset, but a reader is choosing a size, so the
  // readout names the px the chosen family is actually set at.
  if (key === "size") return `${FONT_BASE_SIZE[currentFont()] + value}px`;
  return `${value}px`;
};

const syncTextControls = (): void => {
  for (const readout of readouts) {
    const key = readout.dataset.value as TextPreference | undefined;
    if (!key || !TEXT_RANGES[key]) continue;
    const value = readText(key);
    readout.textContent = readoutText(key, value);
    const stepper = readout.closest<HTMLElement>(".stepper");
    const buttons = stepper ? Array.from(stepper.querySelectorAll<HTMLButtonElement>(".stepper-button")) : [];
    for (const button of buttons) {
      const direction = Number(button.dataset.step);
      const limit = direction < 0 ? TEXT_RANGES[key].min : TEXT_RANGES[key].max;
      button.disabled = value === limit;
    }
  }
};

textControls?.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>(".stepper-button");
  if (!button) return;
  const key = button.closest<HTMLElement>(".stepper")?.dataset.pref as TextPreference | undefined;
  if (!key || !TEXT_RANGES[key]) return;
  applyText(key, readText(key) + Number(button.dataset.step) * TEXT_RANGES[key].step);
  syncTextControls();
});

document.getElementById("prefs-reset")?.addEventListener("click", () => {
  for (const key of Object.keys(TEXT_RANGES) as TextPreference[]) {
    applyText(key, TEXT_RANGES[key].fallback);
  }
  syncTextControls();
});

// ---------------------------------------------------------------------------
// Profile-backed choices
// ---------------------------------------------------------------------------

const message = document.getElementById("prefs-message");
const surfaceOptions = document.getElementById("surface-options");
const fontOptions = document.getElementById("prefs-font-options");
const fontNote = document.getElementById("prefs-font-note");
const translationOptions = document.getElementById("prefs-translation-options");
const translationNote = document.getElementById("prefs-translation-note");

const check = (group: HTMLElement | null, value: string): void => {
  const input = group?.querySelector<HTMLInputElement>(`input[value="${value}"]`);
  if (input) input.checked = true;
};

const syncNotes = (): void => {
  syncChipNote(fontOptions, fontNote);
  syncChipNote(translationOptions, translationNote);
};

const say = (text: string): void => {
  if (message) message.textContent = text;
};

const savePreference = async (body: Record<string, string>, saved: string): Promise<void> => {
  say("Saving…");
  try {
    const response = await fetch("/api/profile/preferences", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    say(response.ok ? saved : "Changed here, but not saved to your profile.");
  } catch {
    say("Changed here, but not saved to your profile.");
  }
};

surfaceOptions?.addEventListener("change", (event) => {
  const value = (event.target as HTMLInputElement).value;
  if (!isSurfaceChoice(value)) return;
  crossfade(() => {
    applyTheme(value);
    syncThemeColor();
  });
});

fontOptions?.addEventListener("change", (event) => {
  const value = (event.target as HTMLInputElement).value;
  if (!isFont(value)) return;
  applyFont(value);
  syncTextControls();
  syncNotes();
  announcePreferences({ fontPreference: value });
  void savePreference({ fontPreference: value }, "Saved.");
});

translationOptions?.addEventListener("change", (event) => {
  const value = (event.target as HTMLInputElement).value;
  knownTranslation = value as TranslationPreference;
  syncNotes();
  announcePreferences({ translationPreference: value as TranslationPreference });
  void (async () => {
    // The reading is refetched only after the choice is stored, or the server
    // would answer with the translation the reader has just left.
    await savePreference({ translationPreference: value }, "Saved.");
    // The reading page owns its own rendering, so it is told rather than driven.
    dispatchEvent(new Event(TRANSLATION_CHANGED_EVENT));
  })();
});

// ---------------------------------------------------------------------------
// Keeping the menu in step with the rest of the page
// ---------------------------------------------------------------------------

let knownTranslation: TranslationPreference | null = null;
let fetched = false;

const syncFromProfile = (): void => {
  check(surfaceOptions, surfaceChoice());
  check(fontOptions, currentFont());
  syncTextControls();
  syncNotes();
  if (knownTranslation) {
    check(translationOptions, knownTranslation);
    syncNotes();
    return;
  }
  // /lists never loads a profile of its own, so the menu asks for one the
  // first time it is opened there.
  if (fetched) return;
  fetched = true;
  void (async () => {
    try {
      const response = await fetch("/api/profile");
      if (!response.ok) return;
      const profile = await response.json() as Profile;
      knownTranslation = profile.translationPreference;
      check(translationOptions, profile.translationPreference);
      syncNotes();
    } catch {
      fetched = false;
    }
  })();
};

// Pages that already hold a profile hand it over, and announce their own
// edits, so the menu never shows a stale choice.
addEventListener(PREFERENCES_EVENT, (event) => {
  const detail = (event as CustomEvent<PreferenceSync>).detail;
  if (detail?.translationPreference) {
    knownTranslation = detail.translationPreference;
    fetched = true;
    check(translationOptions, detail.translationPreference);
  }
  if (detail?.fontPreference) {
    check(fontOptions, detail.fontPreference);
    syncTextControls();
  }
  syncNotes();
});

panel?.setAttribute("inert", "");
syncTextControls();
check(surfaceOptions, surfaceChoice());
check(fontOptions, currentFont());
syncNotes();
