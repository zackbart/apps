import { readingEmail, type EmailContentPreference, type FontPreference } from "./email";
import { base64Utf8, kindleDocument } from "./kindle";
import { LISTS } from "./plan";
import { TRANSLATIONS, TRANSLATION_IDS, type TranslationPreference } from "./translations";

interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  EMAIL?: {
    send(message: {
      to: string;
      from: string;
      subject: string;
      text: string;
      html: string;
      attachments?: Array<{
        content: string;
        filename: string;
        type: string;
        disposition: "attachment";
      }>;
    }): Promise<{ messageId: string }>;
  };
  EMAIL_FROM?: string;
  KINDLE_EMAIL_FROM?: string;
  APP_URL?: string;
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
  kindle_email: string | null;
  kindle_enabled: number;
  kindle_sender_confirmed: number;
};

type EmailReader = {
  id: string;
  email: string;
  font_preference: FontPreference;
  translation_preference: TranslationPreference;
  email_content_preference: EmailContentPreference;
};

type KindleReader = {
  id: string;
  kindle_email: string;
  translation_preference: TranslationPreference;
};

type Reading = {
  listId: number;
  listName: string;
  listLength: number;
  position: number;
  reference: string;
  verses: VerseRow[];
};

const READER_COOKIE = "ten_lists_reader";
const PACIFIC_TIME_ZONE = "America/Los_Angeles";
const DAILY_DELIVERY_HOUR = 5;
const FONT_PREFERENCES = new Set<FontPreference>(["lexend", "crimson-pro", "lora", "eb-garamond", "cardo"]);
const TRANSLATION_PREFERENCES = new Set<TranslationPreference>(TRANSLATION_IDS);
const EMAIL_CONTENT_PREFERENCES = new Set<EmailContentPreference>(["link", "full"]);

