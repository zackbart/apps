import Foundation
import HealthKit

final class HealthSyncService: @unchecked Sendable {
    static let shared = HealthSyncService()
    private let store = HKHealthStore()

    private var readTypes: Set<HKObjectType> {
        [
            HKObjectType.quantityType(forIdentifier: .stepCount),
            HKObjectType.quantityType(forIdentifier: .activeEnergyBurned),
            HKObjectType.quantityType(forIdentifier: .bodyMass),
            HKObjectType.quantityType(forIdentifier: .height),
            HKObjectType.characteristicType(forIdentifier: .dateOfBirth),
            HKObjectType.characteristicType(forIdentifier: .biologicalSex),
        ].compactMap { $0 }.reduce(into: Set<HKObjectType>()) { $0.insert($1) }
    }

    func connectAndSync() async throws {
        guard HKHealthStore.isHealthDataAvailable() else { throw HealthError.unavailable }
        try await store.requestAuthorization(toShare: [], read: readTypes)
        let start = Calendar.current.startOfDay(for: .now)
        async let steps = sum(.stepCount, unit: .count(), start: start)
        async let active = sum(.activeEnergyBurned, unit: .kilocalorie(), start: start)
        async let weight = latest(.bodyMass, unit: .gramUnit(with: .kilo))
        async let height = latest(.height, unit: .meterUnit(with: .centi))
        let values = await (steps, active, weight, height)
        let formatter = DateFormatter()
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        let date = formatter.string(from: .now)
        let now = ISO8601DateFormatter().string(from: .now)
        let request = HealthSyncRequest(
            dailyHealth: [.init(
                date: date,
                activeKcal: values.1 > 0 ? Int(values.1.rounded()) : nil,
                steps: values.0 > 0 ? Int(values.0.rounded()) : nil,
                updatedAt: now
            )],
            profile: .init(
                weightKg: values.2,
                heightCm: values.3,
                age: age(),
                biologicalSex: biologicalSex(),
                updatedAt: now
            )
        )
        let _: MutationResponse = try await AppStore.shared.api.send("/health/sync", body: request)
        let settings = SettingsPatchRequest(
            displayName: nil, macroGoalMode: nil, proteinGoalG: nil, carbsGoalG: nil, fatGoalG: nil,
            proteinRatio: nil, carbsRatio: nil, fatRatio: nil, timezone: TimeZone.current.identifier,
            healthSyncEnabled: true, healthKitLastSyncAt: now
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

    private func latest(_ identifier: HKQuantityTypeIdentifier, unit: HKUnit) async -> Double? {
        guard let type = HKObjectType.quantityType(forIdentifier: identifier) else { return nil }
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierEndDate, ascending: false)
        return await withCheckedContinuation { continuation in
            let query = HKSampleQuery(sampleType: type, predicate: nil, limit: 1, sortDescriptors: [sort]) { _, samples, _ in
                let sample = samples?.first as? HKQuantitySample
                let value = sample?.quantity.doubleValue(for: unit)
                continuation.resume(returning: value.flatMap { $0.isFinite && $0 > 0 ? $0 : nil })
            }
            store.execute(query)
        }
    }

    private func age() -> Int? {
        guard let components = try? store.dateOfBirthComponents(),
              let birthDate = Calendar.current.date(from: components),
              let years = Calendar.current.dateComponents([.year], from: birthDate, to: .now).year,
              years > 0 else { return nil }
        return years
    }

    private func biologicalSex() -> String? {
        guard let value = try? store.biologicalSex().biologicalSex else { return nil }
        return switch value {
        case .male: "male"
        case .female: "female"
        default: nil
        }
    }
}

enum HealthError: LocalizedError {
    case unavailable
    var errorDescription: String? { "Apple Health is not available on this device." }
}
