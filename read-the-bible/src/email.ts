import type { TranslationDetails } from "./translations";

type EmailVerse = {
  verse: number;
  text: string;
};

export type EmailReading = {
  listId: number;
  listName: string;
  reference: string;
  editionName?: string;
  verses: EmailVerse[];
};

type EmailContent = {
  dateLabel: string;
  planName: string;
  planDay: number;
  totalDays: number | null;
  readings: EmailReading[];
  appUrl: string;
  fontPreference: FontPreference;
  translation: TranslationDetails;
  contentPreference: EmailContentPreference;
};

export type FontPreference = "lexend" | "crimson-pro" | "lora" | "eb-garamond" | "cardo";
export type EmailContentPreference = "link" | "full";

// The email keeps the app's two voices: the interface is always the UI sans,
// only the Scripture takes the reader's face. Email clients load no webfonts,
// so each stack has to survive on its fallbacks alone.
const UI_FONT = "'Lexend','Helvetica Neue',Arial,sans-serif";

// Mirrors --reading-base in global.css: each family sets its own size so the
// five land on one optical size.
const EMAIL_READING: Record<FontPreference, { family: string; size: number }> = {
  lexend: { family: UI_FONT, size: 17 },
  "crimson-pro": { family: "'Crimson Pro',Georgia,serif", size: 19 },
  lora: { family: "'Lora',Georgia,serif", size: 17 },
  "eb-garamond": { family: "'EB Garamond',Garamond,Georgia,serif", size: 19 },
  cardo: { family: "'Cardo',Georgia,serif", size: 19 },
};

// The surface tokens, flattened. An email cannot carry custom properties or
// follow a system preference, so it is always paper.
const INK = "#000000";
const MUTED = "#575757";
const FAINT = "#8b8b8b";
const RULE = "#e3e3e3";

const CAPTION = `font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:${FAINT};`;

const escapeHtml = (value: string): string => value
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;");

const pad = (value: number): string => String(value).padStart(2, "0");

