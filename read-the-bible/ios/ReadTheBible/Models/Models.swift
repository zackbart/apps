import Foundation

struct Verse: Codable, Equatable {
    let verse: Int
    let text: String
}

struct AudioChapter: Codable, Equatable {
    let url: String
    let assetUrl: String?
    let translation: String
    let translationName: String
    let reader: String?
}

struct Reading: Codable, Equatable {
    let listId: FlexibleID
    let listName: String
    let listLength: Int?
    let planId: String?
    let trackId: String?
    let trackName: String?
    let position: Int?
    let reference: String
    let bookCode: String
    let chapter: Int
    let verses: [Verse]
    let audio: AudioChapter?
}

enum FlexibleID: Codable, Equatable {
    case integer(Int)
    case string(String)

    init(from decoder: Decoder) throws {
        let value = try decoder.singleValueContainer()
        if let int = try? value.decode(Int.self) { self = .integer(int) }
        else { self = .string(try value.decode(String.self)) }
    }

    func encode(to encoder: Encoder) throws {
        var value = encoder.singleValueContainer()
        switch self { case .integer(let int): try value.encode(int); case .string(let string): try value.encode(string) }
    }
}

struct Translation: Codable, Equatable {
    let id: String
    let shortName: String
    let name: String
    let note: String
    let href: String
}

struct PlanControls: Codable, Equatable {
    let shiftDays: Bool
    let startingPositions: Bool
    let restart: Bool
    let checklist: Bool?
}

struct ChecklistReadingKey: Codable, Equatable {
    let trackId: String
    let position: Int
    let bookCode: String
    let chapter: Int
}

struct ChecklistState: Codable, Equatable {
    let pacing: String
    let set: Int
    let checked: [ChecklistReadingKey]
    let canAdvance: Bool
}

struct PendingChecklistCheck: Codable, Equatable {
    let planId: String
    let set: Int
    let key: ChecklistReadingKey
    let checked: Bool
    let reference: String
}

struct PlanTrack: Codable, Equatable {
    let id: String
    let name: String
    let summary: String
    let kind: String
    let length: Int
}

struct ActivePlan: Codable, Equatable {
    let id: String
    let name: String
    let shortName: String
    let kind: String
    let dailyLoad: String
    let duration: String
    let shape: String
    let blurb: String
    let method: [String]
    let attribution: String?
    let source: String?
    let pacing: String?
    let status: String
    let startedOn: String
    let dayPosition: Int
    let day: Int
    let totalDays: Int?
    let controls: PlanControls?
    let tracks: [PlanTrack]
    let isFinalDay: Bool?
}

struct PlanStats: Codable, Equatable {
    let days: Int
    let chapters: Int
    let uniqueBooks: Int
}

struct CatalogPlan: Codable, Equatable {
    let id: String
    let name: String
    let shortName: String
    let kind: String
    let dailyLoad: String
    let duration: String
    let shape: String
    let blurb: String
    let method: [String]
    let attribution: String?
    let source: String?
    let totalDays: Int?
    let controls: PlanControls?
    let tracks: [PlanTrack]
    let state: String
    let day: Int?
    let completedOn: String?
}

struct FinishedPlan: Codable, Equatable {
    let id: String
    let name: String
    let shortName: String
    let kind: String
    let dailyLoad: String
    let duration: String
    let shape: String
    let blurb: String
    let method: [String]
    let attribution: String?
    let source: String?
    let totalDays: Int?
    let controls: PlanControls?
    let tracks: [PlanTrack]
    let state: String?
    let day: Int?
    let completedOn: String
    let stats: PlanStats
}

struct DeliveryState: Codable, Equatable {
    let email: Bool
    let kindle: Bool
    let push: Bool
    let hour: Int
    let timeZone: String
}

struct BootstrapProfile: Codable, Equatable {
    let email: String?
    let fontPreference: ReadingFont
    let translationPreference: String
    let timeZone: String
    let deliveryHour: Int
    let onboarding: String?
    let isNewReader: Bool
}

/// What the server hands each client for product analytics. `id` is a
/// one-way derivation of the reader id — the same on the web and here, so a
/// reader who uses both is one person — and never the cookie itself.
struct AnalyticsConfig: Codable, Equatable {
    let id: String
    let key: String?
    let environment: String
}

struct ReadingsPayload: Codable, Equatable {
    let date: String
    let dateLabel: String
    let rewindAvailable: Int
    let translation: Translation
    let readings: [Reading]
    let plan: ActivePlan?
    let checklist: ChecklistState?
    let planRevision: Int
    let planStates: [CatalogPlan]?
    let history: [CatalogPlan]?
    let finale: FinishedPlan?
    let delivery: DeliveryState?
}

struct Bootstrap: Codable, Equatable {
    let date: String
    let dateLabel: String
    let rewindAvailable: Int
    let translation: Translation
    let readings: [Reading]
    let plan: ActivePlan?
    let checklist: ChecklistState?
    let planRevision: Int
    let planStates: [CatalogPlan]?
    let history: [CatalogPlan]?
    let finale: FinishedPlan?
    let delivery: DeliveryState?
    let profile: BootstrapProfile
    var analytics: AnalyticsConfig? = nil

