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
        let settings = #"{"displayName":null,"budgetSource":"none","timezone":null}"#.data(using: .utf8)!
        let storedBudget = #"{"budget":2100,"budgetSource":"healthkit"}"#.data(using: .utf8)!
        let computedBudget = #"{"budget":1920,"basal":1600,"basalSource":"bmr","activeEnergy":320,"activitySource":"steps","budgetSource":"steps"}"#.data(using: .utf8)!

        XCTAssertNil(try JSONDecoder.eater.decode(SettingsResponse.self, from: settings).displayName)
        XCTAssertEqual(try JSONDecoder.eater.decode(BudgetResponse.self, from: storedBudget).budget, 2100)
        XCTAssertEqual(try JSONDecoder.eater.decode(BudgetResponse.self, from: computedBudget).activeEnergy, 320)
    }
}
