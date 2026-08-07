import { readingEmail, type EmailContentPreference, type FontPreference } from "./email";
import { audioForTranslation, type AudioChapter } from "./audio";
import { audioCorpusStatus, serveAudio } from "./audio-storage";
import { kindleDocument } from "./kindle";
import { calendarDaysBetween, selectPlanDay } from "./plan-engine";
import { HORNER_PLAN, type PlanTrack } from "./plan";
import { decodeBase64Url, sendPush, type PushSubscriptionRecord, type VapidKeys } from "./push";
import { TRANSLATIONS, TRANSLATION_IDS, type TranslationPreference } from "./translations";
import { recordReadingReady, type RumEnv } from "./rum";
import {
  clearD1BookmarkCookie,
  withD1Session,
  type D1Executor,
  type D1SessionStart,
} from "./d1-session";

interface Bindings extends RumEnv {
  AUDIO: R2Bucket;
  ASSETS: Fetcher;
  EMAIL?: {
    send(message: {
      to: string;
      from: string;
      subject: string;
      text: string;
      html: string;
      attachments?: Array<{
        content: ArrayBuffer;
        filename: string;
        type: string;
        disposition: "attachment";
      }>;
    }): Promise<{ messageId: string }>;
  };
  EMAIL_FROM?: string;
  KINDLE_EMAIL_FROM?: string;
  APP_URL?: string;
  // Preview-only override for the verified #43 BSB stage. Production omits it
  // and therefore reads the canonical `bsb/` keys exactly as before.
  BSB_AUDIO_R2_PREFIX?: string;
  // The public half is a var (the browser has to be handed it to subscribe at
  // all); the private half is a secret. Without both, push is simply off.
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  // "1" turns on the /api/debug endpoints and, through them, the debug menu.
  // Set only on env.preview and in .dev.vars — never on production.
  DEBUG_TOOLS?: string;
}

interface Env extends Bindings {
  DB: D1Database;
}

interface RequestEnv extends Bindings {
  // Request handlers intentionally see only the APIs supported by a Session.
  // Cron keeps the complete D1 binding through Env.
  DB: D1Executor;
}

type ProgressRow = {
  list_id: number;
  position: number;
  anchor_date: string | null;
};

type VerseRow = {
  verse: number;
  text: string;
};

type ReaderProfile = {
  id: string;
  email: string | null;
  emails_enabled: number;
  font_preference: FontPreference;
  translation_preference: TranslationPreference;
  email_content_preference: EmailContentPreference;
  kindle_enabled: number;
  kindle_sender_confirmed: number;
  time_zone: string;
  delivery_hour: number;
};

type EmailReader = {
  id: string;
  email: string;
  font_preference: FontPreference;
  translation_preference: TranslationPreference;
  email_content_preference: EmailContentPreference;
  time_zone: string;
  delivery_hour: number;
  last_emailed_on: string | null;
};

type KindleTarget = {
  id: string;
  reader_id: string;
  kindle_email: string;
  translation_preference: TranslationPreference;
  time_zone: string;
  delivery_hour: number;
  last_kindle_emailed_on: string | null;
};

// One row of push_subscriptions joined to the schedule of the reader who owns
// it. `id` is the subscription's, not the reader's: two devices are two
// deliveries, tracked apart.
type PushTarget = PushSubscriptionRecord & {
  id: string;
  reader_id: string;
  time_zone: string;
  delivery_hour: number;
  last_pushed_on: string | null;
};

type Reading = {
  listId: number;
  listName: string;
  listLength: number;
  position: number;
  reference: string;
  bookCode: string;
  chapter: number;
  verses: VerseRow[];
  audio: AudioChapter | null;
};

const READER_COOKIE = "read_the_bible_reader";
const DEFAULT_TIME_ZONE = "America/Los_Angeles";
const DEFAULT_DELIVERY_HOUR = 5;
// The furthest-ahead zone on earth (UTC+14). Its date is the widest possible
// "today", which the delivery query uses to pre-filter before the exact
// per-reader test runs in JS.
const MAX_AHEAD_ZONE = "Pacific/Kiritimati";
const FONT_PREFERENCES = new Set<FontPreference>(["lexend", "crimson-pro", "lora", "eb-garamond", "cardo"]);
// The reading face for anyone who has not chosen one. Set explicitly on insert
// because migration 0003 still carries 'lexend' as the column default and
// SQLite cannot alter it in place.
const DEFAULT_FONT: FontPreference = "crimson-pro";
// The translation a reader gets before they have chosen one. Like the font,
// this is set explicitly on insert rather than by the column default, which
// migration 0004 froze at 'bsb' and SQLite cannot alter in place. Readers who
// already have a row keep whatever it holds — a default is for people who have
// not chosen, not a reason to change what anyone is reading.
const DEFAULT_TRANSLATION: TranslationPreference = "esv";
const TRANSLATION_PREFERENCES = new Set<TranslationPreference>(TRANSLATION_IDS);
const EMAIL_CONTENT_PREFERENCES = new Set<EmailContentPreference>(["link", "full"]);
const MAX_KINDLE_ADDRESSES = 3;
const HASHED_ASSET_CACHE = "public, max-age=31536000, immutable";

// `_headers` cannot vary by response status. Applying a year-long immutable
// header there also applies it to a transient 404 while a new asset release is
// propagating, which can pin that miss in an edge or browser cache long after
// the bytes arrive. Hashed assets run through this small gateway instead: good
// content keeps the immutable cache contract, while every failure is explicitly
// uncacheable. A missing release asset is temporary infrastructure failure, not
// a permanent URL miss, so expose it as retryable 503 rather than cacheable 404.
export async function serveHashedAsset(request: Request, assets: Fetcher): Promise<Response> {
  const response = await assets.fetch(request);
  const headers = new Headers(response.headers);
  // A conditional request may legitimately return 304. It still proves the
  // hashed object exists and must preserve the cache metadata for the body the
  // browser already holds.
  if (response.ok || response.status === 304) {
    headers.set("cache-control", HASHED_ASSET_CACHE);
    headers.set("cdn-cache-control", HASHED_ASSET_CACHE);
  } else {
    headers.set("cache-control", "no-store");
    headers.set("cdn-cache-control", "no-store");
    headers.delete("expires");
  }
  if (response.status === 404) headers.set("retry-after", "1");
  return new Response(response.body, {
    status: response.status === 404 ? 503 : response.status,
    statusText: response.status === 404 ? "Service Unavailable" : response.statusText,
    headers,
  });
}

const json = (body: unknown, init: ResponseInit = {}): Response => {
  const headers = new Headers(init.headers);
  headers.set("cache-control", "private, no-store");
  return Response.json(body, { ...init, headers });
};

const readCookie = (request: Request, name: string): string | null => {
  const match = request.headers.get("cookie")?.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
};

const readerId = (request: Request): { id: string; isNew: boolean } => {
  const existing = readCookie(request, READER_COOKIE);
  return existing && /^[0-9a-f-]{36}$/i.test(existing)
    ? { id: existing, isNew: false }
    : { id: crypto.randomUUID(), isNew: true };
};

