import type { SourceSlice } from "../passages";
import { track, type AnalyticsConfig } from "./analytics";
// Types and helpers shared by the reading page and the profile page.

// Type-only imports: erased at build time, so the client keeps its own copy of
// nothing while still failing to compile if the payload shape drifts.
import type { AudioChapter } from "../audio.ts";
import type { TranslationDetails, TranslationPreference } from "../translations.ts";
import type { PlanControls } from "../plan.ts";

export type Verse = { verse: number; text: string };
export type { AudioChapter };
export type Reading = {
  listId: number;
  listName: string;
  listLength?: number;
  planId?: string;
  trackId?: string;
  trackName?: string;
  position?: number;
  reference: string;
  bookCode: string;
  chapter: number;
  sources?: readonly SourceSlice[];
  editionName?: string;
  verses: Verse[];
  audio: AudioChapter | null;
};
export type ChecklistReadingKey = Pick<Reading, "trackId" | "position" | "bookCode" | "chapter"> & {
  trackId: string;
  position: number;
};
export type ChecklistState = {
  pacing: "calendar" | "manual";
  set: number;
  checked: ChecklistReadingKey[];
  canAdvance: boolean;
};
export type ListOption = { position: number; reference: string };
export type ProfileList = { id: number | string; trackId: string; name: string; position: number; options: ListOption[] };
export type PlanTrackMetadata = {
  id: string;
  name: string;
  summary: string;
  kind: "repeat" | "finite";
  length: number;
};
export type ActivePlanMetadata = {
  id: string;
  name: string;
  shortName: string;
  kind: "repeat" | "finite";
  dailyLoad: string;
  duration: string;
  shape: string;
  blurb: string;
  method: readonly string[];
  attribution?: string;
  source: string | null;
  /** Optional while a bootstrap cached before checklist pacing is still in use. */
  pacing?: "calendar" | "manual";
  status: "active" | "complete";
  startedOn: string;
  /** Zero-based persisted/virtual position; `day` is the one-based display value. */
  dayPosition: number;
  day: number;
  totalDays: number | null;
  /** Optional while an older offline bootstrap is still cached. */
  controls?: PlanControls;
  tracks: PlanTrackMetadata[];
  isFinalDay?: boolean;
};

/** Backward-compatible capabilities for bootstrap snapshots cached before plan controls shipped. */
export const controlsForPlan = (
  plan: Pick<ActivePlanMetadata, "kind" | "controls">,
): PlanControls => plan.controls ?? {
  shiftDays: true,
  startingPositions: plan.kind === "repeat",
  restart: plan.kind === "finite",
};
export type PlanStats = { days: number; chapters: number; uniqueBooks: number };
export type FinishedPlan = CatalogPlan & { completedOn: string; stats: PlanStats };
export type DeliveryState = {
  email: boolean;
  kindle: boolean;
  push: boolean;
  hour: number;
  timeZone: string;
};
export type CatalogPlan = Omit<ActivePlanMetadata, "status" | "startedOn" | "dayPosition" | "day"> & {
  state: "active" | "paused" | "finished" | "new";
  day: number | null;
  completedOn: string | null;
};
export type FontPreference = "lexend" | "crimson-pro" | "lora" | "eb-garamond" | "cardo";
export type { TranslationPreference };
export type Translation = TranslationDetails;
export type EmailContentPreference = "link" | "full";

export type Profile = {
  analytics?: AnalyticsConfig;
  email: string | null;
  emailsEnabled: boolean;
  emailContentPreference: EmailContentPreference;
  fontPreference: FontPreference;
  translationPreference: TranslationPreference;
  translations: Translation[];
  kindleAddresses: string[];
  kindleEnabled: boolean;
  kindleSenderConfirmed: boolean;
  kindleSender: string | null;
  timeZone: string;
  deliveryHour: number;
  plan: ActivePlanMetadata | null;
  planRevision: number;
  planStates: CatalogPlan[];
  history: CatalogPlan[];
  finale: FinishedPlan | null;
  rewindAvailable: number;
  lists: ProfileList[];
  onboarding: "seen" | "completed" | "skipped" | null;
};

