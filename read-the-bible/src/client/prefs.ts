// Aa — the type & surface sheet, opened from the dock on the reading page.
//
// Everything here answers "is this screen comfortable right now," which is why
// it is a tap from the reading rather than a page: surface, size, spacing and
// weight are properties of where you are sitting and stay in localStorage. The
// reading face is the one exception — it also sets the daily email, so it goes
// to the profile as well and follows you to another device.
//
// Bible version is most legible when the reading itself is the preview, so it
// lives here with the visual controls. Delivery and downloads live in
// /preferences.
import { createSheet } from "./sheet";
import {
  FONT_BASE_SIZE, PREFERENCES_EVENT, TEXT_RANGES, TRANSLATION_SAVED_EVENT,
  announceFontSaved, announcePreferences, announceTranslation, announceTranslationSaved,
  applyFont, applyText, applyTheme, isFont, isSurfaceChoice, readText,
  saveProfilePreference, surfaceChoice, syncThemeColor,
  type FontPreference, type PreferenceSync, type TextPreference, type TranslationPreference,
} from "./shared";
import { TRANSLATIONS, TRANSLATION_IDS } from "../translations";

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

// ---------------------------------------------------------------------------
// The sheet
// ---------------------------------------------------------------------------

const toggle = document.getElementById("dock-type") as HTMLButtonElement | null;

const sheet = createSheet("type-sheet", {
  onClose: () => toggle?.setAttribute("aria-expanded", "false"),
});
// The scrim stays lifted for this sheet's whole life: every control on it
// changes the reading, so the reading above it is the sample — live, in the
// reader's own place, which no canned verse in the sheet could be.
sheet?.setDim("light");

document.getElementById("prefs-done")?.addEventListener("click", () => sheet?.close());

toggle?.addEventListener("click", () => {
  if (!sheet) return;
  if (sheet.isOpen()) {
    sheet.close();
    return;
  }
  syncAll();
  sheet.open();
  toggle.setAttribute("aria-expanded", "true");
});

// ---------------------------------------------------------------------------
// Bible version
// ---------------------------------------------------------------------------

const translationSelect = document.getElementById("prefs-translation") as HTMLSelectElement | null;
const translationNote = document.getElementById("prefs-translation-note");
const translationPick = translationSelect?.closest<HTMLElement>(".pick");
const translationValue = (() => {
  if (!translationPick) return null;
  const value = document.createElement("span");
  value.className = "pick-value";
  value.setAttribute("aria-hidden", "true");
  translationPick.appendChild(value);
  return value;
})();
let currentTranslation: TranslationPreference = "bsb";
let committedTranslation: TranslationPreference = "bsb";
let translationChoiceVersion = 0;

const syncTranslation = (translation: TranslationPreference = currentTranslation): void => {
  currentTranslation = translation;
  if (translationSelect) translationSelect.value = translation;
  if (translationValue && translationSelect) {
    translationValue.textContent = translationSelect.options[translationSelect.selectedIndex]?.textContent ?? "";
  }
  if (translationNote) translationNote.textContent = TRANSLATIONS[translation].note;
};

const announceCommittedTranslation = (translation: TranslationPreference): void => {
  committedTranslation = translation;
  syncTranslation(translation);
  announcePreferences({ translationPreference: translation });
  announceTranslationSaved(translation);
};

const reconcileCommittedTranslation = async (choiceVersion: number): Promise<void> => {
  let translation = committedTranslation;
  try {
    const response = await fetch("/api/profile", { cache: "no-store" });
    if (response.ok) {
      const profile = await response.json() as { translationPreference?: unknown };
      if (TRANSLATION_IDS.includes(profile.translationPreference as TranslationPreference)) {
        translation = profile.translationPreference as TranslationPreference;
      }
    }
  } catch {
    // Offline, the confirmed translation from the persisted profile snapshot
    // is the best available server truth.
  }
  if (choiceVersion !== translationChoiceVersion) return;
  announceTranslation(translation);
  announceCommittedTranslation(translation);
};

translationSelect?.addEventListener("change", () => {
  const value = translationSelect.value;
  if (!TRANSLATION_IDS.includes(value as TranslationPreference)) return;
  const translation = value as TranslationPreference;
  const choiceVersion = ++translationChoiceVersion;
  syncTranslation(translation);
  announceTranslation(translation);
  void saveProfilePreference({ translationPreference: translation }).then(async (response) => {
    if (response.ok) committedTranslation = translation;
    if (!response.ok && choiceVersion === translationChoiceVersion) {
      // Preference writes are serialized, so this is the last translation the
      // server confirmed even when an older success was hidden by a newer tap.
      // Return both the preview and the offline snapshot to that truth.
      await reconcileCommittedTranslation(choiceVersion);
      return;
    }
    if (!response.ok || choiceVersion !== translationChoiceVersion) return;
    announceCommittedTranslation(translation);
  }).catch(async () => {
    if (choiceVersion !== translationChoiceVersion) return;
    await reconcileCommittedTranslation(choiceVersion);
  });
});