const cookieHeader = (id: string, request: Request): string => {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${READER_COOKIE}=${encodeURIComponent(id)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}`;
};

const DATE_LABEL = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

// Constructing an Intl.DateTimeFormat is expensive and the cron needs one per
// reader zone, so formatters are memoized for the lifetime of the isolate.
const zoneFormatters = new Map<string, Intl.DateTimeFormat>();

const zoneFormatter = (timeZone: string): Intl.DateTimeFormat => {
  let formatter = zoneFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    });
    zoneFormatters.set(timeZone, formatter);
  }
  return formatter;
};

// Intl is the source of truth for which zones exist: an unknown identifier
// makes the constructor throw, so no zone list has to be shipped or maintained.
const normalizeTimeZone = (value: unknown): string | null => {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
};

const dateParts = (timeZone: string, timestamp: number): Record<string, string> => Object.fromEntries(
  zoneFormatter(timeZone).formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]),
);

const localDate = (timeZone = DEFAULT_TIME_ZONE, timestamp = Date.now()): string => {
  const parts = dateParts(timeZone, timestamp);
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const localHour = (timeZone: string, timestamp: number): number => Number(dateParts(timeZone, timestamp).hour);

const dateLabel = (date: string): string => DATE_LABEL.format(new Date(`${date}T00:00:00Z`));

const addCalendarDays = (date: string, amount: number): string => {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + amount)).toISOString().slice(0, 10);
};

async function ensureReader(db: D1Executor, id: string, today = localDate()): Promise<D1Result[]> {
  return db.batch([
    db.prepare(
      "INSERT OR IGNORE INTO readers (id, emails_enabled, font_preference, translation_preference) VALUES (?, 0, ?, ?)",
    ).bind(id, DEFAULT_FONT, DEFAULT_TRANSLATION),
    ...HORNER_PLAN.tracks.map((track) => db.prepare(
      "INSERT OR IGNORE INTO progress (reader_id, list_id, anchor_date) VALUES (?, ?, ?)",
    ).bind(id, legacyListId(track), today)),
    db.prepare("UPDATE progress SET anchor_date = ? WHERE reader_id = ? AND anchor_date IS NULL").bind(today, id),
  ]);
}

async function loadProgress(db: D1Executor, id: string, today = localDate()): Promise<ProgressRow[]> {
  const query = "SELECT list_id, position, anchor_date FROM progress WHERE reader_id = ? ORDER BY list_id";
  let rows = (await db.prepare(query).bind(id).all<ProgressRow>()).results;
  if (rows.length < HORNER_PLAN.tracks.length || rows.some((row) => row.anchor_date === null)) {
    await ensureReader(db, id, today);
    rows = (await db.prepare(query).bind(id).all<ProgressRow>()).results;
  }
  return rows;
}

// Every list starts together, but using the least elapsed list keeps the
// boundary honest for older or repaired profiles whose anchors may differ.
// No adjustment may put even one list before the point the reader chose.
const rewindAvailable = (progress: ProgressRow[], today: string): number => Math.max(0, Math.min(
  ...progress.map((row) => calendarDaysBetween(row.anchor_date ?? today, today)),
));

const legacyListId = (track: PlanTrack): number => {
  if (track.legacyListId === undefined) throw new Error(`Horner track ${track.id} has no legacy list ID`);
  return track.legacyListId;
};

const hornerTrackByLegacyId = (id: number): PlanTrack => {
  const track = HORNER_PLAN.tracks.find((candidate) => candidate.legacyListId === id);
  if (!track) throw new Error(`Unknown Horner list ID ${id}`);
  return track;
};

const selectionsFromProgress = (progress: ProgressRow[], today: string): Omit<Reading, "verses" | "audio">[] => {
  const selection = selectPlanDay(HORNER_PLAN, progress.map((row) => ({
    trackId: hornerTrackByLegacyId(row.list_id).id,
    position: row.position,
    anchorDate: row.anchor_date ?? today,
  })), today);
  if (selection.status === "complete") throw new Error("The repeating Horner plan unexpectedly completed");
  return selection.entries.flatMap(({ entry, position, trackIndex }) => {
    const track = HORNER_PLAN.tracks[trackIndex];
    return entry.chapters.map((chapter) => ({
      listId: legacyListId(track),
      listName: track.name,
      listLength: track.entries.length,
      position,
      reference: `${chapter.bookName} ${chapter.chapter}`,
      bookCode: chapter.bookCode,
      chapter: chapter.chapter,
    }));
  });
};

async function readingSelections(db: D1Executor, id: string, today = localDate()): Promise<Omit<Reading, "verses" | "audio">[]> {
  return selectionsFromProgress(await loadProgress(db, id, today), today);
}

async function attachVerses(
  db: D1Executor,
  selections: Omit<Reading, "verses" | "audio">[],
  translation: TranslationPreference,
): Promise<Reading[]> {
  const results = await db.batch<VerseRow>(selections.map((reading) => {
    return db.prepare(
      "SELECT verse, text FROM verses WHERE translation = ? AND book_code = ? AND chapter = ? ORDER BY verse",
    ).bind(translation, reading.bookCode, reading.chapter);
  }));
  return selections.map((reading, index) => {
    const verses = results[index].results;
    if (verses.length === 0) {
      throw new Error(`Missing ${translation.toUpperCase()} text for ${reading.reference}`);
    }
    return {
      ...reading,
      verses,
      audio: audioForTranslation(translation, reading.bookCode, reading.chapter),
    };
  });
}

async function readingsForReader(
  db: D1Executor,
  id: string,
  today = localDate(),
  translation: TranslationPreference = DEFAULT_TRANSLATION,
): Promise<Reading[]> {
  return attachVerses(db, await readingSelections(db, id, today), translation);
}

const READER_SQL = `SELECT id, email, emails_enabled, font_preference, translation_preference,
                           kindle_enabled, kindle_sender_confirmed, email_content_preference,
                           time_zone, delivery_hour
                    FROM readers WHERE id = ?`;
const PROGRESS_SQL = "SELECT list_id, position, anchor_date FROM progress WHERE reader_id = ? ORDER BY list_id";

async function readerRow(db: D1Executor, id: string): Promise<ReaderProfile | null> {
  return db.prepare(READER_SQL).bind(id).first<ReaderProfile>();
}

async function readerState(
  db: D1Executor,
  id: string,
): Promise<{ profile: ReaderProfile | null; progress: ProgressRow[]; today: string }> {
  const load = async (): Promise<{ profile: ReaderProfile | null; progress: ProgressRow[] }> => {
    // These independent reads share one D1 round trip on the latency-critical
    // Home Screen path. The ten chapter lookups remain a second batched trip.
    const [profileResult, progressResult] = await db.batch([
      db.prepare(READER_SQL).bind(id),
      db.prepare(PROGRESS_SQL).bind(id),
    ]);
    return {
      profile: (profileResult.results[0] as ReaderProfile | undefined) ?? null,
      progress: progressResult.results as ProgressRow[],
    };
  };

  let state = await load();
  const today = localDate(state.profile?.time_zone ?? DEFAULT_TIME_ZONE);
  if (!state.profile || state.progress.length < HORNER_PLAN.tracks.length || state.progress.some((row) => row.anchor_date === null)) {
    await ensureReader(db, id, today);
    state = await load();
  }
  return { ...state, today };
}

const defaultReaderProfile = (id: string): ReaderProfile => ({
  id,
  email: null,
  emails_enabled: 0,
  font_preference: DEFAULT_FONT,
  translation_preference: DEFAULT_TRANSLATION,
  email_content_preference: "link",
  kindle_enabled: 0,
  kindle_sender_confirmed: 0,
  time_zone: DEFAULT_TIME_ZONE,
  delivery_hour: DEFAULT_DELIVERY_HOUR,
});

const defaultProgress = (today: string): ProgressRow[] => HORNER_PLAN.tracks.map((track) => ({
  list_id: legacyListId(track),
  position: 0,
  anchor_date: today,
}));

async function bootstrapReaderState(
  db: D1Executor,
  reader: { id: string; isNew: boolean },
): Promise<{ profile: ReaderProfile | null; progress: ProgressRow[]; today: string }> {
  if (!reader.isNew) return readerState(db, reader.id);

  // With no valid reader cookie the database is known not to contain this
  // freshly generated UUID. Create the complete default state in one batch,
  // then use the same known defaults in memory instead of probing and reading
  // them back. Existing-cookie readers retain the full repair path above.
  const today = localDate(DEFAULT_TIME_ZONE);
  const [readerInsert] = await ensureReader(db, reader.id, today);
  // UUID collisions are fantastically unlikely, but INSERT OR IGNORE gives us
  // a cheap, authoritative signal. If the supposedly fresh id already existed,
  // never replace its real preferences with defaults in the response.
  if (readerInsert.meta.changes !== 1) return readerState(db, reader.id);
  return {
    profile: defaultReaderProfile(reader.id),
    progress: defaultProgress(today),
    today,
  };
}

async function getReadings(request: Request, env: RequestEnv): Promise<Response> {
  const reader = readerId(request);
  const { profile, progress, today } = await readerState(env.DB, reader.id);
  // Preparing the next day removes the network from tomorrow's Home Screen
  // launch. Keep the window deliberately narrow so this cannot become an
  // arbitrary historical-reading endpoint or create unbounded device caches.
  const askedDate = new URL(request.url).searchParams.get("date");
  const date = askedDate && [today, addCalendarDays(today, 1)].includes(askedDate)
    ? askedDate
    : today;
  // The walkthrough shows a translation the moment it is tapped, so the reading
  // can be asked for by name rather than waiting for the choice to finish
  // saving. Only a name we ship counts; anything else falls back to the row.
  const asked = new URL(request.url).searchParams.get("translation");
  const translation = (TRANSLATION_IDS as string[]).includes(asked ?? "")
    ? asked as TranslationPreference
    : profile?.translation_preference ?? DEFAULT_TRANSLATION;
  // Repairs anchor the reader on the actual current day, never the future day
  // merely being prefetched.
  const readings = await attachVerses(env.DB, selectionsFromProgress(progress, date), translation);
  return json({
    date,
    dateLabel: dateLabel(date),
    rewindAvailable: rewindAvailable(progress, date),
    translation: TRANSLATIONS[translation],
    readings,
  }, {
    headers: { "set-cookie": cookieHeader(reader.id, request) },
  });
}

const normalizeEmail = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254 ? email : null;
};

const normalizeKindleEmail = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return /^[^\s@]+@kindle\.com$/.test(email) && email.length <= 254 ? email : null;
};

const normalizeKindleEmails = (value: unknown): string[] | null => {
  if (!Array.isArray(value) || value.length > MAX_KINDLE_ADDRESSES) return null;
  const emails: string[] = [];
  for (const candidate of value) {
    const email = normalizeKindleEmail(candidate);
    if (!email) return null;
    if (!emails.includes(email)) emails.push(email);
  }
  return emails;
};

const kindleSender = (env: RequestEnv): string | null => env.KINDLE_EMAIL_FROM ?? env.EMAIL_FROM ?? null;

function profilePayload(
  env: RequestEnv,
  profile: ReaderProfile | null,
  kindleAddresses: string[],
  selections: Omit<Reading, "verses" | "audio">[],
  today: string,
): Record<string, unknown> {
  return {
    email: profile?.email ?? null,
    emailsEnabled: profile?.emails_enabled === 1,
    emailContentPreference: profile?.email_content_preference ?? "link",
    fontPreference: profile?.font_preference ?? DEFAULT_FONT,
    translationPreference: profile?.translation_preference ?? DEFAULT_TRANSLATION,
    kindleAddresses,
    kindleEnabled: profile?.kindle_enabled === 1,
    kindleSenderConfirmed: profile?.kindle_sender_confirmed === 1,
    kindleSender: kindleSender(env),
    timeZone: profile?.time_zone ?? DEFAULT_TIME_ZONE,
    deliveryHour: profile?.delivery_hour ?? DEFAULT_DELIVERY_HOUR,
    translations: TRANSLATION_IDS.map((translation) => TRANSLATIONS[translation]),
    date: today,
    lists: HORNER_PLAN.tracks.map((track, index) => ({
      id: legacyListId(track),
      name: track.name,
      position: selections[index].position,
      options: track.entries.map((entry, position) => ({
        position,
        reference: `${entry.chapters[0].bookName} ${entry.chapters[0].chapter}`,
      })),
    })),
  };
}

const bootstrapProfile = (profile: ReaderProfile | null): Record<string, unknown> => ({
  email: profile?.email ?? null,
  fontPreference: profile?.font_preference ?? DEFAULT_FONT,
  translationPreference: profile?.translation_preference ?? DEFAULT_TRANSLATION,
  timeZone: profile?.time_zone ?? DEFAULT_TIME_ZONE,
  deliveryHour: profile?.delivery_hour ?? DEFAULT_DELIVERY_HOUR,
});

async function getProfile(request: Request, env: RequestEnv): Promise<Response> {
  const reader = readerId(request);
  const profile = await readerRow(env.DB, reader.id);
  const today = localDate(profile?.time_zone ?? DEFAULT_TIME_ZONE);
  const [selections, addresses] = await Promise.all([
    readingSelections(env.DB, reader.id, today),
    env.DB.prepare(
      "SELECT email FROM kindle_addresses WHERE reader_id = ? ORDER BY sort_order, created_at, email",
    ).bind(reader.id).all<{ email: string }>(),
  ]);
  return json(profilePayload(env, profile, addresses.results.map(({ email }) => email), selections, today), {
    headers: { "set-cookie": cookieHeader(reader.id, request) },
  });
}

async function getBootstrap(request: Request, env: RequestEnv): Promise<Response> {
  const reader = readerId(request);
  const { profile, progress, today } = await bootstrapReaderState(env.DB, reader);
  const selections = selectionsFromProgress(progress, today);
  const translation = profile?.translation_preference ?? DEFAULT_TRANSLATION;
  const readings = await attachVerses(env.DB, selections, translation);
  return json({
    date: today,
    dateLabel: dateLabel(today),
    rewindAvailable: rewindAvailable(progress, today),
    translation: TRANSLATIONS[translation],
    readings,
    profile: bootstrapProfile(profile),
  }, { headers: { "set-cookie": cookieHeader(reader.id, request) } });
}

async function saveProfile(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { email?: unknown; timeZone?: unknown };
  try {
    payload = await request.json<{ email?: unknown; timeZone?: unknown }>();
  } catch {
    return json({ error: "Enter a valid email address." }, { status: 400 });
  }
  const email = normalizeEmail(payload.email);
  if (!email) return json({ error: "Enter a valid email address." }, { status: 400 });

  const current = readerId(request);
  await ensureReader(env.DB, current.id);
  const existing = await env.DB.prepare("SELECT id FROM readers WHERE email = ?").bind(email).first<{ id: string }>();
  const targetId = existing?.id ?? current.id;
  if (!existing) {
    // The browser knows the reader's zone; adopting it here means the preferred
    // delivery time they pick later already means what they expect. Adding an
    // email saves the profile, but does not turn on delivery.
    const timeZone = normalizeTimeZone(payload.timeZone) ?? DEFAULT_TIME_ZONE;
    await env.DB.prepare(
      "UPDATE readers SET email = ?, emails_enabled = 0, time_zone = ? WHERE id = ?",
    ).bind(email, timeZone, current.id).run();
  }

  return json({ ok: true, existing: Boolean(existing) }, {
    headers: { "set-cookie": cookieHeader(targetId, request) },
  });
}

async function savePositions(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { positions?: unknown };
  try {
    payload = await request.json<{ positions?: unknown }>();
  } catch {
    return json({ error: "The rotation could not be read." }, { status: 400 });
  }
  if (!Array.isArray(payload.positions) || payload.positions.length !== HORNER_PLAN.tracks.length) {
    return json({ error: "Choose one chapter for every list." }, { status: 400 });
  }
  const positions = payload.positions.map(Number);
  const valid = positions.every((position, index) =>
    Number.isInteger(position) && position >= 0 && position < HORNER_PLAN.tracks[index].entries.length,
  );
  if (!valid) return json({ error: "One or more chapter selections are invalid." }, { status: 400 });

  const reader = readerId(request);
  const profile = await readerRow(env.DB, reader.id);
  const today = localDate(profile?.time_zone ?? DEFAULT_TIME_ZONE);
  await ensureReader(env.DB, reader.id, today);
  await env.DB.batch(positions.map((position, index) => env.DB.prepare(
    "UPDATE progress SET position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP WHERE reader_id = ? AND list_id = ?",
  ).bind(position, today, reader.id, legacyListId(HORNER_PLAN.tracks[index]))));
  return json({ ok: true, date: today });
}

// Move the virtual clock behind all ten lists. A negative value means "I
// missed this many days" and moves the anchor forward; a positive value moves
// it back. Because anchors never move past today, the reader can return to the
// starting chapters they chose but cannot cycle into chapters before them.
async function adjustProgress(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { days?: unknown };
  try {
    payload = await request.json<{ days?: unknown }>();
  } catch {
    return json({ error: "The adjustment could not be read." }, { status: 400 });
  }
  const days = Number(payload.days);
  if (!Number.isInteger(days) || days === 0 || Math.abs(days) > 3650) {
    return json({ error: "Choose between 1 and 3,650 days." }, { status: 400 });
  }

  const reader = readerId(request);
  const profile = await readerRow(env.DB, reader.id);
  const today = localDate(profile?.time_zone ?? DEFAULT_TIME_ZONE);
  const progress = await loadProgress(env.DB, reader.id, today);
  const available = rewindAvailable(progress, today);
  if (days < -available) {
    return json({
      error: available === 0
        ? "You are already at your starting point."
        : `You can move back ${available} more ${available === 1 ? "day" : "days"}.`,
      rewindAvailable: available,
    }, { status: 400 });
  }

  const anchorDelta = -days;
  const modifier = `${anchorDelta >= 0 ? "+" : ""}${anchorDelta} days`;
  await env.DB.prepare(
    "UPDATE progress SET anchor_date = date(anchor_date, ?), updated_at = CURRENT_TIMESTAMP WHERE reader_id = ?",
  ).bind(modifier, reader.id).run();

  const updatedProgress = await loadProgress(env.DB, reader.id, today);
  const translation = profile?.translation_preference ?? DEFAULT_TRANSLATION;
  const readings = await attachVerses(env.DB, selectionsFromProgress(updatedProgress, today), translation);
  return json({
    date: today,
    dateLabel: dateLabel(today),
    rewindAvailable: rewindAvailable(updatedProgress, today),
    translation: TRANSLATIONS[translation],
    readings,
  }, { headers: { "set-cookie": cookieHeader(reader.id, request) } });
}

async function savePreferences(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { fontPreference?: unknown; translationPreference?: unknown };
  try {
    payload = await request.json<{ fontPreference?: unknown; translationPreference?: unknown }>();
  } catch {
    return json({ error: "The font preference could not be read." }, { status: 400 });
  }
  const hasFont = payload.fontPreference !== undefined;
  const hasTranslation = payload.translationPreference !== undefined;
  if (!hasFont && !hasTranslation) return json({ error: "Choose a preference to save." }, { status: 400 });
  if (hasFont && (typeof payload.fontPreference !== "string" || !FONT_PREFERENCES.has(payload.fontPreference as FontPreference))) {
    return json({ error: "Choose one of the available fonts." }, { status: 400 });
  }
  if (hasTranslation && (typeof payload.translationPreference !== "string" || !TRANSLATION_PREFERENCES.has(payload.translationPreference as TranslationPreference))) {
    return json({ error: "Choose one of the available translations." }, { status: 400 });
  }
  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  const statements = [];
  if (hasFont) statements.push(env.DB.prepare("UPDATE readers SET font_preference = ? WHERE id = ?").bind(payload.fontPreference, reader.id));
  if (hasTranslation) statements.push(env.DB.prepare("UPDATE readers SET translation_preference = ? WHERE id = ?").bind(payload.translationPreference, reader.id));
  await env.DB.batch(statements);
  return json({ ok: true, fontPreference: payload.fontPreference, translationPreference: payload.translationPreference });
}

async function saveSchedule(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { timeZone?: unknown; deliveryHour?: unknown };
  try {
    payload = await request.json<{ timeZone?: unknown; deliveryHour?: unknown }>();
  } catch {
    return json({ error: "That time could not be read." }, { status: 400 });
  }
  const timeZone = normalizeTimeZone(payload.timeZone);
  if (!timeZone) return json({ error: "Choose your time zone." }, { status: 400 });
  const deliveryHour = Number(payload.deliveryHour);
  if (!Number.isInteger(deliveryHour) || deliveryHour < 0 || deliveryHour > 23) {
    return json({ error: "Choose a delivery time." }, { status: 400 });
  }

  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  await env.DB.prepare(
    "UPDATE readers SET time_zone = ?, delivery_hour = ? WHERE id = ?",
  ).bind(timeZone, deliveryHour, reader.id).run();
  return json({ ok: true, timeZone, deliveryHour });
}

const ONBOARDING_ANSWERS = new Set(["seen", "completed", "skipped"]);

// The walkthrough reports how it went so the outcome can be read straight off
// the readers table: NULL never started, 'seen' started and walked away,
// 'completed' and 'skipped' answered. 'seen' is written when the sheet rises
// and never overwrites an answer.
async function saveOnboarding(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { answer?: unknown };
  try {
    payload = await request.json<{ answer?: unknown }>();
  } catch {
    return json({ error: "The answer could not be read." }, { status: 400 });
  }
  if (typeof payload.answer !== "string" || !ONBOARDING_ANSWERS.has(payload.answer)) {
    return json({ error: "Unknown onboarding answer." }, { status: 400 });
  }
  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  await env.DB.prepare(
    payload.answer === "seen"
      ? "UPDATE readers SET onboarding = ? WHERE id = ? AND onboarding IS NULL"
      : "UPDATE readers SET onboarding = ? WHERE id = ?",
  ).bind(payload.answer, reader.id).run();
  return json({ ok: true });
}

type DeliveryPayload = {
  enabled?: unknown;
  contentPreference?: unknown;
  timeZone?: unknown;
  deliveryHour?: unknown;
};

async function saveEmailSettings(request: Request, env: RequestEnv): Promise<Response> {
  let payload: DeliveryPayload;
  try {
    payload = await request.json<DeliveryPayload>();
  } catch {
    return json({ error: "Your delivery settings could not be read." }, { status: 400 });
  }
  if (typeof payload.enabled !== "boolean") {
    return json({ error: "Choose whether the daily email is on." }, { status: 400 });
  }
  if (typeof payload.contentPreference !== "string" || !EMAIL_CONTENT_PREFERENCES.has(payload.contentPreference as EmailContentPreference)) {
    return json({ error: "Choose what the email should contain." }, { status: 400 });
  }
  const timeZone = normalizeTimeZone(payload.timeZone);
  if (!timeZone) return json({ error: "Choose your time zone." }, { status: 400 });
  const deliveryHour = Number(payload.deliveryHour);
  if (!Number.isInteger(deliveryHour) || deliveryHour < 0 || deliveryHour > 23) {
    return json({ error: "Choose a delivery time." }, { status: 400 });
  }

  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  const profile = await env.DB.prepare("SELECT email FROM readers WHERE id = ?").bind(reader.id).first<{ email: string | null }>();
  if (!profile?.email) return json({ error: "Add your email before turning on delivery." }, { status: 400 });
  await env.DB.prepare(
    `UPDATE readers SET emails_enabled = ?, email_content_preference = ?, time_zone = ?, delivery_hour = ?
     WHERE id = ?`,
  ).bind(Number(payload.enabled), payload.contentPreference, timeZone, deliveryHour, reader.id).run();
  return json({
    ok: true,
    emailsEnabled: payload.enabled,
    emailContentPreference: payload.contentPreference,
    timeZone,
    deliveryHour,
  });
}

async function saveKindleSettings(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { kindleAddresses?: unknown; enabled?: unknown; senderConfirmed?: unknown };
  try {
    payload = await request.json<{ kindleAddresses?: unknown; enabled?: unknown; senderConfirmed?: unknown }>();
  } catch {
    return json({ error: "The Kindle settings could not be read." }, { status: 400 });
  }
  if (typeof payload.enabled !== "boolean" || typeof payload.senderConfirmed !== "boolean") {
    return json({ error: "Choose whether Kindle delivery is on and confirm the approved sender." }, { status: 400 });
  }
  if (!Array.isArray(payload.kindleAddresses)) {
    return json({ error: "Add at least one Kindle address." }, { status: 400 });
  }
  if (payload.kindleAddresses.length > MAX_KINDLE_ADDRESSES) {
    return json({ error: `You can add up to ${MAX_KINDLE_ADDRESSES} Kindle addresses.` }, { status: 400 });
  }
  const emails = normalizeKindleEmails(payload.kindleAddresses);
  if (!emails) {
    return json({ error: "Every Kindle address must end in @kindle.com." }, { status: 400 });
  }
  if (payload.enabled && (emails.length === 0 || !payload.senderConfirmed)) {
    return json({ error: "Add a Kindle address and approve the sender before turning delivery on." }, { status: 400 });
  }

  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  const current = await env.DB.prepare(
    "SELECT email FROM kindle_addresses WHERE reader_id = ?",
  ).bind(reader.id).all<{ email: string }>();
  const next = new Set(emails);
  const statements = current.results
    .filter(({ email }) => !next.has(email))
    .map(({ email }) => env.DB.prepare(
      "DELETE FROM kindle_addresses WHERE reader_id = ? AND email = ?",
    ).bind(reader.id, email));
  statements.push(...emails.map((email, index) => env.DB.prepare(
    `INSERT INTO kindle_addresses (reader_id, email, sort_order) VALUES (?, ?, ?)
     ON CONFLICT(reader_id, email) DO UPDATE SET sort_order = excluded.sort_order`,
  ).bind(reader.id, email, index)));
  // Keep the original column in step for a safe rollback to the single-address
  // code. The new table is authoritative and owns all future delivery markers.
  statements.push(env.DB.prepare(
    `UPDATE readers SET kindle_email = ?, kindle_enabled = ?, kindle_sender_confirmed = ? WHERE id = ?`,
  ).bind(emails[0] ?? null, Number(payload.enabled), Number(payload.senderConfirmed), reader.id));
  await env.DB.batch(statements);
  return json({ ok: true, kindleAddresses: emails, kindleEnabled: payload.enabled });
}

const sameOrigin = (request: Request): boolean => {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
};

async function emailPreview(request: Request, env: RequestEnv): Promise<Response> {
  const reader = readerId(request);
  const profile = await readerRow(env.DB, reader.id);
  const today = localDate(profile?.time_zone ?? DEFAULT_TIME_ZONE);
  const translation = profile?.translation_preference ?? DEFAULT_TRANSLATION;
  const baseUrl = (env.APP_URL ?? new URL(request.url).origin).replace(/\/$/, "");
  const content = readingEmail({
    dateLabel: dateLabel(today),
    readings: await readingsForReader(env.DB, reader.id, today, translation),
    appUrl: `${baseUrl}/r/${reader.id}`,
    fontPreference: profile?.font_preference ?? DEFAULT_FONT,
    translation: TRANSLATIONS[translation],
    contentPreference: profile?.email_content_preference ?? "link",
  });
  return new Response(content.html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
    },
  });
}

async function kindleContent(request: Request, env: RequestEnv): Promise<ReturnType<typeof kindleDocument>> {
  const reader = readerId(request);
  const profile = await readerRow(env.DB, reader.id);
  const today = localDate(profile?.time_zone ?? DEFAULT_TIME_ZONE);
  const translation = profile?.translation_preference ?? DEFAULT_TRANSLATION;
  return kindleDocument({
    date: today,
    dateLabel: dateLabel(today),
    readings: await readingsForReader(env.DB, reader.id, today, translation),
    translation: TRANSLATIONS[translation],
  });
}

async function kindlePreview(request: Request, env: RequestEnv): Promise<Response> {
  const content = await kindleContent(request, env);
  return new Response(content.html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-disposition": `inline; filename="${content.filename}"`,
      "cache-control": "private, no-store",
    },
  });
}

async function sendKindleDocument(env: RequestEnv, to: string, content: ReturnType<typeof kindleDocument>): Promise<void> {
  const from = kindleSender(env);
  if (!env.EMAIL || !from) throw new Error("Kindle email delivery is not configured.");
  await env.EMAIL.send({
    to,
    from,
    subject: content.title,
    text: `Your reading for ${content.title.replace("Read the Bible — ", "")} is attached.`,
    html: `<p>Your daily reading is attached as a Kindle document.</p>`,
    attachments: [{
      // Raw bytes, not a base64 string: the Email Service forwards string
      // content as the literal file, which put a wall of base64 on the Kindle.
      content: new TextEncoder().encode(content.html).buffer as ArrayBuffer,
      filename: content.filename,
      type: "text/html; charset=utf-8",
      disposition: "attachment",
    }],
  });
}

async function sendKindleTest(request: Request, env: RequestEnv): Promise<Response> {
  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  const [profile, addresses] = await Promise.all([
    env.DB.prepare(
      "SELECT kindle_sender_confirmed FROM readers WHERE id = ?",
    ).bind(reader.id).first<{ kindle_sender_confirmed: number }>(),
    env.DB.prepare(
      "SELECT email FROM kindle_addresses WHERE reader_id = ? ORDER BY sort_order, created_at, email",
    ).bind(reader.id).all<{ email: string }>(),
  ]);
  if (addresses.results.length === 0 || profile?.kindle_sender_confirmed !== 1) {
    return json({ error: "Save a Kindle address and confirm the approved sender first." }, { status: 400 });
  }
  if (!env.EMAIL || !kindleSender(env)) {
    return json({ error: "Kindle sending is not configured on this Worker yet." }, { status: 503 });
  }
  const content = await kindleContent(request, env);
  const deliveries = await Promise.allSettled(
    addresses.results.map(({ email }) => sendKindleDocument(env, email, content)),
  );
  const sent = deliveries.filter(({ status }) => status === "fulfilled").length;
  deliveries.forEach((delivery, index) => {
    if (delivery.status === "rejected") {
      console.error(`Kindle test failed for reader ${reader.id} at ${addresses.results[index].email}`, delivery.reason);
    }
  });
  if (sent !== deliveries.length) {
    return json({ error: `Sent to ${sent} of ${deliveries.length} Kindle addresses.` }, { status: 502 });
  }
  return json({ ok: true, sent });
}

// A browser hands back exactly what PushSubscription.toJSON() produced, so the
// shape is known and can be held to it: an https endpoint, a 65-byte public
// point, and a 16-byte auth secret. Anything else would only fail later, in the
// cron, where nobody is watching.
const normalizePushSubscription = (value: unknown): PushSubscriptionRecord | null => {
  if (typeof value !== "object" || value === null) return null;
  const { endpoint, keys } = value as { endpoint?: unknown; keys?: unknown };
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > 1024) return null;
  try {
    if (new URL(endpoint).protocol !== "https:") return null;
  } catch {
    return null;
  }
  if (typeof keys !== "object" || keys === null) return null;
  const { p256dh, auth } = keys as { p256dh?: unknown; auth?: unknown };
  if (typeof p256dh !== "string" || typeof auth !== "string") return null;
  try {
    if (decodeBase64Url(p256dh).length !== 65 || decodeBase64Url(auth).length !== 16) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
};

const vapidKeys = (env: RequestEnv): VapidKeys | null =>
  env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
    ? { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY }
    : null;

// The browser cannot subscribe without this, and it is public by definition.
const getPushKey = (env: RequestEnv): Response => json({ key: env.VAPID_PUBLIC_KEY ?? null });

async function subscribePush(request: Request, env: RequestEnv): Promise<Response> {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return json({ error: "That notification subscription could not be read." }, { status: 400 });
  }
  const subscription = normalizePushSubscription(payload);
  if (!subscription) return json({ error: "That notification subscription could not be read." }, { status: 400 });
  if (!vapidKeys(env)) return json({ error: "Notifications are not switched on for this site yet." }, { status: 503 });

  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  // A browser may hand back the same endpoint with rotated keys, and a device
  // can change hands between cookies, so the endpoint is the identity and the
  // rest is overwritten. last_pushed_on survives on purpose: resubscribing is
  // not a reason to be notified twice in a day.
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (id, reader_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET
       reader_id = excluded.reader_id, p256dh = excluded.p256dh, auth = excluded.auth`,
  ).bind(crypto.randomUUID(), reader.id, subscription.endpoint, subscription.p256dh, subscription.auth).run();
  return json({ ok: true }, { headers: { "set-cookie": cookieHeader(reader.id, request) } });
}

