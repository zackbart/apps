import Foundation
import HealthKit

final class HealthSyncService: @unchecked Sendable {
    static let shared = HealthSyncService()
    private let store = HKHealthStore()

    private var readTypes: Set<HKObjectType> {
        [
            HKObjectType.quantityType(forIdentifier: .stepCount),
            HKObjectType.quantityType(forIdentifier: .activeEnergyBurned),
            HKObjectType.quantityType(forIdentifier: .basalEnergyBurned),
        ].compactMap { $0 }.reduce(into: Set<HKObjectType>()) { $0.insert($1) }
    }

    func connectAndSync() async throws {
        guard HKHealthStore.isHealthDataAvailable() else { throw HealthError.unavailable }
        try await store.requestAuthorization(toShare: [], read: readTypes)
        let start = Calendar.current.startOfDay(for: .now)
        async let steps = sum(.stepCount, unit: .count(), start: start)
        async let active = sum(.activeEnergyBurned, unit: .kilocalorie(), start: start)
        async let basal = sum(.basalEnergyBurned, unit: .kilocalorie(), start: start)
        let values = await (steps, active, basal)
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        let date = formatter.string(from: .now)
        let now = ISO8601DateFormatter().string(from: .now)
        let request = HealthSyncRequest(dailyHealth: [.init(
            date: date,
            basalKcal: values.2 > 0 ? Int(values.2.rounded()) : nil,
            activeKcal: values.1 > 0 ? Int(values.1.rounded()) : nil,
            steps: values.0 > 0 ? Int(values.0.rounded()) : nil,
            updatedAt: now
        )])
        let _: MutationResponse = try await AppStore.shared.api.send("/health/sync", body: request)
        let settings = SettingsPatchRequest(
            displayName: nil, macroGoalMode: nil, proteinGoalG: nil, carbsGoalG: nil, fatGoalG: nil,
            proteinRatio: nil, carbsRatio: nil, fatRatio: nil, timezone: TimeZone.current.identifier,
            healthKitAuthorized: true, healthKitLastSyncAt: now
        )
        let _: SettingsResponse = try await AppStore.shared.api.send("/settings", method: "PATCH", body: settings)
    }

    private func sum(_ identifier: HKQuantityTypeIdentifier, unit: HKUnit, start: Date) async -> Double {
        guard let type = HKObjectType.quantityType(forIdentifier: identifier) else { return 0 }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: .now)
        return await withCheckedContinuation { continuation in
            let query = HKStatisticsQuery(quantityType: type, quantitySamplePredicate: predicate, options: .cumulativeSum) { _, result, _ in
                continuation.resume(returning: result?.sumQuantity()?.doubleValue(for: unit) ?? 0)
            }
            store.execute(query)
        }
    }
}

enum HealthError: LocalizedError {
    case unavailable
    var errorDescription: String? { "Apple Health is not available on this device." }
}
