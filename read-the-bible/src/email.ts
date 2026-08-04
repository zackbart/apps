import type { TranslationDetails } from "./translations";

type EmailVerse = {
  verse: number;
  text: string;
};

export type EmailReading = {
  listId: number;
  listName: string;
  reference: string;
  verses: EmailVerse[];
};

type EmailContent = {
  dateLabel: string;
  readings: EmailReading[];
  appUrl: string;
  fontPreference: FontPreference;
  translation: TranslationDetails;
  contentPreference: EmailContentPreference;
};

export type FontPreference = "lexend" | "crimson-pro" | "lora" | "eb-garamond" | "cardo";
export type EmailContentPreference = "link" | "full";

const EMAIL_FONTS: Record<FontPreference, string> = {
  lexend: "'Lexend','Helvetica Neue',Arial,sans-serif",
  "crimson-pro": "'Crimson Pro',Georgia,serif",
  lora: "'Lora',Georgia,serif",
  "eb-garamond": "'EB Garamond',Garamond,Georgia,serif",
  cardo: "'Cardo',Georgia,serif",
};

const escapeHtml = (value: string): string => value
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;");

export function readingEmail({ dateLabel, readings, appUrl, fontPreference, translation, contentPreference }: EmailContent): { subject: string; text: string; html: string } {
  const fontFamily = EMAIL_FONTS[fontPreference];
  const references = readings.map((reading) =>
    `${String(reading.listId).padStart(2, "0")}  ${reading.reference}`,
  ).join("\n");
  const fullText = readings.map((reading) => {
    const verses = reading.verses.map((verse) => `${verse.verse} ${verse.text}`).join(" ");
    return `${String(reading.listId).padStart(2, "0")}  ${reading.listName}\n${reading.reference} · ${translation.shortName}\n\n${verses}`;
  }).join("\n\n---\n\n");

  const linkedRows = readings.map((reading) => `<tr>
    <td style="width:44px;padding:18px 0;border-bottom:1px solid #cccccc;vertical-align:top;font-variant-numeric:tabular-nums;">${String(reading.listId).padStart(2, "0")}</td>
    <td style="padding:18px 0;border-bottom:1px solid #cccccc;vertical-align:top;">${escapeHtml(reading.reference)}</td>
  </tr>`).join("");

  const chapters = readings.map((reading) => {
    const verses = reading.verses.map((verse) =>
      `<span><span style="color:#777777;font-size:12px;vertical-align:.18em;margin-right:4px;">${verse.verse}</span>${escapeHtml(verse.text)}</span>`,
    ).join(" ");
    return `<table class="chapter" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:48px;border-collapse:collapse;border-top:1px solid #cccccc;">
      <tr>
        <td style="width:33%;padding-top:18px;vertical-align:top;color:#555555;">${String(reading.listId).padStart(2, "0")} · ${escapeHtml(reading.listName)}</td>
        <td style="padding-top:18px;vertical-align:top;">
          <div style="margin-bottom:24px;font-weight:600;">${escapeHtml(reading.reference)} <span style="color:#777777;font-size:12px;font-weight:400;">${escapeHtml(translation.shortName)}</span></div>
          <div>${verses}</div>
        </td>
      </tr>
    </table>`;
  }).join("");

  const body = contentPreference === "full"
    ? `${chapters}<p style="margin:48px 0 0;"><a href="${escapeHtml(appUrl)}" style="color:#000000;text-decoration:underline;text-decoration-thickness:1.5px;text-underline-offset:.22em;">Continue on the site</a></p>`
    : `<table class="ledger" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:48px;border-collapse:collapse;">${linkedRows}</table>
      <p style="margin:48px 0 0;"><a href="${escapeHtml(appUrl)}" style="display:inline-block;padding:12px 24px;background:#000000;color:#ffffff;text-decoration:none;text-transform:uppercase;letter-spacing:.04em;">Open today’s reading</a></p>`;

  return {
    subject: `Ten Lists — ${dateLabel} · ${translation.shortName}`,
    text: contentPreference === "full"
      ? `TEN LISTS\n${dateLabel.toUpperCase()} · ${translation.shortName}\n\n${fullText}\n\nContinue on the site: ${appUrl}`
      : `TEN LISTS\n${dateLabel.toUpperCase()} · ${translation.shortName}\n\nYour readings\n\n${references}\n\nOpen today's complete reading: ${appUrl}`,
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Ten Lists — ${escapeHtml(dateLabel)} · ${escapeHtml(translation.shortName)}</title>
  <style>@media(max-width:560px){.shell{padding:16px!important}.intro td,.chapter td{display:block!important;width:100%!important;padding-left:0!important}.chapter td:first-child{padding-bottom:12px!important}.ledger td:nth-child(2){display:none!important}}</style>
</head>
<body style="margin:0;background:#ffffff;color:#000000;font-family:${fontFamily};font-size:16px;line-height:1.5;">
  <div class="shell" style="max-width:680px;margin:0 auto;padding:24px 24px 96px;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">
      <tr>
        <td style="font-weight:500;vertical-align:top;">Ten Lists</td>
        <td style="padding-bottom:12px;border-bottom:1px solid #cccccc;text-align:right;text-transform:uppercase;letter-spacing:.04em;vertical-align:top;">${escapeHtml(dateLabel)} · ${escapeHtml(translation.shortName)}</td>
      </tr>
    </table>
    <table class="intro" role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-top:72px;border-collapse:collapse;">
      <tr>
        <td style="width:33%;vertical-align:top;text-transform:uppercase;letter-spacing:.04em;">Today</td>
        <td style="vertical-align:top;">${contentPreference === "full" ? "Your complete reading is below." : "One chapter from each list. Open today’s reading in your saved translation and font."}</td>
      </tr>
    </table>
    ${body}
    <p style="margin:48px 0 0;color:#555555;font-size:13px;">${escapeHtml(translation.name)}. ${escapeHtml(translation.note)}</p>
  </div>
</body>
</html>`,
  };
}
