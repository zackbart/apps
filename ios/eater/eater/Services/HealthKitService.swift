import Foundation
import HealthKit
import FirebaseFirestore

@Observable @MainActor
final class HealthKitService {
    var isAuthorized = false
    var isDenied = false
    var isSyncing = false
    var error: String?
    var syncedCount: Int?

    // Today's data from HealthKit
    var todaySteps: Int = 0
    var todayActiveCalories: Int = 0
    var todayBasalCalories: Int = 0
    var todayTotalCalories: Int { todayBasalCalories + todayActiveCalories }

    private let store = HKHealthStore()
    private var db: Firestore { Firestore.firestore() }

    var isAvailable: Bool {
        HKHealthStore.isHealthDataAvailable()
    }

    // MARK: - Authorization

    func requestAuthorization() async {
        guard isAvailable else {
            error = "HealthKit is not available on this device"
            return
        }

        let readTypes: Set<HKObjectType> = [
            HKObjectType.workoutType(),
            HKQuantityType(.activeEnergyBurned),
            HKQuantityType(.basalEnergyBurned),
            HKQuantityType(.appleExerciseTime),
            HKQuantityType(.stepCount),
        ]

        do {
            try await store.requestAuthorization(toShare: [], read: readTypes)
            checkAuthorizationStatus()
        } catch {
            self.error = error.localizedDescription
        }
    }

    func checkAuthorizationStatus() {
        // HealthKit doesn't reveal read authorization for privacy.
        // We attempt a query — if data comes back, we're authorized.
        // For now, check if we've previously synced successfully.
        let workoutStatus = store.authorizationStatus(for: HKObjectType.workoutType())
        switch workoutStatus {
        case .sharingAuthorized:
            isAuthorized = true
            isDenied = false
        case .sharingDenied:
            isAuthorized = false
            isDenied = true
        default:
            isAuthorized = false
            isDenied = false
        }
    }

    // MARK: - Read Today's Summary

    func fetchTodaySummary() async {
        let calendar = Calendar.current
        let startOfDay = calendar.startOfDay(for: Date())

        async let steps = fetchSum(type: .stepCount, from: startOfDay)
        async let active = fetchSum(type: .activeEnergyBurned, from: startOfDay)
        async let basal = fetchSum(type: .basalEnergyBurned, from: startOfDay)

        let (s, a, b) = await (steps, active, basal)
        todaySteps = Int(s)
        todayActiveCalories = Int(a)
        todayBasalCalories = Int(b)

        if s > 0 || a > 0 || b > 0 {
            isAuthorized = true
        }
    }

    nonisolated private func fetchSum(type: HKQuantityTypeIdentifier, from startDate: Date) async -> Double {
        let quantityType = HKQuantityType(type)
        let predicate = HKQuery.predicateForSamples(withStart: startDate, end: Date(), options: .strictStartDate)

        return await withCheckedContinuation { continuation in
            let query = HKStatisticsQuery(
                quantityType: quantityType,
                quantitySamplePredicate: predicate,
                options: .cumulativeSum
            ) { _, result, _ in
                let unit: HKUnit = type == .stepCount ? .count() : .kilocalorie()
                let value = result?.sumQuantity()?.doubleValue(for: unit) ?? 0
                continuation.resume(returning: value)
            }
            store.execute(query)
        }
    }

    // MARK: - Sync Workouts

    func syncWorkouts(userId: String) async {
        isSyncing = true
        error = nil
        syncedCount = nil

        do {
            let workouts = try await fetchRecentWorkouts()
            var synced = 0

            for workout in workouts {
                let externalId = workout.uuid.uuidString

                let existing = try await db.collection("burns")
                    .whereField("externalId", isEqualTo: externalId)
                    .whereField("userId", isEqualTo: userId)
                    .getDocuments()

                if !existing.documents.isEmpty { continue }

                let calories = Int(totalCalories(for: workout))
                guard calories > 0 else { continue }

                let duration = Int(workout.duration / 60)

                let burnData: [String: Any] = [
                    "userId": userId,
                    "source": "healthkit",
                    "activityName": workoutName(for: workout.workoutActivityType),
                    "calories": calories,
                    "durationMinutes": duration,
                    "createdAt": ISO8601DateFormatter().string(from: workout.startDate),
                    "externalId": externalId,
                ]

                try await db.collection("burns").addDocument(data: burnData)
                synced += 1
            }

            syncedCount = synced
            isAuthorized = true
        } catch {
            self.error = error.localizedDescription
        }

        isSyncing = false
    }

    nonisolated private func fetchRecentWorkouts() async throws -> [HKWorkout] {
        guard let sevenDaysAgo = Calendar.current.date(byAdding: .day, value: -7, to: Date()) else {
            return []
        }
        let predicate = HKQuery.predicateForSamples(withStart: sevenDaysAgo, end: Date(), options: .strictStartDate)
        let sortDescriptor = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: false)

        return try await withCheckedThrowingContinuation { continuation in
            let query = HKSampleQuery(
                sampleType: HKObjectType.workoutType(),
                predicate: predicate,
                limit: 50,
                sortDescriptors: [sortDescriptor]
            ) { _, samples, error in
                if let error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume(returning: (samples as? [HKWorkout]) ?? [])
                }
            }
            store.execute(query)
        }
    }

    nonisolated private func totalCalories(for workout: HKWorkout) -> Double {
        let energyType = HKQuantityType(.activeEnergyBurned)
        guard let stats = workout.statistics(for: energyType),
              let sum = stats.sumQuantity() else {
            return 0
        }
        return sum.doubleValue(for: .kilocalorie())
    }

    nonisolated private func workoutName(for type: HKWorkoutActivityType) -> String {
        switch type {
        case .running: return "Run"
        case .cycling: return "Ride"
        case .walking: return "Walk"
        case .hiking: return "Hike"
        case .swimming: return "Swim"
        case .yoga: return "Yoga"
        case .functionalStrengthTraining, .traditionalStrengthTraining: return "Strength Training"
        case .highIntensityIntervalTraining: return "HIIT"
        case .elliptical: return "Elliptical"
        case .rowing: return "Rowing"
        case .stairClimbing: return "Stair Climbing"
        case .crossTraining: return "Cross Training"
        case .pilates: return "Pilates"
        case .dance: return "Dance"
        case .cooldown: return "Cooldown"
        default: return "Workout"
        }
    }

    // MARK: - Disconnect (remove HealthKit burns)

    func disconnect(userId: String) async {
        do {
            let snapshot = try await db.collection("burns")
                .whereField("userId", isEqualTo: userId)
                .whereField("source", isEqualTo: "healthkit")
                .getDocuments()

            for doc in snapshot.documents {
                try await doc.reference.delete()
            }

            isAuthorized = false
            todaySteps = 0
            todayActiveCalories = 0
            todayBasalCalories = 0
        } catch {
            self.error = error.localizedDescription
        }
    }
}
