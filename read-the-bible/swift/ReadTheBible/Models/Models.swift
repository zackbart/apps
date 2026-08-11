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

struct ReadingsPayload: Codable, Equatable {
    let date: String
    let dateLabel: String
    let rewindAvailable: Int
    let translation: Translation
    let readings: [Reading]
    let plan: ActivePlan?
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
    let planRevision: Int
    let planStates: [CatalogPlan]?
    let history: [CatalogPlan]?
    let finale: FinishedPlan?
    let delivery: DeliveryState?
    let profile: BootstrapProfile

    var readingsPayload: ReadingsPayload {
        ReadingsPayload(date: date, dateLabel: dateLabel, rewindAvailable: rewindAvailable, translation: translation,
                        readings: readings, plan: plan, planRevision: planRevision, planStates: planStates,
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
}

struct APIMessage: Codable {
    let ok: Bool?
    let error: String?
    let existing: Bool?
    let sent: Int?
    let planRevision: Int?
}

enum PlanCatalogFallback {
    static let plans: [CatalogPlan] = [
        .init(id: "horner", name: "Grant Horner’s Ten Lists", shortName: "Ten Lists", kind: "repeat", dailyLoad: "10 chapters", duration: "Never ends", shape: "10 lists, cycling", blurb: "Ten chapters a day, one from each of ten lists. Every list is a different length, so the ten never land together the same way twice.", method: [], attribution: "Professor Grant Horner", source: nil, totalDays: nil, controls: .init(shiftDays: true, startingPositions: true, restart: false), tracks: [], state: "new", day: nil, completedOn: nil),
        .init(id: "bible-in-a-year", name: "Bible in a Year", shortName: "Bible in a Year", kind: "finite", dailyLoad: "3–4 chapters", duration: "365 days", shape: "Genesis to Revelation, once", blurb: "Read the whole Bible once in 365 days, from Genesis to Revelation.", method: [], attribution: nil, source: nil, totalDays: 365, controls: .init(shiftDays: true, startingPositions: false, restart: true), tracks: [], state: "new", day: nil, completedOn: nil),
        .init(id: "chronological", name: "Chronological Plan", shortName: "Chronological", kind: "finite", dailyLoad: "3–4 chapters", duration: "365 days", shape: "A historical arrangement, once", blurb: "Follow a chronological arrangement of Scripture and watch the timeline of biblical history unfold.", method: [], attribution: nil, source: nil, totalDays: 365, controls: .init(shiftDays: true, startingPositions: false, restart: true), tracks: [], state: "new", day: nil, completedOn: nil),
        .init(id: "ninety-day", name: "90 Day Shred", shortName: "90 Day Shred", kind: "finite", dailyLoad: "12–16 chapters", duration: "88 reading days", shape: "Genesis to Revelation, fast", blurb: "Read the whole Bible at an immersive pace, cover to cover, with two flexible grace days for catching up.", method: [], attribution: nil, source: nil, totalDays: 88, controls: .init(shiftDays: true, startingPositions: false, restart: true), tracks: [], state: "new", day: nil, completedOn: nil),
        .init(id: "life-journal", name: "Life Journal Reading Plan", shortName: "Life Journal", kind: "finite", dailyLoad: "3–5 chapters", duration: "365 days", shape: "Old Testament once, New Testament twice", blurb: "Read the Old Testament once and the New Testament twice, with daily passages chosen for reflection and journaling.", method: [], attribution: nil, source: nil, totalDays: 365, controls: .init(shiftDays: true, startingPositions: false, restart: true), tracks: [], state: "new", day: nil, completedOn: nil),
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