async function unsubscribePush(request: Request, env: RequestEnv): Promise<Response> {
  let payload: { endpoint?: unknown };
  try {
    payload = await request.json<{ endpoint?: unknown }>();
  } catch {
    return json({ error: "That notification subscription could not be read." }, { status: 400 });
  }
  if (typeof payload.endpoint !== "string" || payload.endpoint.length === 0) {
    return json({ error: "That notification subscription could not be read." }, { status: 400 });
  }
  const reader = readerId(request);
  await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND reader_id = ?")
    .bind(payload.endpoint, reader.id).run();
  return json({ ok: true });
}

// A reader checking that notifications actually reach this device. The test
// goes only to the subscription this browser handed over, and only if it is
// this reader's; last_pushed_on is left alone, so the morning's real
// notification still arrives.
async function sendPushTest(request: Request, env: RequestEnv): Promise<Response> {
  const keys = vapidKeys(env);
  if (!keys) return json({ error: "Notifications are not switched on for this site yet." }, { status: 503 });
  let payload: { endpoint?: unknown };
  try {
    payload = await request.json<{ endpoint?: unknown }>();
  } catch {
    return json({ error: "That notification subscription could not be read." }, { status: 400 });
  }
  if (typeof payload.endpoint !== "string" || payload.endpoint.length === 0) {
    return json({ error: "This browser holds no subscription. Turn notifications on first." }, { status: 400 });
  }
  const reader = readerId(request);
  const target = await env.DB.prepare(
    "SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE endpoint = ? AND reader_id = ?",
  ).bind(payload.endpoint, reader.id).first<{ id: string } & PushSubscriptionRecord>();
  if (!target) {
    return json({ error: "This device is not subscribed. Turn notifications off and on again." }, { status: 404 });
  }

  let result;
  try {
    result = await sendPush(target, {
      title: "Test notification",
      body: "Notifications are working. Your reading will knock like this each morning.",
      url: "/",
      tag: "test-notification",
    }, keys, `mailto:${env.EMAIL_FROM ?? "from@readthebible.nyc"}`);
  } catch (error) {
    // Encryption or the fetch itself blew up — a server problem, not the
    // subscription's. Logged with the cause so the tail names the culprit.
    console.error(`Push test threw for reader ${reader.id}`, error);
    return json({ error: "The test could not be built on the server. This is our bug, not your device's." }, { status: 500 });
  }

  if (!result.ok) {
    if (result.gone) {
      await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(target.id).run();
      return json({ error: "The push service says this subscription is gone. Turn notifications off and on again." }, { status: 410 });
    }
    console.error(`Push test refused with ${result.status}: ${result.detail}`);
    return json({ error: "The push service refused the test. Try again in a moment." }, { status: 502 });
  }
  return json({ ok: true });
}

