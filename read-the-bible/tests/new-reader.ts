const active = {
  id: "horner", name: "Grant Horner’s Ten Lists", shortName: "Ten Lists", kind: "repeat",
  dailyLoad: "10 chapters", duration: "Never ends", shape: "10 lists, cycling", blurb: "Ten chapters.",
  method: ["Ten lists run side by side."], attribution: "Professor Grant Horner", source: "https://example.test/guide",
  status: "active", startedOn: "2026-08-07", dayPosition: 0, day: 1, totalDays: null,
  tracks: [{ id: "gospels", name: "Gospels", summary: "Matthew through John", kind: "repeat", length: 89 }],
};
export const year = {
  id: "bible-in-a-year", name: "Bible in a Year", shortName: "Bible in a Year", kind: "finite",
  dailyLoad: "Three or four whole chapters each day, in canonical order.", duration: "365 days", shape: "Genesis to Revelation, once", blurb: "Read the whole Bible once in 365 days, from Genesis to Revelation.",
  method: ["Three or four whole chapters each day, in canonical order."], source: null,
  totalDays: 365, tracks: [{ id: "canonical", name: "Bible", summary: "Genesis through Revelation", kind: "finite", length: 365 }],
  state: "new", day: null, completedOn: null,
};
export const catalogActive = { ...active, state: "active", completedOn: null };
delete (catalogActive as Record<string, unknown>).status;
delete (catalogActive as Record<string, unknown>).startedOn;
delete (catalogActive as Record<string, unknown>).dayPosition;

export const profile = () => ({
  email: null, emailsEnabled: false, emailContentPreference: "link", fontPreference: "crimson-pro",
  translationPreference: "bsb", translations: [], kindleAddresses: [], kindleEnabled: false,
  kindleSenderConfirmed: false, kindleSender: null, timeZone: "America/Los_Angeles", deliveryHour: 5,
  plan: active, planRevision: 1, rewindAvailable: 0, lists: [], onboarding: null,
  planStates: [catalogActive, year],
});

export const bootstrap = (switched = false) => {
  const plan = switched ? { ...active, ...year, status: "active", startedOn: "2026-08-07", dayPosition: 0, day: 1 } : active;
  return {
    date: "2026-08-07", dateLabel: "Friday, August 7", rewindAvailable: 0,
    translation: { id: "bsb", name: "Berean Standard Bible", shortName: "BSB", note: "Modern and literal" },
    readings: [{ listId: 1, listName: "Gospels", trackId: "gospels", trackName: "Gospels", position: 0,
      reference: switched ? "Genesis 1" : "Matthew 1", bookCode: switched ? "GEN" : "MAT", chapter: 1,
      verses: [{ verse: 1, text: "The beginning." }], audio: null }],
    plan, planRevision: switched ? 2 : 1,
    profile: { email: null, fontPreference: "crimson-pro", translationPreference: "bsb",
      timeZone: "America/Los_Angeles", deliveryHour: 5, onboarding: null, isNewReader: true },
  };
};
