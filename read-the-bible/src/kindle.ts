import type { EmailReading } from "./email";
import type { TranslationDetails } from "./translations";

type KindleDocumentInput = {
  date: string;
  dateLabel: string;
  readings: EmailReading[];
  translation: TranslationDetails;
};

const escapeHtml = (value: string): string => value
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;");

const slug = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function kindleDocument({ date, dateLabel, readings, translation }: KindleDocumentInput): { filename: string; title: string; html: string } {
  const title = `Read the Bible — ${dateLabel} — ${translation.shortName}`;
  const contents = readings.map((reading) =>
    `<li><a href="#list-${reading.listId}">${String(reading.listId).padStart(2, "0")} · ${escapeHtml(reading.reference)}</a></li>`,
  ).join("\n");
  const chapters = readings.map((reading) => {
    const verses = reading.verses.map((verse) =>
      `<span class="verse"><sup>${verse.verse}</sup> ${escapeHtml(verse.text)}</span>`,
    ).join(" ");
    return `<section id="list-${reading.listId}">
      <p class="list-name">List ${String(reading.listId).padStart(2, "0")} · ${escapeHtml(reading.listName)}</p>
      <h2>${escapeHtml(reading.reference)}</h2>
      <p class="chapter">${verses}</p>
      <p class="back"><a href="#contents">Back to contents</a></p>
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
    body{margin:5%;font-family:serif;line-height:1.55;color:#111;background:#fff}
    h1{font-size:1.5em;margin:0 0 .25em}h2{font-size:1.3em;margin:.2em 0 1em}
    .date,.list-name,.source,.back{color:#555}.date{margin:0 0 3em}.list-name{margin:0}
    nav{page-break-after:always}nav ol{padding-left:1.5em}nav li{margin:.45em 0}
    section{page-break-before:always}.chapter{orphans:3;widows:3}.verse sup{font-size:.7em}.back{margin-top:3em}
    a{color:inherit}
  </style>
</head>
<body>
  <header><h1>Read the Bible</h1><p class="date">${escapeHtml(dateLabel)} · ${escapeHtml(translation.shortName)}</p></header>
  <nav id="contents" aria-label="Contents"><h2>Today’s reading</h2><ol>${contents}</ol></nav>
  <main>${chapters}</main>
  <p class="source">${escapeHtml(translation.name)}. ${escapeHtml(translation.note)}</p>
</body>
</html>`,
  };
}

export function base64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}