const DELIVERY_BATCH = 100;

// Fetch due readers in batches, skipping ones already attempted this run so a
// send failure cannot re-select the same rows and loop forever.
async function forEachDueReader<T extends { id: string }>(
  db: D1Executor,
  query: string,
  today: string,
  deliver: (reader: T) => Promise<void>,
): Promise<void> {
  const attempted = new Set<string>();
  while (true) {
    const batch = (await db.prepare(query).bind(today).all<T>()).results;
    const due = batch.filter((reader) => !attempted.has(reader.id));
    if (due.length === 0) break;
    for (const reader of due) {
      attempted.add(reader.id);
      try {
        await deliver(reader);
      } catch (error) {
        console.error(`Daily delivery failed for reader ${reader.id}`, error);
      }
    }
    if (batch.length < DELIVERY_BATCH) break;
  }
}

// A reader is due once the clock in their own zone has passed their delivery
// hour and they have not already been sent that zone's current date. SQLite
// knows nothing about time zones, so the query pre-filters on the widest date
// in play anywhere (UTC+14) and this makes the exact call per reader.
const deliveryDate = (
  reader: { time_zone: string; delivery_hour: number },
  lastSentOn: string | null,
  scheduledTime: number,
): string | null => {
  const timeZone = reader.time_zone || DEFAULT_TIME_ZONE;
  if (localHour(timeZone, scheduledTime) < reader.delivery_hour) return null;
  const today = localDate(timeZone, scheduledTime);
  return lastSentOn && lastSentOn >= today ? null : today;
};