export function readingEmail({ dateLabel, planName, planDay, totalDays, readings, appUrl, fontPreference, translation, contentPreference }: EmailContent): { subject: string; text: string; html: string } {
  const full = contentPreference === "full";
  const readingFace = EMAIL_READING[fontPreference];
  const readingStyle = `font-family:${readingFace.family};font-size:${readingFace.size}px;line-height:31px;`;

  const dayContext = `Day ${planDay}${totalDays === null ? "" : ` of ${totalDays}`}`;
  const references = readings.map((reading) => `${reading.listName}  ${reading.reference}`).join("\n");
  const fullText = readings.map((reading) => {
    const verses = reading.verses.map((verse) => `${verse.verse} ${verse.text}`).join(" ");
    return `${reading.listName}\n${reading.reference} · ${reading.editionName ?? translation.shortName}\n\n${verses}`;
  }).join("\n\n---\n\n");

  // The day's ten, as the grouped rows the app is made of. Radius needs
  // border-collapse:separate, and Outlook will square the corners — the rows
  // and their hairlines are what carry the shape, so that degrades quietly.
  const rows = readings.map((reading, index) => {
    const divider = index === 0 ? "" : `border-top:1px solid ${RULE};`;
    return `<tr>
      <td class="cell" style="${divider}width:44px;padding:14px 0 14px 16px;vertical-align:top;color:${FAINT};font-size:12px;font-variant-numeric:tabular-nums;">${pad(index + 1)}</td>
      <td class="cell" style="${divider}padding:14px 16px 14px 0;vertical-align:top;font-size:15px;">${escapeHtml(reading.reference)}<div style="color:${FAINT};font-size:12px;line-height:17px;">${escapeHtml(reading.listName)}</div></td>
    </tr>`;
  }).join("");

  const chapters = readings.map((reading, index) => {
    const verses = reading.verses.map((verse) =>
      `<span><span style="font-family:${UI_FONT};color:${FAINT};font-size:11px;vertical-align:.16em;margin-right:4px;">${verse.verse}</span>${escapeHtml(verse.text)}</span>`,
    ).join(" ");
    return `<div style="margin-top:${index === 0 ? 34 : 44}px;${index === 0 ? "" : `padding-top:34px;border-top:1px solid ${RULE};`}">
      <div style="${CAPTION}">${escapeHtml(reading.listName)}</div>
      <div style="margin:8px 0 4px;font-size:22px;font-weight:600;letter-spacing:-.02em;">${escapeHtml(reading.reference)}</div>
      <div style="margin-bottom:22px;color:${FAINT};font-size:13px;">Chapter ${index + 1} of ${readings.length} · ${escapeHtml(reading.editionName ?? translation.name)}</div>
      <div style="${readingStyle}">${verses}</div>
    </div>`;
  }).join("");

  // A pill, filled ink, 44px — the app's action. Outlook squares it.
  const action = (label: string): string =>
    `<a href="${escapeHtml(appUrl)}" style="display:inline-block;padding:13px 22px;border-radius:22px;background:${INK};color:#ffffff;font-size:14px;text-decoration:none;">${label}</a>`;

  const body = full
    ? `${chapters}
      <div style="margin-top:44px;padding-top:26px;border-top:1px solid ${RULE};">${action("Open it on the site")}</div>`
    : `<table class="group" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:30px;border:1px solid ${RULE};border-radius:16px;border-collapse:separate;border-spacing:0;">${rows}</table>
      <div style="margin-top:26px;">${action("Open today’s reading")}</div>`;

  return {
    subject: `Read the Bible — ${dateLabel} · ${translation.shortName}`,
    text: full
      ? `READ THE BIBLE\n${dateLabel.toUpperCase()} · ${translation.shortName}\n${planName} · ${dayContext}\n\n${fullText}\n\nOpen it on the site: ${appUrl}`
      : `READ THE BIBLE\n${dateLabel.toUpperCase()} · ${translation.shortName}\n${planName} · ${dayContext}\n\nToday's reading\n\n${references}\n\nOpen today's reading: ${appUrl}`,
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>Read the Bible — ${escapeHtml(dateLabel)} · ${escapeHtml(translation.shortName)}</title>
  <style>@media(max-width:560px){.shell{padding:16px 16px 48px!important}.title{font-size:23px!important}.cell{padding-left:14px!important;padding-right:14px!important}}</style>
</head>
<body style="margin:0;background:#ffffff;color:${INK};font-family:${UI_FONT};font-size:15px;line-height:24px;">
  <div class="shell" style="max-width:600px;margin:0 auto;padding:22px 24px 56px;">

    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
      <tr>
        <td style="padding-bottom:14px;border-bottom:1px solid ${RULE};font-size:15px;font-weight:600;letter-spacing:-.015em;vertical-align:bottom;">Read the Bible</td>
        <td style="padding-bottom:14px;border-bottom:1px solid ${RULE};text-align:right;vertical-align:bottom;${CAPTION}">${escapeHtml(dateLabel)}</td>
      </tr>
    </table>

    <div style="margin-top:30px;${CAPTION}">${escapeHtml(planName)} · ${dayContext}</div>
    <div class="title" style="margin:14px 0 8px;font-size:26px;font-weight:600;line-height:1.2;letter-spacing:-.025em;">${full ? "Today’s reading, in full." : "Today’s reading is ready."}</div>
    <div style="color:${MUTED};">${readings.length} ${readings.length === 1 ? "chapter" : "chapters"}${full ? ", all of it below" : ""}. The next reading begins at midnight where you are.</div>

    ${body}

    <div style="margin-top:44px;padding-top:20px;border-top:1px solid ${RULE};color:${FAINT};font-size:12px;line-height:19px;">
      ${escapeHtml(translation.name)}. ${escapeHtml(translation.note)}<br>
      Change your translation, delivery time, or typeface in <a href="${escapeHtml(appUrl)}?to=/preferences" style="color:${MUTED};">Preferences</a>.
    </div>
  </div>
</body>
</html>`,
  };
}

export function completionEmail(planName: string, appUrl: string): { subject: string; text: string; html: string } {
  const subject = `You finished ${planName}`;
  return {
    subject,
    text: `READ THE BIBLE\n\nYou finished ${planName}.\n\nYour daily reading is paused until you choose another plan.\n\nChoose a plan: ${appUrl}`,
    html: `<!doctype html><html lang="en"><body style="margin:0;background:#fff;color:${INK};font-family:${UI_FONT};"><div style="max-width:600px;margin:0 auto;padding:32px 24px 56px"><div style="${CAPTION}">Plan complete</div><h1 style="font-size:28px;line-height:1.2">You finished ${escapeHtml(planName)}.</h1><p style="color:${MUTED};line-height:24px">Your daily reading is paused until you choose another plan.</p><p style="margin-top:28px"><a href="${escapeHtml(appUrl)}" style="display:inline-block;padding:13px 22px;border-radius:22px;background:${INK};color:#fff;text-decoration:none">Choose a plan</a></p></div></body></html>`,
  };
}
