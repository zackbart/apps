import Foundation
import HealthKit
import FirebaseFirestore

@Observable @MainActor
final class HealthKitService {
    var isAuthorized = false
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
            hasRequestedAccess = true
            checkAuthorizationStatus()
        } catch {
            print("HealthKit authorization error: \(error)")
            self.error = "Unable to connect to Health. Please try again."
        }
    }

    /// HealthKit never reveals read-authorization status for privacy.
    /// We probe by running a tiny query — if it returns data, we're authorized.
    /// If the user denied access, the query succeeds but returns nothing,
    /// which is indistinguishable from "no data yet." We track a flag
    /// (`hasRequestedAccess`) so we know the user already went through the prompt.
    var hasRequestedAccess = false

    func checkAuthorizationStatus() {
        Task { @MainActor in
            let result = await fetchSum(type: .stepCount, from: Calendar.current.startOfDay(for: Date()))
            if result > 0 {
                isAuthorized = true
            } else if hasRequestedAccess {
                // User went through the prompt but we got no data —
                // treat as authorized (they may just have no steps yet today).
                isAuthorized = true
            }
        }
    }

    // MARK: - Sync Status to Firestore

    /// Saves HealthKit connection status to user_settings so the web app knows
    func syncConnectionStatus(userId: String) async {
        do {
            try await db.collection("user_settings").document(userId).setData([
                "budgetSource": isAuthorized ? "healthkit" : "manual",
            ], merge: true)
        } catch {
            // Non-critical
            print("Failed to sync HealthKit status: \(error.localizedDescription)")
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
        todaySteps = s.isFinite ? Int(s) : 0
        todayActiveCalories = a.isFinite ? Int(a) : 0
        todayBasalCalories = b.isFinite ? Int(b) : 0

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

                let rawCalories = totalCalories(for: workout)
                let calories = rawCalories.isFinite ? Int(rawCalories) : 0
                guard calories > 0 else { continue }

                let rawDuration = workout.duration / 60
                let duration = rawDuration.isFinite ? Int(rawDuration) : 0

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
            print("Workout sync error: \(error)")
            self.error = "Unable to sync your workouts. Please try again."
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
            print("HealthKit disconnect error: \(error)")
            self.error = "Unable to disconnect Health. Please try again."
        }
    }
}