async function sendDailyReadings(env: RequestEnv, scheduledTime: number): Promise<void> {
  if (!env.EMAIL) {
    console.log("Daily delivery skipped: EMAIL is not configured.");
    return;
  }
  // Every hour from a reader's delivery hour onward retries them, so one failed
  // invocation no longer skips their whole day.
  const horizon = localDate(MAX_AHEAD_ZONE, scheduledTime);
  const appUrl = env.APP_URL && !env.APP_URL.includes("localhost")
    ? env.APP_URL.replace(/\/$/, "")
    : null;

  if (env.EMAIL_FROM && appUrl) {
    await forEachDueReader<EmailReader>(env.DB, `
      SELECT id, email, font_preference, translation_preference, email_content_preference,
             time_zone, delivery_hour, last_emailed_on FROM readers
      WHERE email IS NOT NULL AND emails_enabled = 1
        AND (last_emailed_on IS NULL OR last_emailed_on < ?)
      ORDER BY last_emailed_on LIMIT ${DELIVERY_BATCH}`, horizon, async (reader) => {
      const today = deliveryDate(reader, reader.last_emailed_on, scheduledTime);
      if (!today) return;
      const content = readingEmail({
        dateLabel: dateLabel(today),
        readings: await readingsForReader(env.DB, reader.id, today, reader.translation_preference),
        appUrl: `${appUrl}/r/${reader.id}`,
        fontPreference: reader.font_preference,
        translation: TRANSLATIONS[reader.translation_preference],
        contentPreference: reader.email_content_preference,
      });
      await env.EMAIL!.send({ to: reader.email, from: env.EMAIL_FROM!, ...content });
      await env.DB.prepare("UPDATE readers SET last_emailed_on = ? WHERE id = ?").bind(today, reader.id).run();
    });
  } else {
    console.log("Daily reading email skipped: EMAIL_FROM or a non-localhost APP_URL is not configured.");
  }

  if (!kindleSender(env)) {
    console.log("Daily Kindle delivery skipped: KINDLE_EMAIL_FROM or EMAIL_FROM is not configured.");
    return;
  }
  // Several destinations for one reader share the same document. Keep its D1
  // chapter reads and HTML generation to once per reader/day in this run.
  const kindleContents = new Map<string, Promise<ReturnType<typeof kindleDocument>>>();
  await forEachDueReader<KindleTarget>(env.DB, `
    SELECT r.id || ':' || ka.email AS id, r.id AS reader_id, ka.email AS kindle_email,
           r.translation_preference, r.time_zone, r.delivery_hour, ka.last_kindle_emailed_on
    FROM kindle_addresses ka JOIN readers r ON r.id = ka.reader_id
    WHERE r.kindle_enabled = 1 AND r.kindle_sender_confirmed = 1
      AND (ka.last_kindle_emailed_on IS NULL OR ka.last_kindle_emailed_on < ?)
    ORDER BY ka.last_kindle_emailed_on LIMIT ${DELIVERY_BATCH}`, horizon, async (target) => {
    const today = deliveryDate(target, target.last_kindle_emailed_on, scheduledTime);
    if (!today) return;
    const contentKey = `${target.reader_id}:${today}:${target.translation_preference}`;
    let content = kindleContents.get(contentKey);
    if (!content) {
      content = readingsForReader(env.DB, target.reader_id, today, target.translation_preference)
        .then((readings) => kindleDocument({
          date: today,
          dateLabel: dateLabel(today),
          readings,
          translation: TRANSLATIONS[target.translation_preference],
        }));
      kindleContents.set(contentKey, content);
    }
    await sendKindleDocument(env, target.kindle_email, await content);
    await env.DB.prepare(
      "UPDATE kindle_addresses SET last_kindle_emailed_on = ? WHERE reader_id = ? AND email = ?",
    ).bind(today, target.reader_id, target.kindle_email).run();
  });
}

