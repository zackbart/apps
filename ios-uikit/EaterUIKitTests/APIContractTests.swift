import XCTest
@testable import Eater

final class APIContractTests: XCTestCase {
    func testMealResponseDecodes() throws {
        let json = #"""
        {
          "id":"meal-1","userId":"user-1","name":"Chicken bowl","description":null,
          "calories":612.4,"proteinG":44,"carbsG":68,"fatG":18,"fiberG":8,
          "confidence":"high","portionNotes":null,"mealType":"lunch",
          "consumedAt":"2026-08-12T16:30:00.000Z","consumedDate":"2026-08-12",
          "createdAt":"2026-08-12T16:31:00.000Z","updatedAt":"2026-08-12T16:31:00.000Z",
          "items":[{"name":"Chicken","quantity":"150 g","calories":248,"proteinG":40,"carbsG":0,"fatG":9,"fiberG":0}]
        }
        """#.data(using: .utf8)!

        let meal = try JSONDecoder.eater.decode(Meal.self, from: json)
        XCTAssertEqual(meal.id, "meal-1")
        XCTAssertEqual(meal.items.first?.proteinG, 40)
    }

    func testBothDraftResponsesDecode() throws {
        let clarification = #"""
        {
          "status":"needs_clarification","draftId":"draft-1","name":"Toast",
          "items":[{"name":"Toast","quantity":"1 slice","calories":100,"proteinG":4,"carbsG":18,"fatG":1,"fiberG":2}],
          "calories":100,"proteinG":4,"carbsG":18,"fatG":1,"fiberG":2,"confidence":"medium",
          "questions":[{"id":"q1","question":"How many slices?","options":["1","2"],"assumed":"1"}],
          "mealType":null,"consumedAt":"2026-08-12T12:00:00.000Z","consumedDate":"2026-08-12"
        }
        """#.data(using: .utf8)!
        let saved = #"""
        {
          "status":"saved","name":"Toast","items":[],"calories":100,"proteinG":4,"carbsG":18,
          "fatG":1,"fiberG":2,"confidence":"high","questions":[],"mealType":"breakfast",
          "id":"meal-2","createdAt":"2026-08-12T12:00:00.000Z",
          "consumedAt":"2026-08-12T12:00:00.000Z","consumedDate":"2026-08-12"
        }
        """#.data(using: .utf8)!

        XCTAssertEqual(try JSONDecoder.eater.decode(MealDraftResponse.self, from: clarification).status, .needsClarification)
        XCTAssertEqual(try JSONDecoder.eater.decode(MealDraftResponse.self, from: saved).status, .saved)
    }

    func testSparseSettingsAndBudgetResponsesDecode() throws {
        let settings = #"{"displayName":null,"budgetSource":"none","timezone":null,"healthSyncEnabled":true}"#.data(using: .utf8)!
        let storedBudget = #"{"budget":2100,"budgetSource":"healthkit"}"#.data(using: .utf8)!
        let computedBudget = #"{"budget":1920,"basal":1600,"basalSource":"bmr","activeEnergy":320,"activitySource":"steps","budgetSource":"steps"}"#.data(using: .utf8)!
        let missingBudget = #"{"budget":null,"basal":null,"basalSource":"none","activeEnergy":320,"activitySource":"healthkit","budgetSource":"none"}"#.data(using: .utf8)!
        let summary = #"{"id":"user-1_2026-08-16","date":"2026-08-16","calories":900,"proteinG":50,"carbsG":80,"fatG":30,"fiberG":10,"mealCount":2,"budget":null,"budgetSource":"none","updatedAt":"2026-08-16T15:00:00.000Z"}"#.data(using: .utf8)!

        XCTAssertTrue(try JSONDecoder.eater.decode(SettingsResponse.self, from: settings).healthSyncEnabled == true)
        XCTAssertEqual(try JSONDecoder.eater.decode(BudgetResponse.self, from: storedBudget).budget, 2100)
        XCTAssertEqual(try JSONDecoder.eater.decode(BudgetResponse.self, from: computedBudget).activeEnergy, 320)
        XCTAssertNil(try JSONDecoder.eater.decode(BudgetResponse.self, from: missingBudget).budget)
        XCTAssertNil(try JSONDecoder.eater.decode(DailySummary.self, from: summary).budget)
    }

    func testWidgetPayloadRoundTripsAndDropsYesterdayValues() throws {
        let snapshot = WidgetSnapshot(
            consumed: 1_900, budget: 2_100,
            proteinG: 120, carbsG: 180, fatG: 65,
            goalMode: "ratios",
            proteinGoalG: nil, carbsGoalG: nil, fatGoalG: nil,
            proteinRatio: 30, carbsRatio: 40, fatRatio: 30
        )
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let yesterday = calendar.date(from: DateComponents(year: 2026, month: 8, day: 15, hour: 23))!
        let today = calendar.date(from: DateComponents(year: 2026, month: 8, day: 16, hour: 1))!
        let encoded = try JSONEncoder().encode(CalorieWidgetData(snapshot: snapshot, lastUpdated: yesterday))
        let decoded = try JSONDecoder().decode(CalorieWidgetData.self, from: encoded)

        XCTAssertEqual(decoded.snapshot, snapshot)
        let normalized = decoded.normalized(for: today, calendar: calendar)
        XCTAssertEqual(normalized.consumed, 0)
        XCTAssertNil(normalized.budget)
        XCTAssertEqual(normalized.proteinG, 0)
        XCTAssertEqual(normalized.goalMode, "ratios")
        XCTAssertEqual(normalized.proteinRatio, 30)
    }

    func testWidgetNormalizationUsesLocalDayAcrossDSTChange() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "America/New_York"))
        let beforeJump = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 3, day: 8, hour: 0, minute: 30)))
        let afterJump = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 3, day: 8, hour: 3, minute: 30)))
        let previousDay = try XCTUnwrap(calendar.date(from: DateComponents(year: 2026, month: 3, day: 7, hour: 23, minute: 30)))
        let snapshot = WidgetSnapshot(consumed: 500, budget: 2_000)

        XCTAssertEqual(
            CalorieWidgetData(snapshot: snapshot, lastUpdated: beforeJump)
                .normalized(for: afterJump, calendar: calendar).consumed,
            500
        )
        XCTAssertEqual(
            CalorieWidgetData(snapshot: snapshot, lastUpdated: previousDay)
                .normalized(for: afterJump, calendar: calendar).consumed,
            0
        )
    }
}
