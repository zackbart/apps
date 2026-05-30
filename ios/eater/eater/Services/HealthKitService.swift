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
    var todayExerciseMinutes: Int = 0
    var todayStandHours: Int = 0
    var todayDistanceMeters: Double = 0
    var todayFlightsClimbed: Int = 0
    var todaySleepMinutes: Int = 0
    var todayRestingHeartRate: Int?
    var todayHeartRateVariabilityMs: Double?

    var todayTotalCalories: Int { todayBasalCalories + todayActiveCalories }

    private let store = HKHealthStore()
    private var db: Firestore { Firestore.firestore() }

    private static let isoFormatter = ISO8601DateFormatter()
    private static let dayFormatter: DateFormatter = {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        f.timeZone = .current
        return f
    }()

    var isAvailable: Bool {
        HKHealthStore.isHealthDataAvailable()
    }

    // MARK: - Authorization

    func requestAuthorization() async {
        guard isAvailable else {
            error = "HealthKit is not available on this device"
            return
        }

        do {
            try await store.requestAuthorization(toShare: [], read: Self.readTypes)
            hasRequestedAccess = true
            checkAuthorizationStatus()
        } catch {
            print("HealthKit authorization error: \(error)")
            self.error = "Unable to connect to Health. Please try again."
        }
    }

    private static var readTypes: Set<HKObjectType> {
        var types: Set<HKObjectType> = [
            HKObjectType.workoutType(),
            HKQuantityType(.activeEnergyBurned),
            HKQuantityType(.basalEnergyBurned),
            HKQuantityType(.appleExerciseTime),
            HKQuantityType(.appleStandTime),
            HKQuantityType(.stepCount),
            HKQuantityType(.distanceWalkingRunning),
            HKQuantityType(.flightsClimbed),
            HKQuantityType(.heartRate),
            HKQuantityType(.restingHeartRate),
            HKQuantityType(.heartRateVariabilitySDNN),
            HKQuantityType(.vo2Max),
            HKQuantityType(.bodyMass),
            HKQuantityType(.bodyFatPercentage),
            HKQuantityType(.leanBodyMass),
            HKQuantityType(.height),
            HKCategoryType(.sleepAnalysis),
        ]
        return types
    }

    /// HealthKit never reveals read-authorization status for privacy.
    /// We probe by running a tiny query — if it returns data, we're authorized.
    /// If the user denied access, the query succeeds but returns nothing,
    /// which is indistinguishable from "no data yet." We track a flag
    /// (`hasRequestedAccess`) so we know the user already went through the prompt.
    var hasRequestedAccess = false

    func checkAuthorizationStatus() {
        Task { @MainActor in
            let result = await fetchSum(type: .stepCount, from: Calendar.current.startOfDay(for: Date()), to: Date())
            if result > 0 {
                isAuthorized = true
            } else if hasRequestedAccess {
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
            print("Failed to sync HealthKit status: \(error.localizedDescription)")
        }
    }

    // MARK: - Read Today's Summary

    func fetchTodaySummary() async {
        let calendar = Calendar.current
        let startOfDay = calendar.startOfDay(for: Date())
        let now = Date()
        let sleepWindowStart = calendar.date(byAdding: .hour, value: -18, to: now) ?? startOfDay

        async let steps = fetchSum(type: .stepCount, from: startOfDay, to: now)
        async let active = fetchSum(type: .activeEnergyBurned, from: startOfDay, to: now)
        async let basal = fetchSum(type: .basalEnergyBurned, from: startOfDay, to: now)
        async let exercise = fetchSum(type: .appleExerciseTime, from: startOfDay, to: now)
        async let stand = fetchSum(type: .appleStandTime, from: startOfDay, to: now)
        async let distance = fetchSum(type: .distanceWalkingRunning, from: startOfDay, to: now)
        async let flights = fetchSum(type: .flightsClimbed, from: startOfDay, to: now)
        async let restingHr = fetchAverage(type: .restingHeartRate, from: startOfDay, to: now)
        async let hrv = fetchAverage(type: .heartRateVariabilitySDNN, from: startOfDay, to: now)
        async let sleep = fetchSleep(from: sleepWindowStart, to: now)

        let (s, a, b, ex, st, d, f, rhr, h, sl) = await (steps, active, basal, exercise, stand, distance, flights, restingHr, hrv, sleep)

        todaySteps = s.isFinite ? Int(s) : 0
        todayActiveCalories = a.isFinite ? Int(a) : 0
        todayBasalCalories = b.isFinite ? Int(b) : 0
        todayExerciseMinutes = ex.isFinite ? Int(ex) : 0
        todayStandHours = st.isFinite ? Int(st / 60) : 0
        todayDistanceMeters = d.isFinite ? d : 0
        todayFlightsClimbed = f.isFinite ? Int(f) : 0
        todaySleepMinutes = sl.total
        todayRestingHeartRate = rhr.map { Int($0) }
        todayHeartRateVariabilityMs = h

        if s > 0 || a > 0 || b > 0 {
            isAuthorized = true
        }
    }

    // MARK: - Quantity Query Helpers

    nonisolated private func fetchSum(type: HKQuantityTypeIdentifier, from startDate: Date, to endDate: Date) async -> Double {
        let quantityType = HKQuantityType(type)
        let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: .strictStartDate)

        return await withCheckedContinuation { continuation in
            let query = HKStatisticsQuery(
                quantityType: quantityType,
                quantitySamplePredicate: predicate,
                options: .cumulativeSum
            ) { _, result, _ in
                let unit = Self.preferredUnit(for: type)
                let value = result?.sumQuantity()?.doubleValue(for: unit) ?? 0
                continuation.resume(returning: value)
            }
            store.execute(query)
        }
    }

    nonisolated private func fetchAverage(type: HKQuantityTypeIdentifier, from startDate: Date, to endDate: Date) async -> Double? {
        let quantityType = HKQuantityType(type)
        let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: .strictStartDate)

        return await withCheckedContinuation { continuation in
            let query = HKStatisticsQuery(
                quantityType: quantityType,
                quantitySamplePredicate: predicate,
                options: .discreteAverage
            ) { _, result, _ in
                let unit = Self.preferredUnit(for: type)
                let value = result?.averageQuantity()?.doubleValue(for: unit)
                continuation.resume(returning: value)
            }
            store.execute(query)
        }
    }

    nonisolated private static func preferredUnit(for type: HKQuantityTypeIdentifier) -> HKUnit {
        switch type {
        case .stepCount, .flightsClimbed: return .count()
        case .activeEnergyBurned, .basalEnergyBurned: return .kilocalorie()
        case .appleExerciseTime, .appleStandTime: return .minute()
        case .distanceWalkingRunning: return .meter()
        case .heartRate, .restingHeartRate:
            return HKUnit.count().unitDivided(by: .minute())
        case .heartRateVariabilitySDNN:
            return HKUnit.secondUnit(with: .milli)
        case .vo2Max:
            return HKUnit.literUnit(with: .milli)
                .unitDivided(by: HKUnit.gramUnit(with: .kilo).unitMultiplied(by: .minute()))
        case .bodyMass, .leanBodyMass: return .gramUnit(with: .kilo)
        case .bodyFatPercentage: return .percent()
        case .height: return .meterUnit(with: .centi)
        default: return .count()
        }
    }

    // MARK: - Sleep

    nonisolated private func fetchSleep(from startDate: Date, to endDate: Date) async -> SleepTotals {
        let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: .strictStartDate)
        let sleepType = HKCategoryType(.sleepAnalysis)

        let samples: [HKCategorySample] = await withCheckedContinuation { continuation in
            let query = HKSampleQuery(
                sampleType: sleepType,
                predicate: predicate,
                limit: HKObjectQueryNoLimit,
                sortDescriptors: nil
            ) { _, samples, _ in
                continuation.resume(returning: (samples as? [HKCategorySample]) ?? [])
            }
            store.execute(query)
        }

        var asleep: TimeInterval = 0
        var deep: TimeInterval = 0
        var rem: TimeInterval = 0
        var awake: TimeInterval = 0

        for sample in samples {
            let duration = sample.endDate.timeIntervalSince(sample.startDate)
            switch sample.value {
            case HKCategoryValueSleepAnalysis.asleepUnspecified.rawValue,
                 HKCategoryValueSleepAnalysis.asleepCore.rawValue:
                asleep += duration
            case HKCategoryValueSleepAnalysis.asleepDeep.rawValue:
                asleep += duration
                deep += duration
            case HKCategoryValueSleepAnalysis.asleepREM.rawValue:
                asleep += duration
                rem += duration
            case HKCategoryValueSleepAnalysis.awake.rawValue:
                awake += duration
            default:
                break
            }
        }

        return SleepTotals(
            total: Int(asleep / 60),
            deep: Int(deep / 60),
            rem: Int(rem / 60),
            awake: Int(awake / 60)
        )
    }

    private struct SleepTotals {
        let total: Int
        let deep: Int
        let rem: Int
        let awake: Int
    }

    // MARK: - Daily Health Sync

    /// Syncs per-day health rollups for the last `lastNDays` days into `daily_health`.
    func syncDailyHealth(userId: String, lastNDays: Int = 30) async {
        let calendar = Calendar.current
        let now = Date()
        guard let oldestStart = calendar.date(byAdding: .day, value: -(lastNDays - 1), to: calendar.startOfDay(for: now)) else {
            return
        }

        var cursor = oldestStart
        while cursor <= now {
            let startOfDay = calendar.startOfDay(for: cursor)
            let endOfDay = calendar.date(byAdding: .day, value: 1, to: startOfDay) ?? now
            let queryEnd = min(endOfDay, now)
            let dateKey = Self.dayFormatter.string(from: startOfDay)
            let docId = "\(userId)_\(dateKey)"

            let sleepWindowStart = calendar.date(byAdding: .hour, value: -18, to: endOfDay) ?? startOfDay
            let sleepEnd = min(endOfDay, now)

            async let basal = fetchSum(type: .basalEnergyBurned, from: startOfDay, to: queryEnd)
            async let active = fetchSum(type: .activeEnergyBurned, from: startOfDay, to: queryEnd)
            async let steps = fetchSum(type: .stepCount, from: startOfDay, to: queryEnd)
            async let exercise = fetchSum(type: .appleExerciseTime, from: startOfDay, to: queryEnd)
            async let stand = fetchSum(type: .appleStandTime, from: startOfDay, to: queryEnd)
            async let distance = fetchSum(type: .distanceWalkingRunning, from: startOfDay, to: queryEnd)
            async let flights = fetchSum(type: .flightsClimbed, from: startOfDay, to: queryEnd)
            async let restingHr = fetchAverage(type: .restingHeartRate, from: startOfDay, to: queryEnd)
            async let hrv = fetchAverage(type: .heartRateVariabilitySDNN, from: startOfDay, to: queryEnd)
            async let vo2 = fetchAverage(type: .vo2Max, from: startOfDay, to: queryEnd)
            async let sleep = fetchSleep(from: sleepWindowStart, to: sleepEnd)

            let (b, a, s, ex, st, d, f, rhr, h, v, sl) = await (basal, active, steps, exercise, stand, distance, flights, restingHr, hrv, vo2, sleep)

            var data: [String: Any] = [
                "userId": userId,
                "date": dateKey,
                "updatedAt": Self.isoFormatter.string(from: Date()),
            ]

            if b > 0 { data["basalKcal"] = Int(b) }
            if a > 0 { data["activeKcal"] = Int(a) }
            if s > 0 { data["steps"] = Int(s) }
            if ex > 0 { data["exerciseMinutes"] = Int(ex) }
            if st > 0 { data["standHours"] = Int(st / 60) }
            if d > 0 { data["distanceMeters"] = d }
            if f > 0 { data["flightsClimbed"] = Int(f) }
            if let rhr { data["restingHeartRate"] = Int(rhr) }
            if let h { data["heartRateVariabilityMs"] = h }
            if let v { data["vo2Max"] = v }
            if sl.total > 0 {
                data["sleepMinutes"] = sl.total
                data["deepSleepMinutes"] = sl.deep
                data["remSleepMinutes"] = sl.rem
                data["awakeMinutes"] = sl.awake
            }

            // Skip empty days entirely
            if data.count > 3 {
                do {
                    try await db.collection("daily_health").document(docId).setData(data, merge: true)
                } catch {
                    print("Failed to write daily_health \(dateKey): \(error.localizedDescription)")
                }
            }

            guard let next = calendar.date(byAdding: .day, value: 1, to: cursor) else { break }
            cursor = next
        }
    }

    // MARK: - Body Metrics Sync

    /// Pulls weight, body fat %, lean mass, and height samples from the last `lastNDays` days,
    /// dedupes via the HealthKit sample UUID, writes to `body_metrics`, and updates the
    /// snapshot fields on `user_settings`.
    func syncBodyMetrics(userId: String, lastNDays: Int = 90) async {
        guard let startDate = Calendar.current.date(byAdding: .day, value: -lastNDays, to: Date()) else { return }
        let now = Date()

        async let weights = fetchQuantitySamples(type: .bodyMass, from: startDate, to: now)
        async let bodyFats = fetchQuantitySamples(type: .bodyFatPercentage, from: startDate, to: now)
        async let leanMasses = fetchQuantitySamples(type: .leanBodyMass, from: startDate, to: now)
        async let heights = fetchQuantitySamples(type: .height, from: startDate, to: now)

        let (w, bf, lm, h) = await (weights, bodyFats, leanMasses, heights)

        await persistBodyMetrics(samples: w, type: .weightKg, unit: "kg", userId: userId)
        await persistBodyMetrics(samples: bf, type: .bodyFatPct, unit: "pct", userId: userId)
        await persistBodyMetrics(samples: lm, type: .leanMassKg, unit: "kg", userId: userId)
        await persistBodyMetrics(samples: h, type: .heightCm, unit: "cm", userId: userId)

        var snapshot: [String: Any] = [:]
        if let latest = w.max(by: { $0.endDate < $1.endDate }) {
            snapshot["latestWeightKg"] = latest.quantity.doubleValue(for: .gramUnit(with: .kilo))
        }
        if let latest = bf.max(by: { $0.endDate < $1.endDate }) {
            snapshot["latestBodyFatPct"] = latest.quantity.doubleValue(for: .percent()) * 100
        }
        if let latest = lm.max(by: { $0.endDate < $1.endDate }) {
            snapshot["latestLeanMassKg"] = latest.quantity.doubleValue(for: .gramUnit(with: .kilo))
        }
        if let latest = h.max(by: { $0.endDate < $1.endDate }) {
            snapshot["heightCm"] = latest.quantity.doubleValue(for: .meterUnit(with: .centi))
        }

        if !snapshot.isEmpty {
            snapshot["bodyMetricsUpdatedAt"] = Self.isoFormatter.string(from: Date())
            do {
                try await db.collection("user_settings").document(userId).setData(snapshot, merge: true)
            } catch {
                print("Failed to update user_settings body snapshot: \(error.localizedDescription)")
            }
        }
    }

    private func persistBodyMetrics(
        samples: [HKQuantitySample],
        type: BodyMetricType,
        unit: String,
        userId: String
    ) async {
        guard !samples.isEmpty else { return }

        for sample in samples {
            let externalId = sample.uuid.uuidString
            do {
                let existing = try await db.collection("body_metrics")
                    .whereField("userId", isEqualTo: userId)
                    .whereField("externalId", isEqualTo: externalId)
                    .limit(to: 1)
                    .getDocuments()
                if !existing.documents.isEmpty { continue }

                let value: Double
                switch type {
                case .weightKg, .leanMassKg:
                    value = sample.quantity.doubleValue(for: .gramUnit(with: .kilo))
                case .bodyFatPct:
                    value = sample.quantity.doubleValue(for: .percent()) * 100
                case .heightCm:
                    value = sample.quantity.doubleValue(for: .meterUnit(with: .centi))
                }

                guard value.isFinite, value > 0 else { continue }

                let data: [String: Any] = [
                    "userId": userId,
                    "type": type.rawValue,
                    "value": value,
                    "unit": unit,
                    "measuredAt": Self.isoFormatter.string(from: sample.endDate),
                    "source": "healthkit",
                    "externalId": externalId,
                ]
                try await db.collection("body_metrics").addDocument(data: data)
            } catch {
                print("Body metric persist error (\(type.rawValue)): \(error.localizedDescription)")
            }
        }
    }

    nonisolated private func fetchQuantitySamples(
        type: HKQuantityTypeIdentifier,
        from startDate: Date,
        to endDate: Date,
        limit: Int = 500
    ) async -> [HKQuantitySample] {
        let quantityType = HKQuantityType(type)
        let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: .strictStartDate)
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierEndDate, ascending: false)

        return await withCheckedContinuation { continuation in
            let query = HKSampleQuery(
                sampleType: quantityType,
                predicate: predicate,
                limit: limit,
                sortDescriptors: [sort]
            ) { _, samples, _ in
                continuation.resume(returning: (samples as? [HKQuantitySample]) ?? [])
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

                let activeCalories = totalActiveCalories(for: workout)
                let totalCals = totalEnergy(for: workout)
                let calories = activeCalories.isFinite ? Int(activeCalories) : 0
                guard calories > 0 else { continue }

                let rawDuration = workout.duration / 60
                let duration = rawDuration.isFinite ? Int(rawDuration) : 0

                let hr = await heartRateStats(for: workout)

                var burnData: [String: Any] = [
                    "userId": userId,
                    "source": "healthkit",
                    "activityName": workoutName(for: workout.workoutActivityType),
                    "calories": calories,
                    "durationMinutes": duration,
                    "createdAt": Self.isoFormatter.string(from: workout.startDate),
                    "externalId": externalId,
                    "activeKcal": calories,
                ]

                if totalCals.isFinite, totalCals > 0 {
                    burnData["totalKcal"] = Int(totalCals)
                }
                if let distance = workout.totalDistance?.doubleValue(for: .meter()), distance > 0 {
                    burnData["distanceMeters"] = distance
                }
                if let elevation = (workout.metadata?[HKMetadataKeyElevationAscended] as? HKQuantity)?.doubleValue(for: .meter()), elevation > 0 {
                    burnData["elevationGainMeters"] = elevation
                }
                if let avg = hr.avg { burnData["avgHeartRate"] = Int(avg) }
                if let max = hr.max { burnData["maxHeartRate"] = Int(max) }

                let ref = try await db.collection("burns").addDocument(data: burnData)
                await suggestMatch(userId: userId, workout: workout, burnId: ref.documentID)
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

    nonisolated private func totalActiveCalories(for workout: HKWorkout) -> Double {
        let energyType = HKQuantityType(.activeEnergyBurned)
        guard let stats = workout.statistics(for: energyType),
              let sum = stats.sumQuantity() else {
            return 0
        }
        return sum.doubleValue(for: .kilocalorie())
    }

    nonisolated private func totalEnergy(for workout: HKWorkout) -> Double {
        let active = totalActiveCalories(for: workout)
        let basalType = HKQuantityType(.basalEnergyBurned)
        let basal = workout.statistics(for: basalType)?.sumQuantity()?.doubleValue(for: .kilocalorie()) ?? 0
        return active + basal
    }

    nonisolated private func heartRateStats(for workout: HKWorkout) async -> (avg: Double?, max: Double?) {
        let hrType = HKQuantityType(.heartRate)
        let predicate = HKQuery.predicateForSamples(withStart: workout.startDate, end: workout.endDate, options: .strictStartDate)
        let unit = HKUnit.count().unitDivided(by: .minute())

        return await withCheckedContinuation { continuation in
            let query = HKStatisticsQuery(
                quantityType: hrType,
                quantitySamplePredicate: predicate,
                options: [.discreteAverage, .discreteMax]
            ) { _, result, _ in
                let avg = result?.averageQuantity()?.doubleValue(for: unit)
                let max = result?.maximumQuantity()?.doubleValue(for: unit)
                continuation.resume(returning: (avg, max))
            }
            store.execute(query)
        }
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

    // MARK: - Suggest-Match (planned workouts)

    /// Maps a synced HealthKit workout to a curated `WorkoutType` for plan matching.
    /// Returns nil for types we don't let users schedule (no suggestion offered).
    nonisolated static func plannedType(for type: HKWorkoutActivityType) -> WorkoutType? {
        switch type {
        case .running: return .run
        case .walking: return .walk
        case .hiking: return .hike
        case .cycling: return .cycle
        case .swimming: return .swim
        case .functionalStrengthTraining, .traditionalStrengthTraining: return .strength
        case .highIntensityIntervalTraining: return .hiit
        case .yoga: return .yoga
        case .pilates: return .pilates
        case .rowing: return .rowing
        case .elliptical: return .elliptical
        case .dance: return .dance
        default: return nil
        }
    }

    /// After a Health workout syncs into `burns`, look for an open planned workout
    /// on the same logical day with a matching type and flag it for the user to
    /// confirm. Intentionally simple: type + day, no time-window or duration fuzzing.
    private func suggestMatch(userId: String, workout: HKWorkout, burnId: String) async {
        guard let plannedType = Self.plannedType(for: workout.workoutActivityType) else { return }
        let dateKey = Self.dayFormatter.string(from: workout.startDate)

        do {
            let matches = try await db.collection("planned_workouts")
                .whereField("userId", isEqualTo: userId)
                .whereField("date", isEqualTo: dateKey)
                .whereField("type", isEqualTo: plannedType.rawValue)
                .whereField("status", isEqualTo: PlannedWorkoutStatus.planned.rawValue)
                .getDocuments()

            // Only flag a plan that isn't already matched or suggested.
            guard let doc = matches.documents.first(where: {
                ($0.data()["matchedBurnId"] as? String)?.isEmpty != false &&
                ($0.data()["suggestedBurnId"] as? String)?.isEmpty != false
            }) else { return }

            try await doc.reference.updateData(["suggestedBurnId": burnId])
        } catch {
            print("Suggest-match error: \(error.localizedDescription)")
        }
    }

    // MARK: - Disconnect (remove HealthKit-sourced data)

    func disconnect(userId: String) async {
        do {
            let burns = try await db.collection("burns")
                .whereField("userId", isEqualTo: userId)
                .whereField("source", isEqualTo: "healthkit")
                .getDocuments()
            for doc in burns.documents { try await doc.reference.delete() }

            let metrics = try await db.collection("body_metrics")
                .whereField("userId", isEqualTo: userId)
                .whereField("source", isEqualTo: "healthkit")
                .getDocuments()
            for doc in metrics.documents { try await doc.reference.delete() }

            // Note: daily_health rollups are intentionally preserved on disconnect
            // (mirroring daily_budgets/daily_summaries) so historical view stays intact.

            try await db.collection("user_settings").document(userId).setData([
                "latestWeightKg": FieldValue.delete(),
                "latestBodyFatPct": FieldValue.delete(),
                "latestLeanMassKg": FieldValue.delete(),
                "heightCm": FieldValue.delete(),
                "bodyMetricsUpdatedAt": FieldValue.delete(),
                "budgetSource": "manual",
            ], merge: true)

            isAuthorized = false
            todaySteps = 0
            todayActiveCalories = 0
            todayBasalCalories = 0
            todayExerciseMinutes = 0
            todayStandHours = 0
            todayDistanceMeters = 0
            todayFlightsClimbed = 0
            todaySleepMinutes = 0
            todayRestingHeartRate = nil
            todayHeartRateVariabilityMs = nil
        } catch {
            print("HealthKit disconnect error: \(error)")
            self.error = "Unable to disconnect Health. Please try again."
        }
    }
}