// The body names every chapter. A collapsed lock-screen line ellipsizes on its
// own; the expanded notification shows the whole day's reading at a glance.
const pushBody = (references: string[]): string => references.join(", ");

// Push rides the same schedule as the email — the reader's own delivery hour in
// their own zone, once per local day — but is tracked per subscription, so a
// phone that has been thrown away cannot hold up a laptop. Nothing here needs
// an email address: any reader with a cookie can have notifications.
async function sendDailyPushes(env: RequestEnv, scheduledTime: number): Promise<void> {
  const keys = vapidKeys(env);
  if (!keys) {
    console.log("Daily push skipped: VAPID_PUBLIC_KEY or VAPID_PRIVATE_KEY is not configured.");
    return;
  }
  const subject = `mailto:${env.EMAIL_FROM ?? "from@readthebible.nyc"}`;
  const horizon = localDate(MAX_AHEAD_ZONE, scheduledTime);

  await forEachDueReader<PushTarget>(env.DB, `
    SELECT push_subscriptions.id, push_subscriptions.reader_id, push_subscriptions.endpoint,
           push_subscriptions.p256dh, push_subscriptions.auth, push_subscriptions.last_pushed_on,
           readers.time_zone, readers.delivery_hour
    FROM push_subscriptions JOIN readers ON readers.id = push_subscriptions.reader_id
    WHERE push_subscriptions.last_pushed_on IS NULL OR push_subscriptions.last_pushed_on < ?
    ORDER BY push_subscriptions.last_pushed_on LIMIT ${DELIVERY_BATCH}`, horizon, async (target) => {
    const today = deliveryDate(target, target.last_pushed_on, scheduledTime);
    if (!today) return;
    // Only the references are needed, so the verse text is never fetched.
    const selections = await readingSelections(env.DB, target.reader_id, today);
    const result = await sendPush(target, {
      title: "Today’s reading is ready",
      body: pushBody(selections.map((selection) => selection.reference)),
      url: "/",
      tag: "daily-reading",
    }, keys, subject);

    if (!result.ok) {
      // The push service is the authority on whether a subscription still
      // exists; when it says no, stop carrying the row.
      if (result.gone) {
        await env.DB.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(target.id).run();
        return;
      }
      throw new Error(`Push refused with ${result.status}: ${result.detail}`);
    }
    await env.DB.prepare("UPDATE push_subscriptions SET last_pushed_on = ? WHERE id = ?")
      .bind(today, target.id).run();
  });
}

