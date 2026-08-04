// Types and helpers shared by the reading page and the profile page.

export type Verse = { verse: number; text: string };
export type Reading = { listId: number; listName: string; reference: string; verses: Verse[] };
export type ListOption = { position: number; reference: string };
export type ProfileList = { id: number; name: string; position: number; options: ListOption[] };
export type FontPreference = "lexend" | "crimson-pro" | "lora" | "eb-garamond" | "cardo";
export type TranslationPreference = "bsb" | "asv" | "esv" | "kjv" | "web";
export type Translation = { id: TranslationPreference; shortName: string; name: string; note: string; href: string };
export type EmailContentPreference = "link" | "full";

export type Profile = {
  email: string | null;
  emailsEnabled: boolean;
  emailContentPreference: EmailContentPreference;
  fontPreference: FontPreference;
  translationPreference: TranslationPreference;
  translations: Translation[];
  kindleEmail: string | null;
  kindleEnabled: boolean;
  kindleSenderConfirmed: boolean;
  kindleSender: string | null;
  timeZone: string;
  deliveryHour: number;
  lists: ProfileList[];
};

export type ReadingsPayload = { dateLabel: string; translation: Translation; readings: Reading[] };
export type Bootstrap = ReadingsPayload & { profile: Profile };

export const FONTS: FontPreference[] = ["lexend", "crimson-pro", "lora", "eb-garamond", "cardo"];
export const FALLBACK_TIME_ZONE = "America/Los_Angeles";

export const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

// HTMLSelectElement does not overlap HTMLElement enough for a direct cast.
export const selectById = (id: string): HTMLSelectElement =>
  document.getElementById(id) as unknown as HTMLSelectElement;

export const escapeHtml = (value: unknown): string => String(value)
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;");

export const applyFont = (font: FontPreference): void => {
  document.documentElement.dataset.font = font;
  localStorage.setItem("read-the-bible-font", font);
};

// Error responses are not guaranteed to be JSON (e.g. a gateway error page).
export const jsonBody = (response: Response): Promise<{ error?: string; existing?: boolean }> =>
  response.json().catch(() => ({})) as Promise<{ error?: string; existing?: boolean }>;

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