// The reading page needs only enough profile state to render the right day,
// face, and first-visit experience. The much larger lists/options model stays
// on /preferences, where it is actually used.
export type BootstrapProfile = Pick<Profile,
  "email" | "fontPreference" | "translationPreference" | "timeZone" | "deliveryHour" | "onboarding"
> & { isNewReader: boolean };

export type ReadingsPayload = {
  date: string;
  dateLabel: string;
  rewindAvailable: number;
  translation: Translation;
  readings: Reading[];
  plan: ActivePlanMetadata | null;
  checklist?: ChecklistState | null;
  planRevision: number;
  planStates?: CatalogPlan[];
  history?: CatalogPlan[];
  finale?: FinishedPlan | null;
  delivery?: DeliveryState;
};
export type Bootstrap = ReadingsPayload & { profile: BootstrapProfile; analytics?: AnalyticsConfig };

export const FONTS: FontPreference[] = ["lexend", "crimson-pro", "lora", "eb-garamond", "cardo"];
export const FALLBACK_TIME_ZONE = "America/Los_Angeles";

// ---------------------------------------------------------------------------
// Surface
// ---------------------------------------------------------------------------

export type ThemePreference = "paper" | "sepia" | "night";
export const THEMES: ThemePreference[] = ["paper", "sepia", "night"];

// What the surface picker offers: the three surfaces, or following the system.
export type SurfaceChoice = ThemePreference | "system";

// Mirrors the --paper token of each surface; drives the theme-color meta.
// BaseLayout reads this at build time and hands it to its pre-paint script,
// which needs the meta right before the first paint but cannot import.
export const THEME_COLORS: Record<ThemePreference, string> = {
  paper: "#ffffff",
  sepia: "#f6ecd9",
  night: "#111111",
};

export const THEME_KEY = "read-the-bible-theme";
export const FONT_KEY = "read-the-bible-font";

export const isTheme = (value: unknown): value is ThemePreference =>
  THEMES.includes(value as ThemePreference);

export const isSurfaceChoice = (value: unknown): value is SurfaceChoice =>
  value === "system" || isTheme(value);

export const isFont = (value: unknown): value is FontPreference =>
  FONTS.includes(value as FontPreference);

// With no stored choice the system preference decides.
export const resolvedTheme = (): ThemePreference => {
  const pinned = document.documentElement.dataset.theme;
  if (isTheme(pinned)) return pinned;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "night" : "paper";
};

// The browser's own chrome, told what surface it is sitting above. BaseLayout
// sets the meta before first paint; this is for the two things that happen
// after — the reader picking a surface, and the system scheme changing under a
// reader who has not picked one.
export const syncThemeColor = (): void => {
  document.getElementById("theme-color")?.setAttribute("content", THEME_COLORS[resolvedTheme()]);
};

// What the picker should show: a pinned surface, or "system" when unpinned.
export const surfaceChoice = (): SurfaceChoice => {
  const pinned = document.documentElement.dataset.theme;
  return isTheme(pinned) ? pinned : "system";
};

// "system" unpins: no attribute and no stored value is the same state a new
// reader starts in, so light-dark() follows the OS from then on.
export const applyTheme = (choice: SurfaceChoice): void => {
  if (choice === "system") {
    delete document.documentElement.dataset.theme;
    try { localStorage.removeItem(THEME_KEY); } catch { /* private mode */ }
    return;
  }
  document.documentElement.dataset.theme = choice;
  try { localStorage.setItem(THEME_KEY, choice); } catch { /* private mode */ }
};

// ---------------------------------------------------------------------------
// Reading text preferences — device-local, applied to .chapter-body only
// ---------------------------------------------------------------------------

export type TextPreference = "size" | "leading" | "weight";

export type TextRange = { min: number; max: number; step: number; fallback: number };

// Size is an offset in px layered on top of each family's own base size, so
// the optical sizing of the five faces survives a reader turning it up.
export const TEXT_RANGES: Record<TextPreference, TextRange> = {
  size: { min: -2, max: 6, step: 1, fallback: 0 },
  leading: { min: 24, max: 32, step: 4, fallback: 24 },
  weight: { min: 300, max: 600, step: 50, fallback: 400 },
};