const json = (body: unknown, init: ResponseInit = {}): Response => {
  const headers = new Headers(init.headers);
  headers.set("cache-control", "no-store");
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

const PACIFIC_PARTS = new Intl.DateTimeFormat("en-US", {
  timeZone: PACIFIC_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

const DATE_LABEL = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

const dateParts = (timestamp: number): Record<string, string> => Object.fromEntries(
  PACIFIC_PARTS.formatToParts(new Date(timestamp)).map((part) => [part.type, part.value]),
);

const pacificDate = (timestamp = Date.now()): string => {
  const parts = dateParts(timestamp);
  return `${parts.year}-${parts.month}-${parts.day}`;
};

const pacificHour = (timestamp: number): number => Number(dateParts(timestamp).hour);

const dateLabel = (date: string): string => DATE_LABEL.format(new Date(`${date}T00:00:00Z`));

const daysBetween = (start: string, end: string): number => {
  const parse = (value: string): number => {
    const [year, month, day] = value.split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return Math.max(0, Math.round((parse(end) - parse(start)) / 86_400_000));
};

async function ensureReader(db: D1Database, id: string): Promise<void> {
  const today = pacificDate();
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO readers (id) VALUES (?)").bind(id),
    ...LISTS.map((list) => db.prepare(
      "INSERT OR IGNORE INTO progress (reader_id, list_id, anchor_date) VALUES (?, ?, ?)",
    ).bind(id, list.id, today)),
    db.prepare("UPDATE progress SET anchor_date = ? WHERE reader_id = ? AND anchor_date IS NULL").bind(today, id),
  ]);
}

async function loadProgress(db: D1Database, id: string): Promise<ProgressRow[]> {
  const query = "SELECT list_id, position, anchor_date FROM progress WHERE reader_id = ? ORDER BY list_id";
  let rows = (await db.prepare(query).bind(id).all<ProgressRow>()).results;
  if (rows.length < LISTS.length || rows.some((row) => row.anchor_date === null)) {
    await ensureReader(db, id);
    rows = (await db.prepare(query).bind(id).all<ProgressRow>()).results;
  }
  return rows;
}

async function readingSelections(db: D1Database, id: string, today = pacificDate()): Promise<Omit<Reading, "verses">[]> {
  const progress = await loadProgress(db, id);
  return progress.map((row) => {
    const list = LISTS[row.list_id - 1];
    const elapsed = daysBetween(row.anchor_date ?? today, today);
    const position = (row.position + elapsed) % list.chapters.length;
    const chapter = list.chapters[position];
    return {
      listId: list.id,
      listName: list.name,
      listLength: list.chapters.length,
      position,
      reference: `${chapter.bookName} ${chapter.chapter}`,
    };
  });
}

async function attachVerses(
  db: D1Database,
  selections: Omit<Reading, "verses">[],
  translation: TranslationPreference,
): Promise<Reading[]> {
  const results = await db.batch<VerseRow>(selections.map((reading) => {
    const chapter = LISTS[reading.listId - 1].chapters[reading.position];
    return db.prepare(
      "SELECT verse, text FROM verses WHERE translation = ? AND book_code = ? AND chapter = ? ORDER BY verse",
    ).bind(translation, chapter.bookCode, chapter.chapter);
  }));
  return selections.map((reading, index) => {
    const verses = results[index].results;
    if (verses.length === 0) {
      throw new Error(`Missing ${translation.toUpperCase()} text for ${reading.reference}`);
    }
    return { ...reading, verses };
  });
}

async function readingsForReader(
  db: D1Database,
  id: string,
  today = pacificDate(),
  translation: TranslationPreference = "bsb",
): Promise<Reading[]> {
  return attachVerses(db, await readingSelections(db, id, today), translation);
}

async function readerRow(db: D1Database, id: string): Promise<ReaderProfile | null> {
  return db.prepare(
    `SELECT id, email, emails_enabled, font_preference, translation_preference,
            kindle_email, kindle_enabled, kindle_sender_confirmed, email_content_preference
     FROM readers WHERE id = ?`,
  ).bind(id).first<ReaderProfile>();
}

async function getReadings(request: Request, env: Env): Promise<Response> {
  const reader = readerId(request);
  const today = pacificDate();
  const profile = await readerRow(env.DB, reader.id);
  const translation = profile?.translation_preference ?? "bsb";
  const readings = await readingsForReader(env.DB, reader.id, today, translation);
  return json({ date: today, dateLabel: dateLabel(today), translation: TRANSLATIONS[translation], readings }, {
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

const kindleSender = (env: Env): string | null => env.KINDLE_EMAIL_FROM ?? env.EMAIL_FROM ?? null;

function profilePayload(
  env: Env,
  profile: ReaderProfile | null,
  selections: Omit<Reading, "verses">[],
  today: string,
): Record<string, unknown> {
  return {
    email: profile?.email ?? null,
    emailsEnabled: profile?.emails_enabled === 1,
    emailContentPreference: profile?.email_content_preference ?? "link",
    fontPreference: profile?.font_preference ?? "lexend",
    translationPreference: profile?.translation_preference ?? "bsb",
    kindleEmail: profile?.kindle_email ?? null,
    kindleEnabled: profile?.kindle_enabled === 1,
    kindleSenderConfirmed: profile?.kindle_sender_confirmed === 1,
    kindleSender: kindleSender(env),
    translations: TRANSLATION_IDS.map((translation) => TRANSLATIONS[translation]),
    date: today,
    lists: LISTS.map((list, index) => ({
      id: list.id,
      name: list.name,
      position: selections[index].position,
      options: list.chapters.map((chapter, position) => ({
        position,
        reference: `${chapter.bookName} ${chapter.chapter}`,
      })),
    })),
  };
}

async function getProfile(request: Request, env: Env): Promise<Response> {
  const reader = readerId(request);
  const today = pacificDate();
  const selections = await readingSelections(env.DB, reader.id, today);
  const profile = await readerRow(env.DB, reader.id);
  return json(profilePayload(env, profile, selections, today), {
    headers: { "set-cookie": cookieHeader(reader.id, request) },
  });
}

async function getBootstrap(request: Request, env: Env): Promise<Response> {
  const reader = readerId(request);
  const today = pacificDate();
  const selections = await readingSelections(env.DB, reader.id, today);
  const profile = await readerRow(env.DB, reader.id);
  const translation = profile?.translation_preference ?? "bsb";
  const readings = await attachVerses(env.DB, selections, translation);
  return json({
    date: today,
    dateLabel: dateLabel(today),
    translation: TRANSLATIONS[translation],
    readings,
    profile: profilePayload(env, profile, selections, today),
  }, { headers: { "set-cookie": cookieHeader(reader.id, request) } });
}

async function saveProfile(request: Request, env: Env): Promise<Response> {
  let payload: { email?: unknown };
  try {
    payload = await request.json<{ email?: unknown }>();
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
    await env.DB.prepare("UPDATE readers SET email = ?, emails_enabled = 1 WHERE id = ?").bind(email, current.id).run();
  }

  return json({ ok: true, existing: Boolean(existing) }, {
    headers: { "set-cookie": cookieHeader(targetId, request) },
  });
}

async function savePositions(request: Request, env: Env): Promise<Response> {
  let payload: { positions?: unknown };
  try {
    payload = await request.json<{ positions?: unknown }>();
  } catch {
    return json({ error: "The rotation could not be read." }, { status: 400 });
  }
  if (!Array.isArray(payload.positions) || payload.positions.length !== LISTS.length) {
    return json({ error: "Choose one chapter for every list." }, { status: 400 });
  }
  const positions = payload.positions.map(Number);
  const valid = positions.every((position, index) =>
    Number.isInteger(position) && position >= 0 && position < LISTS[index].chapters.length,
  );
  if (!valid) return json({ error: "One or more chapter selections are invalid." }, { status: 400 });

  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  const today = pacificDate();
  await env.DB.batch(positions.map((position, index) => env.DB.prepare(
    "UPDATE progress SET position = ?, anchor_date = ?, updated_at = CURRENT_TIMESTAMP WHERE reader_id = ? AND list_id = ?",
  ).bind(position, today, reader.id, LISTS[index].id)));
  return json({ ok: true, date: today });
}

async function savePreferences(request: Request, env: Env): Promise<Response> {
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

async function saveEmailSettings(request: Request, env: Env): Promise<Response> {
  let payload: { enabled?: unknown; contentPreference?: unknown };
  try {
    payload = await request.json<{ enabled?: unknown; contentPreference?: unknown }>();
  } catch {
    return json({ error: "The daily email settings could not be read." }, { status: 400 });
  }
  if (typeof payload.enabled !== "boolean") {
    return json({ error: "Choose whether the daily email is on." }, { status: 400 });
  }
  if (typeof payload.contentPreference !== "string" || !EMAIL_CONTENT_PREFERENCES.has(payload.contentPreference as EmailContentPreference)) {
    return json({ error: "Choose a daily email format." }, { status: 400 });
  }
  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  const profile = await env.DB.prepare("SELECT email FROM readers WHERE id = ?").bind(reader.id).first<{ email: string | null }>();
  if (!profile?.email) return json({ error: "Create or load a profile before enabling daily email." }, { status: 400 });
  await env.DB.prepare(
    "UPDATE readers SET emails_enabled = ?, email_content_preference = ? WHERE id = ?",
  ).bind(Number(payload.enabled), payload.contentPreference, reader.id).run();
  return json({ ok: true, emailsEnabled: payload.enabled, emailContentPreference: payload.contentPreference });
}

async function saveKindleSettings(request: Request, env: Env): Promise<Response> {
  let payload: { kindleEmail?: unknown; enabled?: unknown; senderConfirmed?: unknown };
  try {
    payload = await request.json<{ kindleEmail?: unknown; enabled?: unknown; senderConfirmed?: unknown }>();
  } catch {
    return json({ error: "The Kindle settings could not be read." }, { status: 400 });
  }
  if (typeof payload.enabled !== "boolean" || typeof payload.senderConfirmed !== "boolean") {
    return json({ error: "Choose whether Kindle delivery is on and confirm the approved sender." }, { status: 400 });
  }
  const email = payload.kindleEmail === "" || payload.kindleEmail == null ? null : normalizeKindleEmail(payload.kindleEmail);
  if (payload.kindleEmail && !email) {
    return json({ error: "Enter an address ending in @kindle.com." }, { status: 400 });
  }
  if (payload.enabled && (!email || !payload.senderConfirmed)) {
    return json({ error: "Add your Kindle address and approve the sender before turning delivery on." }, { status: 400 });
  }

  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  await env.DB.prepare(
    `UPDATE readers SET kindle_email = ?, kindle_enabled = ?, kindle_sender_confirmed = ? WHERE id = ?`,
  ).bind(email, Number(payload.enabled), Number(payload.senderConfirmed), reader.id).run();
  return json({ ok: true, kindleEmail: email, kindleEnabled: payload.enabled });
}

const sameOrigin = (request: Request): boolean => {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
};

async function emailPreview(request: Request, env: Env): Promise<Response> {
  const reader = readerId(request);
  const profile = await readerRow(env.DB, reader.id);
  const today = pacificDate();
  const translation = profile?.translation_preference ?? "bsb";
  const baseUrl = (env.APP_URL ?? new URL(request.url).origin).replace(/\/$/, "");
  const content = readingEmail({
    dateLabel: dateLabel(today),
    readings: await readingsForReader(env.DB, reader.id, today, translation),
    appUrl: `${baseUrl}/r/${reader.id}`,
    fontPreference: profile?.font_preference ?? "lexend",
    translation: TRANSLATIONS[translation],
    contentPreference: profile?.email_content_preference ?? "link",
  });
  return new Response(content.html, { headers: { "content-type": "text/html; charset=utf-8" } });
}

async function kindleContent(request: Request, env: Env): Promise<ReturnType<typeof kindleDocument>> {
  const reader = readerId(request);
  const profile = await readerRow(env.DB, reader.id);
  const today = pacificDate();
  const translation = profile?.translation_preference ?? "bsb";
  return kindleDocument({
    date: today,
    dateLabel: dateLabel(today),
    readings: await readingsForReader(env.DB, reader.id, today, translation),
    translation: TRANSLATIONS[translation],
  });
}

async function kindlePreview(request: Request, env: Env): Promise<Response> {
  const content = await kindleContent(request, env);
  return new Response(content.html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-disposition": `inline; filename="${content.filename}"`,
    },
  });
}

async function sendKindleDocument(env: Env, to: string, content: ReturnType<typeof kindleDocument>): Promise<void> {
  const from = kindleSender(env);
  if (!env.EMAIL || !from) throw new Error("Kindle email delivery is not configured.");
  await env.EMAIL.send({
    to,
    from,
    subject: content.title,
    text: `Your Ten Lists reading for ${content.title.replace("Ten Lists — ", "")} is attached.`,
    html: `<p>Your Ten Lists reading is attached as a Kindle document.</p>`,
    attachments: [{
      content: base64Utf8(content.html),
      filename: content.filename,
      type: "text/html; charset=utf-8",
      disposition: "attachment",
    }],
  });
}

async function sendKindleTest(request: Request, env: Env): Promise<Response> {
  const reader = readerId(request);
  await ensureReader(env.DB, reader.id);
  const profile = await env.DB.prepare(
    `SELECT kindle_email, kindle_sender_confirmed FROM readers WHERE id = ?`,
  ).bind(reader.id).first<{ kindle_email: string | null; kindle_sender_confirmed: number }>();
  if (!profile?.kindle_email || profile.kindle_sender_confirmed !== 1) {
    return json({ error: "Save your Kindle address and confirm the approved sender first." }, { status: 400 });
  }
  if (!env.EMAIL || !kindleSender(env)) {
    return json({ error: "Kindle sending is not configured on this Worker yet." }, { status: 503 });
  }
  try {
    await sendKindleDocument(env, profile.kindle_email, await kindleContent(request, env));
    return json({ ok: true });
  } catch (error) {
    console.error(`Kindle test failed for reader ${reader.id}`, error);
    return json({ error: "The test document could not be sent." }, { status: 502 });
  }
}

const DELIVERY_BATCH = 100;

// Fetch due readers in batches, skipping ones already attempted this run so a
// send failure cannot re-select the same rows and loop forever.
async function forEachDueReader<T extends { id: string }>(
  db: D1Database,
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

async function sendDailyReadings(env: Env, scheduledTime: number): Promise<void> {
  // Any hour from 5:00 Pacific onward retries readers still due today, so one
  // failed invocation no longer skips the whole day.
  if (pacificHour(scheduledTime) < DAILY_DELIVERY_HOUR) return;
  if (!env.EMAIL) {
    console.log("Daily delivery skipped: EMAIL is not configured.");
    return;
  }
  const today = pacificDate(scheduledTime);
  const appUrl = env.APP_URL && !env.APP_URL.includes("localhost")
    ? env.APP_URL.replace(/\/$/, "")
    : null;

  if (env.EMAIL_FROM && appUrl) {
    await forEachDueReader<EmailReader>(env.DB, `
      SELECT id, email, font_preference, translation_preference, email_content_preference FROM readers
      WHERE email IS NOT NULL AND emails_enabled = 1
        AND (last_emailed_on IS NULL OR last_emailed_on < ?)
      ORDER BY last_emailed_on LIMIT ${DELIVERY_BATCH}`, today, async (reader) => {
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
  await forEachDueReader<KindleReader>(env.DB, `
    SELECT id, kindle_email, translation_preference FROM readers
    WHERE kindle_email IS NOT NULL AND kindle_enabled = 1 AND kindle_sender_confirmed = 1
      AND (last_kindle_emailed_on IS NULL OR last_kindle_emailed_on < ?)
    ORDER BY last_kindle_emailed_on LIMIT ${DELIVERY_BATCH}`, today, async (reader) => {
    const content = kindleDocument({
      date: today,
      dateLabel: dateLabel(today),
      readings: await readingsForReader(env.DB, reader.id, today, reader.translation_preference),
      translation: TRANSLATIONS[reader.translation_preference],
    });
    await sendKindleDocument(env, reader.kindle_email, content);
    await env.DB.prepare("UPDATE readers SET last_kindle_emailed_on = ? WHERE id = ?").bind(today, reader.id).run();
  });
}

async function restoreProfile(request: Request, env: Env, id: string): Promise<Response> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Profile link not found.", { status: 404 });
  const profile = await env.DB.prepare(
    "SELECT id FROM readers WHERE id = ? AND email IS NOT NULL",
  ).bind(id).first<{ id: string }>();
  if (!profile) return new Response("Profile link not found.", { status: 404 });
  const location = new URL("/", request.url).toString();
  return new Response(null, {
    status: 302,
    headers: { location, "set-cookie": cookieHeader(id, request), "cache-control": "no-store" },
  });
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") return json({ name: "brs", status: "ok" });
    if (request.method === "GET" && url.pathname === "/api/bootstrap") return getBootstrap(request, env);
    if (request.method === "GET" && url.pathname === "/api/readings") return getReadings(request, env);
    if (request.method === "GET" && url.pathname === "/api/profile") return getProfile(request, env);
    if (request.method === "GET" && url.pathname === "/email-preview") return emailPreview(request, env);
    if (request.method === "GET" && url.pathname === "/kindle-preview") return kindlePreview(request, env);
    if (request.method === "GET" && url.pathname.startsWith("/r/")) return restoreProfile(request, env, url.pathname.slice(3));

    if (request.method === "POST" && url.pathname === "/api/profile") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return saveProfile(request, env);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/positions") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return savePositions(request, env);
    }

    if (request.method === "PUT" && url.pathname === "/api/profile/preferences") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return savePreferences(request, env);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/email") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return saveEmailSettings(request, env);
    }
    if (request.method === "PUT" && url.pathname === "/api/profile/kindle") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return saveKindleSettings(request, env);
    }
    if (request.method === "POST" && url.pathname === "/api/profile/kindle/test") {
      if (!sameOrigin(request)) return json({ error: "Cross-origin request rejected" }, { status: 403 });
      return sendKindleTest(request, env);
    }

    return env.ASSETS.fetch(request);
  },
  async scheduled(controller, env): Promise<void> {
    await sendDailyReadings(env, controller.scheduledTime);
  },
} satisfies ExportedHandler<Env>;