    var readingsPayload: ReadingsPayload {
        ReadingsPayload(date: date, dateLabel: dateLabel, rewindAvailable: rewindAvailable, translation: translation,
                        readings: readings, plan: plan, checklist: checklist, planRevision: planRevision, planStates: planStates,
                        history: history, finale: finale, delivery: delivery)
    }
}

struct ListOption: Codable, Equatable { let position: Int; let reference: String }
struct ProfileList: Codable, Equatable {
    let id: FlexibleID
    let trackId: String
    let name: String
    let position: Int
    let options: [ListOption]
}

struct Profile: Codable, Equatable {
    let email: String?
    let emailsEnabled: Bool
    let emailContentPreference: String
    let fontPreference: ReadingFont
    let translationPreference: String
    let translations: [Translation]
    let kindleAddresses: [String]
    let kindleEnabled: Bool
    let kindleSenderConfirmed: Bool
    let kindleSender: String?
    let timeZone: String
    let deliveryHour: Int
    let plan: ActivePlan?
    let planRevision: Int
    let planStates: [CatalogPlan]
    let history: [CatalogPlan]
    let finale: FinishedPlan?
    let rewindAvailable: Int
    let lists: [ProfileList]
    let onboarding: String?
    var analytics: AnalyticsConfig? = nil
}

struct APIMessage: Codable {
    let ok: Bool?
    let error: String?
    let existing: Bool?
    let sent: Int?
    let planRevision: Int?
}

struct ChecklistMutation: Codable {
    let ok: Bool?
    let checklist: ChecklistState
    let planRevision: Int
}

/// The catalog as the server publishes it, carried on the device so a reader
/// with no signal still gets a plan's whole story — its method, its lists, and
/// the credit for it — rather than a name and a duration. Kept word for word
/// with `src/plan.ts`; when a plan changes there, it changes here.
enum PlanCatalogFallback {
    static let plans: [CatalogPlan] = [
        .init(
            id: "horner", name: "Grant Horner’s Ten Lists", shortName: "Ten Lists", kind: "repeat",
            dailyLoad: "10 chapters", duration: "Never ends", shape: "10 lists, cycling",
            blurb: "Ten chapters a day, one from each of ten lists. Every list is a different length, so the ten never land together the same way twice.",
            method: [
                "Ten lists run side by side — the Gospels, the Law, Paul’s letters, the Psalms, the Prophets, and five more. Each day you read one chapter from each.",
                "When a list runs out you begin it again. Because no two lists are the same length, the combination you read today will not come back around for years.",
            ],
            attribution: "Professor Grant Horner",
            source: "https://sohmer.net/media/professor_grant_horners_bible_reading_system.pdf",
            totalDays: nil,
            controls: .init(shiftDays: true, startingPositions: true, restart: false, checklist: true),
            tracks: [
                .init(id: "gospels", name: "Gospels", summary: "Matthew, Mark, Luke, John", kind: "repeat", length: 89),
                .init(id: "law", name: "The Law", summary: "Genesis through Deuteronomy", kind: "repeat", length: 187),
                .init(id: "paul-hebrews", name: "Paul & Hebrews", summary: "Romans through Hebrews", kind: "repeat", length: 78),
                .init(id: "letters", name: "Letters", summary: "1 Thessalonians through Revelation", kind: "repeat", length: 65),
                .init(id: "wisdom", name: "Wisdom", summary: "Job, Ecclesiastes, Song of Solomon", kind: "repeat", length: 62),
                .init(id: "psalms", name: "Psalms", summary: "Psalms", kind: "repeat", length: 150),
                .init(id: "proverbs", name: "Proverbs", summary: "Proverbs", kind: "repeat", length: 31),
                .init(id: "history", name: "History", summary: "Joshua through Esther", kind: "repeat", length: 249),
                .init(id: "prophets", name: "Prophets", summary: "Isaiah through Malachi", kind: "repeat", length: 250),
                .init(id: "acts", name: "Acts", summary: "Acts", kind: "repeat", length: 28),
            ],
            state: "new", day: nil, completedOn: nil),
        .init(
            id: "bible-in-a-year", name: "Bible in a Year", shortName: "Bible in a Year", kind: "finite",
            dailyLoad: "Three or four whole chapters each day, in canonical order.",
            duration: "365 days", shape: "Genesis to Revelation, once",
            blurb: "Read the whole Bible once in 365 days, from Genesis to Revelation.",
            method: ["Three or four whole chapters each day, in canonical order."],
            attribution: nil, source: nil, totalDays: 365,
            controls: .init(shiftDays: true, startingPositions: false, restart: true, checklist: false),
            tracks: [.init(id: "canonical", name: "Bible", summary: "Genesis through Revelation", kind: "finite", length: 365)],
            state: "new", day: nil, completedOn: nil),
        .init(
            id: "chronological", name: "Chronological Plan", shortName: "Chronological", kind: "finite",
            dailyLoad: "Usually three or four chapters a day.",
            duration: "365 days", shape: "A historical arrangement, once",
            blurb: "Follow a chronological arrangement of Scripture and watch the timeline of biblical history unfold.",
            method: [
                "This plan follows Blue Letter Bible’s chronological arrangement, placing Job with the patriarchs, Psalms with David’s life, and the Prophets alongside the kings they addressed.",
                "Biblical chronology involves editorial judgment. This schedule offers one researched arrangement rather than claiming every passage can be dated exactly.",
            ],
            attribution: "Blue Letter Bible",
            source: "https://www.blueletterbible.org/assets-v3/pdf/dbrp/1Yr_ChronologicalPlan.pdf",
            totalDays: 365,
            controls: .init(shiftDays: true, startingPositions: false, restart: true, checklist: false),
            tracks: [.init(id: "chronological", name: "Bible", summary: "The whole Bible in a chronological arrangement", kind: "finite", length: 365)],
            state: "new", day: nil, completedOn: nil),
        .init(
            id: "ninety-day", name: "90 Day Shred", shortName: "90 Day Shred", kind: "finite",
            dailyLoad: "About fourteen chapters a day, with some days up to twenty-six.",
            duration: "88 reading days", shape: "Genesis to Revelation, fast",
            blurb: "Read the whole Bible at an immersive pace, cover to cover, with two flexible grace days for catching up.",
            method: [
                "The published schedule contains 88 reading days followed by two grace days. In the app, take those grace days whenever you need them by adjusting your place.",
                "The source divides some days inside a chapter. This chapter-based edition assigns every chapter once, beginning each day at the source schedule’s starting chapter.",
            ],
            attribution: "Christian Standard Bible",
            source: "https://csbible.com/wp-content/uploads/2018/01/CSB90-DayReadingPlan.pdf",
            totalDays: 88,
            controls: .init(shiftDays: true, startingPositions: false, restart: true, checklist: false),
            tracks: [.init(id: "canonical", name: "Bible", summary: "Genesis through Revelation", kind: "finite", length: 88)],
            state: "new", day: nil, completedOn: nil),
        .init(
            id: "life-journal", name: "Life Journal Reading Plan", shortName: "Life Journal", kind: "finite",
            dailyLoad: "Usually three to five chapters a day.",
            duration: "365 days", shape: "Old Testament once, New Testament twice",
            blurb: "Read the Old Testament once and the New Testament twice, with daily passages chosen for reflection and journaling.",
            method: [
                "Developed for the Life Journal and SOAP practice: Scripture, Observation, Application, and Prayer.",
                "The source divides Psalm 119 across two dates. Because this reader is chapter-based, Psalm 119 appears in full on both dates.",
            ],
            attribution: "Wayne Cordeiro",
            source: "https://www.bible.com/reading-plans/3-life-journal-reading-plan",
            totalDays: 365,
            controls: .init(shiftDays: true, startingPositions: false, restart: true, checklist: false),
            tracks: [.init(id: "life-journal", name: "Life Journal", summary: "A daily Old and New Testament journal rhythm", kind: "finite", length: 365)],
            state: "new", day: nil, completedOn: nil),
    ]
}