export const TEXT_KEYS: Record<TextPreference, string> = {
  size: "read-the-bible-text-size",
  leading: "read-the-bible-text-leading",
  weight: "read-the-bible-text-weight",
};

const TEXT_VARS: Record<TextPreference, string> = {
  size: "--reading-offset",
  leading: "--reading-leading",
  weight: "--reading-weight",
};

// Mirrors the per-family --reading-base sizes in global.css, so the size
// readout can name the px a reader is actually getting.
export const FONT_BASE_SIZE: Record<FontPreference, number> = {
  "lexend": 17,
  "crimson-pro": 19,
  "lora": 17,
  "eb-garamond": 19,
  "cardo": 19,
};

// localStorage is reader-editable and survives across versions, so every read
// is clamped and snapped back onto the step rather than trusted.
export const clampText = (key: TextPreference, value: unknown): number => {
  const range = TEXT_RANGES[key];
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return range.fallback;
  const stepped = Math.round((parsed - range.fallback) / range.step) * range.step + range.fallback;
  return Math.min(range.max, Math.max(range.min, stepped));
};

export const readText = (key: TextPreference): number => {
  try {
    const stored = localStorage.getItem(TEXT_KEYS[key]);
    return stored === null ? TEXT_RANGES[key].fallback : clampText(key, stored);
  } catch {
    return TEXT_RANGES[key].fallback;
  }
};

export const applyText = (key: TextPreference, value: number): number => {
  const next = clampText(key, value);
  const unit = key === "weight" ? "" : "px";
  document.documentElement.style.setProperty(TEXT_VARS[key], `${next}${unit}`);
  try { localStorage.setItem(TEXT_KEYS[key], String(next)); } catch { /* private mode */ }
  return next;
};

// ---------------------------------------------------------------------------
// First visit
// ---------------------------------------------------------------------------

export const ONBOARDED_KEY = "read-the-bible-onboarded";
export const VISITED_KEY = "read-the-bible-visited";

// How the walkthrough was answered on this device. "completed" and "skipped"
// are the reader's own answers; "existing" is a profile arriving from another
// device, which settles the question just as finally. Written only for an
// answer — a walkthrough merely swiped away or abandoned mid-step leaves
// nothing, so it offers itself again on the next visit.
export type OnboardingAnswer = "completed" | "skipped" | "existing";

export const onboarded = (): boolean => {
  try {
    return localStorage.getItem(ONBOARDED_KEY) !== null;
  } catch {
    return true; // private mode: err towards leaving people alone
  }
};

export const markOnboarded = (answer: OnboardingAnswer = "existing"): void => {
  try { localStorage.setItem(ONBOARDED_KEY, answer); } catch { /* private mode */ }
};

// Whether the walkthrough may still appear this page load. Deliberately
// synchronous: the reminder sheet uses it to stay out of the way before the
// profile request has resolved, so the two can never stack.
export const onboardingPending = (): boolean =>
  location.pathname === "/" && !onboarded();

// ---------------------------------------------------------------------------
// Cross-script events
// ---------------------------------------------------------------------------

// Preferences and the walkthrough own the choice; the reading page owns the
// rendering, so a translation change is announced rather than acted on. Naming
// the translation in the announcement lets the reading be fetched by name,
// which is what makes the walkthrough's preview answer on the tap instead of
// after the choice has finished saving.
export const TRANSLATION_CHANGED_EVENT = "read-the-bible:translation-changed";
export const TRANSLATION_SAVED_EVENT = "read-the-bible:translation-saved";

export const announceTranslation = (translation?: TranslationPreference): void => {
  dispatchEvent(new CustomEvent(TRANSLATION_CHANGED_EVENT, { detail: { translation } }));
};

export const announceTranslationSaved = (translation: TranslationPreference): void => {
  dispatchEvent(new CustomEvent(TRANSLATION_SAVED_EVENT, { detail: { translation } }));
};