// ---------------------------------------------------------------------------
// Surface
// ---------------------------------------------------------------------------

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

// The meta arrives correct from BaseLayout and follows the system from
// chrome.ts, so all that is left here is the reader picking a surface.
const surfaceOptions = document.getElementById("surface-options");

surfaceOptions?.addEventListener("change", (event) => {
  const value = (event.target as HTMLInputElement).value;
  if (!isSurfaceChoice(value)) return;
  crossfade(() => {
    applyTheme(value);
    syncThemeColor();
  });
});

// ---------------------------------------------------------------------------
// Typeface
// ---------------------------------------------------------------------------

const fontOptions = document.getElementById("prefs-font-options");

const currentFont = (): FontPreference => {
  const font = document.documentElement.dataset.font;
  return isFont(font) ? font : "crimson-pro";
};

// The tiles are radios, so choosing marks itself; this is for arriving — the
// sheet opening, or another surface announcing a change.
const syncFont = (): void => {
  const input = fontOptions?.querySelector<HTMLInputElement>(`input[value="${currentFont()}"]`);
  if (input) input.checked = true;
};

fontOptions?.addEventListener("change", (event) => {
  const value = (event.target as HTMLInputElement).value;
  if (!isFont(value)) return;
  applyFont(value);
  // A different family has a different base size, so the readout has to be
  // re-asked what the reader is now actually getting.
  syncTextControls();
  announceFont(value);
});

const announceFont = (font: FontPreference): void => {
  dispatchEvent(new CustomEvent(PREFERENCES_EVENT, { detail: { fontPreference: font } satisfies PreferenceSync }));
  void saveProfilePreference({ fontPreference: font })
    .then((response) => { if (response.ok) announceFontSaved(font); })
    .catch(() => { /* changed here; the profile can catch up next time */ });
};

// ---------------------------------------------------------------------------
// Size, spacing, weight
// ---------------------------------------------------------------------------

const textControls = document.getElementById("text-controls");
const leadingOptions = document.getElementById("leading-options");
const readouts = Array.from(document.querySelectorAll<HTMLOutputElement>(".stepper-value"));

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
    for (const button of Array.from(stepper?.querySelectorAll<HTMLButtonElement>(".stepper-button") ?? [])) {
      const direction = Number(button.dataset.step);
      button.disabled = value === (direction < 0 ? TEXT_RANGES[key].min : TEXT_RANGES[key].max);
    }
  }
  const leading = leadingOptions?.querySelector<HTMLInputElement>(`input[value="${readText("leading")}"]`);
  if (leading) leading.checked = true;
};

textControls?.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>(".stepper-button");
  if (!button) return;
  const key = button.closest<HTMLElement>(".stepper")?.dataset.pref as TextPreference | undefined;
  if (!key || !TEXT_RANGES[key]) return;
  applyText(key, readText(key) + Number(button.dataset.step) * TEXT_RANGES[key].step);
  syncTextControls();
});

leadingOptions?.addEventListener("change", (event) => {
  applyText("leading", Number((event.target as HTMLInputElement).value));
  syncTextControls();
});

document.getElementById("prefs-reset")?.addEventListener("click", () => {
  for (const key of Object.keys(TEXT_RANGES) as TextPreference[]) {
    applyText(key, TEXT_RANGES[key].fallback);
  }
  syncTextControls();
});

// ---------------------------------------------------------------------------
// Keeping the sheet in step with the rest of the page
// ---------------------------------------------------------------------------

const syncAll = (): void => {
  const theme = surfaceOptions?.querySelector<HTMLInputElement>(`input[value="${surfaceChoice()}"]`);
  if (theme) theme.checked = true;
  syncFont();
  syncTranslation();
  syncTextControls();
};

// The reading page hands over the profile it already holds, and the
// Preferences page announces its own edits, so the sheet is never stale.
addEventListener(PREFERENCES_EVENT, (event) => {
  const detail = (event as CustomEvent<PreferenceSync>).detail;
  if (detail?.fontPreference) {
    syncFont();
    syncTextControls();
  }
  if (detail?.translationPreference) {
    if (detail.confirmedTranslation) committedTranslation = detail.translationPreference;
    syncTranslation(detail.translationPreference);
  }
});

// The walkthrough previews through the generic Preferences event before its
// queued write resolves. Only its saved event may move the confirmed baseline;
// otherwise a later Aa failure could mistake a failed preview for server truth.
addEventListener(TRANSLATION_SAVED_EVENT, (event) => {
  const value = (event as CustomEvent<{ translation?: TranslationPreference }>).detail?.translation;
  if (value) committedTranslation = value;
});

syncAll();
