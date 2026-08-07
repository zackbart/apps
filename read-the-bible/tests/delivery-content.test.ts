import { describe, expect, it } from "vitest";
import { completionEmail, readingEmail, type EmailReading } from "../src/email";
import { kindleDocument } from "../src/kindle";
import { TRANSLATIONS } from "../src/translations";

const readings: EmailReading[] = [
  { listId: 1, listName: "Law", reference: "Genesis 1", verses: [{ verse: 1, text: "In the beginning." }] },
  { listId: 1, listName: "Law", reference: "Genesis 2", verses: [{ verse: 1, text: "Thus the heavens." }] },
];

describe("plan-aware delivery content", () => {
  it("renders a multi-chapter finite day without Horner-specific copy", () => {
    const input = {
      dateLabel: "August 7, 2026",
      planName: "The Bible in a Year",
      planDay: 42,
      totalDays: 365,
      readings,
      translation: TRANSLATIONS.esv,
    };
    const email = readingEmail({
      ...input,
      appUrl: "https://readthebible.nyc/r/reader",
      fontPreference: "crimson-pro",
      contentPreference: "full",
    });
    const kindle = kindleDocument({ ...input, date: "2026-08-07" });

    expect(email.text).toContain("The Bible in a Year · Day 42 of 365");
    expect(email.text).toContain("Genesis 1");
    expect(email.text).toContain("Genesis 2");
    expect(email.html).not.toContain("ten lists");
    expect(kindle.html).toContain("The Bible in a Year · Day 42 of 365");
    expect(kindle.html).toContain('id="reading-1"');
    expect(kindle.html).toContain('id="reading-2"');
    expect(kindle.html).not.toContain("Today’s ten");
  });

  it("builds a completion note that explains the paused state", () => {
    const email = completionEmail("The Gospels in 89 Days", "https://readthebible.nyc/r/reader");
    expect(email.subject).toBe("You finished The Gospels in 89 Days");
    expect(email.text).toContain("paused until you choose another plan");
  });
});