// Pages that already hold a profile hand it to the menu so it does not have
// to fetch one, and announce their own edits so the menu stays in step.
export const PREFERENCES_EVENT = "read-the-bible:preferences";
// The walkthrough closing, with whatever email it collected. The reading page
// owns the welcome block, so it is told rather than reached into.
export const ONBOARDING_CLOSED_EVENT = "read-the-bible:onboarding-closed";
export const READER_IDENTITY_CHANGED_EVENT = "read-the-bible:reader-identity-changed";
export const PLAN_CHANGED_EVENT = "read-the-bible:plan-changed";

export type PreferenceSync = {
  fontPreference?: FontPreference;
  translationPreference?: TranslationPreference;
  /** Set only when the translation came from a valid profile or saved snapshot. */
  confirmedTranslation?: boolean;
};

// Visual choices apply immediately, but the server writes must arrive in tap
// order. A shared module queue covers onboarding, Preferences, and the Aa
// sheet, preventing a slow older PUT from winning after a rapid second tap.
let preferenceWriteQueue: Promise<void> = Promise.resolve();
export const saveProfilePreference = (body: PreferenceSync): Promise<Response> => {
  const write = preferenceWriteQueue.then(() => fetch("/api/profile/preferences", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })).then((response) => {
    if (response.ok) track("preference_saved", { font: body.fontPreference, translation: body.translationPreference });
    return response;
  });
  preferenceWriteQueue = write.then(() => undefined, () => undefined);
  return write;
};

export const FONT_SAVED_EVENT = "read-the-bible:font-saved";
export const announceFontSaved = (font: FontPreference): void => {
  dispatchEvent(new CustomEvent(FONT_SAVED_EVENT, { detail: { font } }));
};

export const announcePreferences = (detail: PreferenceSync): void => {
  dispatchEvent(new CustomEvent(PREFERENCES_EVENT, { detail }));
};

// The chips show only a short label, so the line under the group carries the
// full name of whichever chip is checked. Every chip writes its own caption
// into data-note; this copies the checked one out.
export const syncChipNote = (group: HTMLElement | null, note: HTMLElement | null): void => {
  const checked = group?.querySelector<HTMLInputElement>("input:checked");
  if (note) note.textContent = checked?.dataset.note ?? "";
};

export const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

// HTMLSelectElement does not overlap HTMLElement enough for a direct cast.
export const selectById = (id: string): HTMLSelectElement =>
  document.getElementById(id) as unknown as HTMLSelectElement;

export const escapeHtml = (value: unknown): string => String(value)
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export const applyFont = (font: FontPreference): void => {
  document.documentElement.dataset.font = font;
  try { localStorage.setItem(FONT_KEY, font); } catch { /* private mode */ }
  if ("serviceWorker" in navigator) {
    // `ready` also covers the first visit, when font previews may have loaded
    // before the worker controlled the page. The worker validates the logical
    // name against its current content-hashed font manifest.
    void navigator.serviceWorker.ready
      .then((registration) => registration.active?.postMessage({ type: "cache-font", font }))
      .catch(() => undefined);
  }
};

// Error responses are not guaranteed to be JSON (e.g. a gateway error page).
export const jsonBody = <T extends object = { error?: string; existing?: boolean }>(response: Response): Promise<T> =>
  response.json().catch(() => ({})) as Promise<T>;

export const detectedTimeZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || FALLBACK_TIME_ZONE;
  } catch {
    return FALLBACK_TIME_ZONE;
  }
};

// The platform ships the IANA zone list, so none is bundled. Older engines
// without supportedValuesOf still get their own detected zone.
export const timeZones = (): string[] => {
  const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf;
  const zones = typeof supported === "function" ? supported.call(Intl, "timeZone") : [];
  const detected = detectedTimeZone();
  return zones.includes(detected) ? zones : [detected, ...zones];
};

export const hourLabel = (hour: number): string =>
  `${((hour + 11) % 12) + 1}:00 ${hour < 12 ? "AM" : "PM"}`;

export const zoneCity = (zone: string): string => {
  const parts = zone.split("/");
  return parts.slice(1).join(" — ").replaceAll("_", " ") || zone;
};

export const zoneRegion = (zone: string): string =>
  zone.includes("/") ? zone.split("/")[0].replaceAll("_", " ") : "Other";

export const timeInZone = (timeZone: string): string | null => {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" })
      .format(new Date());
  } catch {
    return null;
  }
};
