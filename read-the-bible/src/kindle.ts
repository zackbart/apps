import type { EmailReading } from "./email";
import type { TranslationDetails } from "./translations";

type KindleDocumentInput = {
  date: string;
  dateLabel: string;
  readings: EmailReading[];
  translation: TranslationDetails;
  planName: string;
  planDay: number;
  totalDays: number | null;
};

const escapeHtml = (value: string): string => value
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;");

const slug = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function kindleDocument({ date, dateLabel, readings, translation, planName, planDay, totalDays }: KindleDocumentInput): { filename: string; title: string; html: string } {
  const title = `Read the Bible — ${dateLabel} — ${translation.shortName}`;
  const contents = readings.map((reading, index) =>
    `<li><a href="#reading-${index + 1}">${escapeHtml(reading.reference)}</a> <span class="muted">${escapeHtml(reading.listName)}</span></li>`,
  ).join("\n");
  const chapters = readings.map((reading, index) => {
    const verses = reading.verses.map((verse) =>
      `<span class="verse"><sup>${verse.verse}</sup> ${escapeHtml(verse.text)}</span>`,
    ).join(" ");
    return `<section id="reading-${index + 1}">
      <p class="muted">${escapeHtml(reading.listName)}</p>
      <h2>${escapeHtml(reading.reference)}</h2>
      <p class="muted">Chapter ${index + 1} of ${readings.length} · ${escapeHtml(reading.editionName ?? translation.shortName)}</p>
      <p class="chapter">${verses}</p>
      <p class="back"><a href="#contents">Back to today’s reading</a></p>
    </section>`;
  }).join("\n");

  return {
    filename: `read-the-bible-${date}-${slug(translation.shortName)}.html`,
    title,
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <style>
    /* Deliberately almost nothing. Typeface, size, line spacing and margins
       belong to the e-reader and the reader's own settings there; overriding
       them is worse than plain. All that is set here is structure: what is a
       heading, what is apparatus, and where the pages break. */
    body{margin:5%}
    h1{font-size:1.5em;margin:0 0 .2em}
    h2{font-size:1.3em;margin:.15em 0 .15em}
    .muted{color:#575757;margin:0}
    .date{margin:0 0 3em}
    nav{page-break-after:always}nav ol{padding-left:1.5em}nav li{margin:.5em 0}
    section{page-break-before:always}
    .chapter{margin-top:1.4em;orphans:3;widows:3}
    .verse sup{font-size:.7em;color:#575757}
    .back{margin-top:3em}
    .source{margin-top:2em;color:#575757}
    a{color:inherit}
  </style>
</head>
<body>
  <header><h1>Read the Bible</h1><p class="date muted">${escapeHtml(dateLabel)} · ${escapeHtml(translation.shortName)}<br>${escapeHtml(planName)} · Day ${planDay}${totalDays === null ? "" : ` of ${totalDays}`}</p></header>
  <nav id="contents" aria-label="Contents"><h2>Today’s reading</h2><ol>${contents}</ol></nav>
  <main>${chapters}</main>
  <p class="source">${escapeHtml(translation.name)}. ${escapeHtml(translation.note)}</p>
</body>
</html>`,
  };
}