enum TranslationCatalog {
    static let all: [Translation] = [
        .init(id: "bsb", shortName: "BSB", name: "Berean Standard Bible", note: "Modern, literal English; dedicated to the public domain.", href: "https://berean.bible/"),
        .init(id: "csb", shortName: "CSB", name: "Christian Standard Bible", note: "A modern, readable translation; © Holman Bible Publishers.", href: "https://www.biblegateway.com/versions/Christian-Standard-Bible-CSB/"),
        .init(id: "esv", shortName: "ESV", name: "English Standard Version", note: "The 2011 ESV text from JavaScripture; © Crossway.", href: "https://github.com/javascripture/javascripture"),
        .init(id: "nasb", shortName: "NASB", name: "New American Standard Bible", note: "A modern, formal-equivalence translation; © The Lockman Foundation.", href: "https://www.biblegateway.com/versions/New-American-Standard-Bible-NASB/"),
        .init(id: "niv", shortName: "NIV", name: "New International Version", note: "A modern, widely read translation; © Biblica.", href: "https://www.biblegateway.com/versions/New-International-Version-NIV-Bible/"),
        .init(id: "nlt", shortName: "NLT", name: "New Living Translation", note: "A modern, meaning-based translation; © Tyndale House Foundation.", href: "https://www.biblegateway.com/versions/New-Living-Translation-NLT-Bible/"),
        .init(id: "kjv", shortName: "KJV", name: "King James Version", note: "The Authorized Version in traditional English.", href: "https://github.com/javascripture/javascripture"),
        .init(id: "asv", shortName: "ASV", name: "American Standard Version", note: "The historic 1901 American revision; public domain.", href: "https://github.com/javascripture/javascripture"),
        .init(id: "web", shortName: "WEB", name: "World English Bible", note: "A modern-English public-domain translation.", href: "https://github.com/javascripture/javascripture"),
    ]
}