async function restoreProfile(request: Request, env: RequestEnv, id: string): Promise<Response> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return new Response("Profile link not found.", {
      status: 404,
      headers: { "cache-control": "private, no-store" },
    });
  }
  const profile = await env.DB.prepare(
    "SELECT id FROM readers WHERE id = ? AND email IS NOT NULL",
  ).bind(id).first<{ id: string }>();
  if (!profile) {
    return new Response("Profile link not found.", {
      status: 404,
      headers: { "cache-control": "private, no-store" },
    });
  }
  // The daily email links here to restore the cookie, and sometimes it means
  // a particular page — "change this in Preferences". Only the app's own
  // routes are honoured, so the link can't be turned into an open redirect.
  const wanted = new URL(request.url).searchParams.get("to");
  const to = wanted && ["/", "/about", "/preferences"].includes(wanted) ? wanted : "/";
  // The UUID is HttpOnly, so use a tiny network-only bridge to rotate the
  // non-secret device cache scope before any destination page can run. This
  // also covers links whose destination is About or Preferences, not just /.
  const page = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Restoring your reading</title>
<p style="font-family:sans-serif;margin:3em 1em">Restoring your reading…</p>
<script>
(async () => {
  // Remove the old generation before announcing the new one. Another open
  // tab reloads on that storage event and may immediately write fresh data;
  // a later whole-cache delete would race with and erase that snapshot.
  try { await caches.delete("reading-data-v1"); } catch {}
  try {
    localStorage.setItem("read-the-bible-cache-scope", crypto.randomUUID());
    localStorage.removeItem("read-the-bible-time-zone");
  } catch {}
  location.replace(${JSON.stringify(to)});
})();
</script>`;
  return new Response(page, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "private, no-store",
      "set-cookie": cookieHeader(id, request),
    },
  });
}

// Start over as a brand-new reader on this device. The reader cookie is
// HttpOnly, so only the server can expire it; Clear-Site-Data wipes storage,
// caches, and the service worker where the browser honors it, and the page's
// own script does the same by hand for the ones that don't. The reader's row
// in the database is untouched — a profile link can always bring it back.
function resetDevice(request: Request): Response {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  const page = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Starting over</title>
<p style="font-family:sans-serif;margin:3em 1em">Starting over as a new reader…</p>
<script>
(async () => {
  const status = document.querySelector("p");
  try { localStorage.clear(); sessionStorage.clear(); } catch {}
  try { for (const key of await caches.keys()) await caches.delete(key); } catch {}
  try {
    try { const channel = new BroadcastChannel("read-the-bible-offline-database"); channel.postMessage("close"); channel.close(); } catch {}
    await new Promise((resolve, reject) => {
      const deletion = indexedDB.deleteDatabase("read-the-bible-offline");
      let blockedTimer;
      deletion.onsuccess = () => { clearTimeout(blockedTimer); resolve(); };
      deletion.onerror = () => { clearTimeout(blockedTimer); reject(deletion.error); };
      deletion.onblocked = () => {
        status.textContent = "Close Read the Bible in other windows to finish starting over.";
        blockedTimer = setTimeout(() => reject(new Error("Device storage is still open")), 4000);
      };
    });
  } catch { return; }
  try {
    const registrations = await navigator.serviceWorker.getRegistrations();
    await Promise.all(registrations.map((registration) => registration.unregister()));
  } catch {}
  location.replace("/");
})();
</script>`;
  const headers = new Headers({
    "content-type": "text/html; charset=utf-8",
    "cache-control": "private, no-store",
    "clear-site-data": '"cache", "cookies", "storage"',
  });
  headers.append("set-cookie", `${READER_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure}`);
  headers.append("set-cookie", clearD1BookmarkCookie(request));
  return new Response(page, { headers });
}

// ---------------------------------------------------------------------------
// Debug tools — preview and local dev only. Every handler answers 404 unless
// DEBUG_TOOLS is "1", so on production these paths are indistinguishable from
// any other unknown route. The menu that drives them is src/client/debug.ts.
// ---------------------------------------------------------------------------

async function debugInfo(env: RequestEnv): Promise<Response> {
  const count = (query: string) => env.DB.prepare(query);
  const [readers, subscriptions, emails, kindles] = await env.DB.batch([
    count("SELECT COUNT(*) AS n FROM readers"),
    count("SELECT COUNT(*) AS n FROM push_subscriptions"),
    count("SELECT COUNT(*) AS n FROM readers WHERE emails_enabled = 1 AND email IS NOT NULL"),
    count(`SELECT COUNT(*) AS n FROM kindle_addresses ka JOIN readers r ON r.id = ka.reader_id
           WHERE r.kindle_enabled = 1`),
  ]);
  const first = (result: D1Result) => (result.results[0] as { n: number }).n;
  return json({
    readers: first(readers),
    subscriptions: first(subscriptions),
    emails: first(emails),
    kindles: first(kindles),
    audioCorpus: audioCorpusStatus(env.BSB_AUDIO_R2_PREFIX),
    date: localDate(),
    hour: localHour(DEFAULT_TIME_ZONE, Date.now()),
  });
}

// Pulls every anchor of the current reader back one day, so the next load of
// the reading page shows what tomorrow would have shown. Presses stack.
async function debugAdvanceDay(request: Request, env: RequestEnv): Promise<Response> {
  const reader = readerId(request);
  await env.DB.prepare(
    "UPDATE progress SET anchor_date = date(anchor_date, '-1 day') WHERE reader_id = ? AND anchor_date IS NOT NULL",
  ).bind(reader.id).run();
  return json({ ok: true });
}

// Clears the per-day idempotency markers so a delivery can be rehearsed again
// without waiting for tomorrow.
async function debugResetDeliveries(env: RequestEnv): Promise<Response> {
  await env.DB.batch([
    env.DB.prepare("UPDATE readers SET last_emailed_on = NULL, last_kindle_emailed_on = NULL"),
    env.DB.prepare("UPDATE kindle_addresses SET last_kindle_emailed_on = NULL"),
    env.DB.prepare("UPDATE push_subscriptions SET last_pushed_on = NULL"),
  ]);
  return json({ ok: true });
}

// Preview has no cron, so the hourly routine runs from a button instead. Same
// code path as scheduled(): email and Kindle skip without an EMAIL binding,
// push goes out to whatever subscriptions are due.
async function debugRunDelivery(env: RequestEnv): Promise<Response> {
  const errors: string[] = [];
  for (const [surface, deliver] of [
    ["email and Kindle", sendDailyReadings],
    ["push", sendDailyPushes],
  ] as const) {
    try {
      await deliver(env, Date.now());
    } catch (error) {
      console.error(`Debug ${surface} delivery failed`, error);
      errors.push(surface);
    }
  }
  if (errors.length) return json({ ok: false, error: `Delivery failed for ${errors.join(" and ")}.` }, { status: 500 });
  return json({ ok: true });
}

async function debugWipeReaders(env: RequestEnv): Promise<Response> {
  const [subscriptions, , readers] = await env.DB.batch([
    env.DB.prepare("DELETE FROM push_subscriptions"),
    env.DB.prepare("DELETE FROM progress"),
    env.DB.prepare("DELETE FROM readers"),
  ]);
  return json({ ok: true, readers: readers.meta.changes, subscriptions: subscriptions.meta.changes });
}

async function handleDebug(request: Request, env: RequestEnv, pathname: string): Promise<Response> {
  if (env.DEBUG_TOOLS !== "1") return json({ error: "Not found" }, { status: 404 });
  if (request.method === "GET" && pathname === "/api/debug/info") return debugInfo(env);
  if (request.method !== "POST") return json({ error: "Not found" }, { status: 404 });
  if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
  if (pathname === "/api/debug/advance-day") return debugAdvanceDay(request, env);
  if (pathname === "/api/debug/reset-deliveries") return debugResetDeliveries(env);
  if (pathname === "/api/debug/run-delivery") return debugRunDelivery(env);
  if (pathname === "/api/debug/wipe-readers") return debugWipeReaders(env);
  return json({ error: "Not found" }, { status: 404 });
}

const requestEnv = (env: Env, DB: D1Executor): RequestEnv => ({
  DB,
  AUDIO: env.AUDIO,
  ASSETS: env.ASSETS,
  EMAIL: env.EMAIL,
  EMAIL_FROM: env.EMAIL_FROM,
  KINDLE_EMAIL_FROM: env.KINDLE_EMAIL_FROM,
  APP_URL: env.APP_URL,
  BSB_AUDIO_R2_PREFIX: env.BSB_AUDIO_R2_PREFIX,
  VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY,
  VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY,
  DEBUG_TOOLS: env.DEBUG_TOOLS,
  READING_RUM: env.READING_RUM,
  RUM_ENV: env.RUM_ENV,
});

export default {
  async fetch(request, env, _context): Promise<Response> {
    const url = new URL(request.url);
    const session = (
      start: D1SessionStart,
      handle: (request: Request, env: RequestEnv) => Promise<Response>,
    ): Promise<Response> => withD1Session(request, env.DB, start, (database) =>
      handle(request, requestEnv(env, database)));

    if ((request.method === "GET" || request.method === "HEAD") && (
      url.pathname.startsWith("/_astro/") || url.pathname.startsWith("/offline/corpora/")
    )) {
      return serveHashedAsset(request, env.ASSETS);
    }
    if (request.method === "GET" && url.pathname === "/health") return json({ name: "read-the-bible", status: "ok" });
    if (url.pathname.startsWith("/api/debug/")) {
      return session(request.method === "GET" ? "replica-ok" : "primary", (request, env) =>
        handleDebug(request, env, url.pathname));
    }
    if (request.method === "GET" && url.pathname === "/reset") return resetDevice(request);
    if (request.method === "GET" && url.pathname === "/api/bootstrap") return session("replica-ok", getBootstrap);
    if (request.method === "GET" && url.pathname === "/api/readings") return session("replica-ok", getReadings);
    if (request.method === "POST" && url.pathname === "/api/telemetry/reading-ready") {
      return recordReadingReady(request, env);
    }
    if ((request.method === "GET" || request.method === "HEAD") && url.pathname.startsWith("/api/audio/")) {
      return serveAudio(request, env.AUDIO, env.BSB_AUDIO_R2_PREFIX);
    }
    if (request.method === "GET" && url.pathname === "/api/profile") return session("replica-ok", getProfile);
    if (request.method === "GET" && url.pathname === "/api/push/key") return getPushKey(env);
    if (request.method === "GET" && url.pathname === "/email-preview") return session("replica-ok", emailPreview);
    if (request.method === "GET" && url.pathname === "/kindle-preview") return session("replica-ok", kindlePreview);
    if (request.method === "GET" && url.pathname.startsWith("/r/")) {
      return session("primary", (request, env) => restoreProfile(request, env, url.pathname.slice(3)));
    }

    if (request.method === "POST" && url.pathname === "/api/profile") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", saveProfile);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/positions") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", savePositions);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/progress") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", adjustProgress);
    }

    if (request.method === "PUT" && url.pathname === "/api/profile/preferences") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", savePreferences);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/schedule") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", saveSchedule);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/email") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", saveEmailSettings);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/kindle") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", saveKindleSettings);
    }
    if (request.method === "POST" && url.pathname === "/api/profile/kindle/test") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", sendKindleTest);
    }
    if (request.method === "POST" && url.pathname === "/api/onboarding") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", saveOnboarding);
    }
    if (request.method === "POST" && url.pathname === "/api/push/subscribe") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", subscribePush);
    }
    if (request.method === "POST" && url.pathname === "/api/push/unsubscribe") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", unsubscribePush);
    }
    if (request.method === "POST" && url.pathname === "/api/push/test") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return session("primary", sendPushTest);
    }

    return env.ASSETS.fetch(request);
  },
  async scheduled(controller, env): Promise<void> {
    // Mail and push are separate surfaces reaching the same readers. Neither
    // one failing outright is a reason for the other not to run.
    for (const [surface, deliver] of [
      ["email and Kindle", sendDailyReadings],
      ["push", sendDailyPushes],
    ] as const) {
      try {
        await deliver(env, controller.scheduledTime);
      } catch (error) {
        console.error(`Daily ${surface} delivery failed`, error);
      }
    }
  },
} satisfies ExportedHandler<Env>;
