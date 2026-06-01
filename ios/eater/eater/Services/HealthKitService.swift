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

    /// Basal metabolic rate derived from body stats (Mifflin-St Jeor /
    /// Katch-McArdle) when Apple Health doesn't measure basal energy directly
    /// (e.g. no Apple Watch). 0 when we lack the inputs to compute it.
    var derivedBasalCalories: Int = 0

    /// Best-available basal energy for today: prefer Health's *measured*
    /// `basalEnergyBurned`, otherwise our derived BMR. 0 when neither exists.
    var effectiveBasalCalories: Int {
        todayBasalCalories > 0 ? todayBasalCalories : derivedBasalCalories
    }

    /// Daily budget baseline = basal + measured active energy.
    /// CRITICAL: we add *active energy* (not step-derived calories) on top of
    /// basal so walking isn't double-counted. Returns 0 when we have no basal
    /// component at all (neither measured nor derivable) so the upstream budget
    /// logic falls back to the crude steps formula rather than shipping a
    /// budget that's just active energy with no resting baseline.
    var todayTotalCalories: Int {
        let basal = effectiveBasalCalories
        guard basal > 0 else { return 0 }
        return basal + todayActiveCalories
    }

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
            // Characteristics needed for a real BMR (Mifflin-St Jeor). These
            // are read directly (no query) but still require read authorization
            // and cannot be silently obtained, so we tolerate them being unset.
            HKCharacteristicType(.biologicalSex),
            HKCharacteristicType(.dateOfBirth),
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

        // Derive a BMR only when Health doesn't already measure basal energy.
        // (When `todayBasalCalories > 0` we trust the measured value and skip this.)
        if todayBasalCalories <= 0 {
            await refreshDerivedBMR()
        } else {
            derivedBasalCalories = 0
        }
    }

    // MARK: - Derived BMR (when Health doesn't measure basal energy)

    /// Reads body stats + characteristics from Health and computes a BMR via
    /// `CalorieCalculator.bestBMR`. Leaves `derivedBasalCalories` at 0 when any
    /// required stat is missing or unauthorized — the upstream budget logic then
    /// falls back to the crude steps formula, so nothing breaks and there's no
    /// required onboarding wall.
    func refreshDerivedBMR() async {
        let stats = await currentBodyStats()
        if let bmr = CalorieCalculator.bestBMR(stats) {
            derivedBasalCalories = bmr
        } else {
            derivedBasalCalories = 0
        }
    }

    /// Gathers the latest body stats + biological characteristics into a
    /// `CalorieCalculator.BodyStats`. Any field we can't read stays nil.
    private func currentBodyStats() async -> CalorieCalculator.BodyStats {
        var stats = CalorieCalculator.BodyStats()

        // Quantity samples: take the most recent of each. Look far back (not just a
        // year) — height in particular is entered once and essentially never resampled,
        // so a short window would drop it and silently defeat Mifflin-St Jeor. Must
        // match syncBodyMetrics' snapshot lookback so the local budget and the
        // server-side budget (from the user_settings snapshot) agree.
        let now = Date()
        guard let lookback = Calendar.current.date(byAdding: .day, value: -3650, to: now) else {
            return stats
        }
        async let weights = fetchQuantitySamples(type: .bodyMass, from: lookback, to: now, limit: 1)
        async let heights = fetchQuantitySamples(type: .height, from: lookback, to: now, limit: 1)
        async let bodyFats = fetchQuantitySamples(type: .bodyFatPercentage, from: lookback, to: now, limit: 1)
        async let leanMasses = fetchQuantitySamples(type: .leanBodyMass, from: lookback, to: now, limit: 1)
        let (w, h, bf, lm) = await (weights, heights, bodyFats, leanMasses)

        if let latest = w.first {
            stats.weightKg = latest.quantity.doubleValue(for: .gramUnit(with: .kilo))
        }
        if let latest = h.first {
            stats.heightCm = latest.quantity.doubleValue(for: .meterUnit(with: .centi))
        }
        if let latest = bf.first {
            // HealthKit body fat is a 0...1 fraction on the `.percent()` unit.
            stats.bodyFatFraction = latest.quantity.doubleValue(for: .percent())
        }
        if let latest = lm.first {
            stats.leanBodyMassKg = latest.quantity.doubleValue(for: .gramUnit(with: .kilo))
        }

        // Characteristics: read directly (no query). These throw if the user
        // hasn't entered them in Health or hasn't authorized the read — both
        // are expected, so we swallow and leave the fields nil.
        if let sex = try? store.biologicalSex().biologicalSex {
            switch sex {
            case .male: stats.sex = .male
            case .female: stats.sex = .female
            default: stats.sex = nil  // .notSet / .other → leave nil, falls back
            }
        }
        if let dob = try? store.dateOfBirthComponents(),
           let birthDate = Calendar.current.date(from: dob) {
            let years = Calendar.current.dateComponents([.year], from: birthDate, to: now).year
            if let years, years > 0 { stats.age = years }
        }

        return stats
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
    /// snapshot fields on `user_settings` (the latest value of each, plus age + biological
    /// sex) that the server reads to derive BMR.
    func syncBodyMetrics(userId: String, lastNDays: Int = 90) async {
        guard let startDate = Calendar.current.date(byAdding: .day, value: -lastNDays, to: Date()) else { return }
        let now = Date()

        // Time-series backfill (windowed): write recent samples into body_metrics.
        async let weights = fetchQuantitySamples(type: .bodyMass, from: startDate, to: now)
        async let bodyFats = fetchQuantitySamples(type: .bodyFatPercentage, from: startDate, to: now)
        async let leanMasses = fetchQuantitySamples(type: .leanBodyMass, from: startDate, to: now)
        async let heights = fetchQuantitySamples(type: .height, from: startDate, to: now)

        let (w, bf, lm, h) = await (weights, bodyFats, leanMasses, heights)

        await persistBodyMetrics(samples: w, type: .weightKg, unit: "kg", userId: userId)
        await persistBodyMetrics(samples: bf, type: .bodyFatPct, unit: "pct", userId: userId)
        await persistBodyMetrics(samples: lm, type: .leanMassKg, unit: "kg", userId: userId)
        await persistBodyMetrics(samples: h, type: .heightCm, unit: "cm", userId: userId)

        // Snapshot of the LATEST known value of each metric. Body characteristics
        // change rarely — height essentially never — so we look far back rather than
        // reuse the time-series window. Otherwise a user whose last height/weight
        // sample predates `lastNDays` would never get a snapshot, and the server's
        // Mifflin-St Jeor BMR (which needs height) would silently fall back to the
        // flat 1500 baseline. Mirrors `currentBodyStats`'s long lookback.
        let snapshotLookback = Calendar.current.date(byAdding: .day, value: -3650, to: now) ?? startDate
        async let latestWeights = fetchQuantitySamples(type: .bodyMass, from: snapshotLookback, to: now, limit: 1)
        async let latestBodyFats = fetchQuantitySamples(type: .bodyFatPercentage, from: snapshotLookback, to: now, limit: 1)
        async let latestLeanMasses = fetchQuantitySamples(type: .leanBodyMass, from: snapshotLookback, to: now, limit: 1)
        async let latestHeights = fetchQuantitySamples(type: .height, from: snapshotLookback, to: now, limit: 1)
        let (lw, lbf, llm, lh) = await (latestWeights, latestBodyFats, latestLeanMasses, latestHeights)

        var snapshot: [String: Any] = [:]
        if let latest = lw.first {
            snapshot["latestWeightKg"] = latest.quantity.doubleValue(for: .gramUnit(with: .kilo))
        }
        if let latest = lbf.first {
            snapshot["latestBodyFatPct"] = latest.quantity.doubleValue(for: .percent()) * 100
        }
        if let latest = llm.first {
            snapshot["latestLeanMassKg"] = latest.quantity.doubleValue(for: .gramUnit(with: .kilo))
        }
        if let latest = lh.first {
            snapshot["heightCm"] = latest.quantity.doubleValue(for: .meterUnit(with: .centi))
        }

        // Biological sex + age (from date of birth). The server's Mifflin-St Jeor
        // BMR needs both. These are HealthKit characteristics (read directly; they
        // throw if unset or unauthorized — expected, so swallow and skip).
        if let sex = try? store.biologicalSex().biologicalSex {
            switch sex {
            case .male: snapshot["biologicalSex"] = "male"
            case .female: snapshot["biologicalSex"] = "female"
            default: break  // .notSet / .other → don't write; server falls back
            }
        }
        if let dob = try? store.dateOfBirthComponents(),
           let birthDate = Calendar.current.date(from: dob) {
            let years = Calendar.current.dateComponents([.year], from: birthDate, to: now).year
            if let years, years > 0 { snapshot["age"] = years }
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
                // Store exact duration in seconds for accurate pace/reconciliation math.
                let durationSec = workout.duration.isFinite ? Int(workout.duration.rounded()) : nil

                let hr = await heartRateStats(for: workout)

                // For run/walk, derive per-mile splits and average cadence from HK samples.
                let isRunWalk: Bool = {
                    let t = workout.workoutActivityType
                    return t == .running || t == .walking
                }()

                let splits = isRunWalk ? await fetchSplits(for: workout) : nil
                let cadence = isRunWalk ? await fetchAvgCadenceSpm(for: workout) : nil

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

                if let durationSec { burnData["durationSec"] = durationSec }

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

                if let splits {
                    // Encode splits as an array of dicts for Firestore
                    burnData["splits"] = splits.map { split -> [String: Any] in
                        ["index": split.index,
                         "distanceMeters": split.distanceMeters,
                         "durationSec": split.durationSec,
                         "paceSecPerMi": split.paceSecPerMi]
                    }
                }
                if let cadence { burnData["avgCadenceSpm"] = cadence }

                let ref = try await db.collection("burns").addDocument(data: burnData)
                let burnId = ref.documentID
                await suggestMatch(userId: userId, workout: workout, burnId: burnId)

                // Back-attach: when a new "Strength Training" healthkit burn lands,
                // try to link it to a recent unlinked strength_sessions doc.
                // Single-claim: one burn ↔ one session; guard appleBurnId empty client-side (R13).
                if workoutName(for: workout.workoutActivityType) == "Strength Training" {
                    await backAttachStrengthSession(userId: userId, workout: workout, burnId: burnId)
                }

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

    // MARK: - Run/Walk Splits + Cadence

    /// Derives per-mile splits from `distanceWalkingRunning` samples for a run or walk workout.
    ///
    /// Samples are per-interval deltas — summed in start-time order. Each time the
    /// accumulated distance crosses a 1-mile boundary (1609.344 m) we emit a split.
    /// If a single coarse sample spans more than one mile boundary we emit MULTIPLE
    /// consecutive splits via a while-loop (rev 18 in the plan).
    ///
    /// Returns nil (not an empty array) when there are <2 usable samples or only a
    /// single total-distance sample (imported/treadmill/GPS-off). This is expected and
    /// non-error — the caller writes no splits field rather than an empty array.
    nonisolated private func fetchSplits(for workout: HKWorkout) async -> [WorkoutSplit]? {
        let distType = HKQuantityType(.distanceWalkingRunning)
        let predicate = HKQuery.predicateForObjects(from: workout)
        let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: true)

        let samples: [HKQuantitySample] = await withCheckedContinuation { continuation in
            let q = HKSampleQuery(
                sampleType: distType,
                predicate: predicate,
                limit: HKObjectQueryNoLimit,
                sortDescriptors: [sort]
            ) { _, results, _ in
                continuation.resume(returning: (results as? [HKQuantitySample]) ?? [])
            }
            store.execute(q)
        }

        // <2 usable samples → sparse/imported workout. No splits (nil = expected).
        guard samples.count >= 2 else { return nil }

        // Also reject the degenerate case where there is effectively one combined sample
        // covering the whole workout (some treadmill/third-party importers write this).
        // Heuristic: if the first (and largest) sample covers >90 % of total workout distance
        // and there are only a handful of samples, treat it as total-only.
        let firstDist = samples[0].quantity.doubleValue(for: .meter())
        let totalFromSamples = samples.reduce(0.0) { $0 + $1.quantity.doubleValue(for: .meter()) }
        if samples.count <= 3, firstDist / max(totalFromSamples, 1) > 0.90 { return nil }

        let mileMeters = 1609.344
        var splits: [WorkoutSplit] = []
        // Totals accumulated so far (across all samples consumed).
        var totalDist: Double = 0
        var totalTime: Double = 0
        // Distance/time at the start of the current in-progress split.
        var splitStartDist: Double = 0
        var splitStartTime: Double = 0
        var nextBoundary: Double = mileMeters
        var splitIndex = 1

        for sample in samples {
            let sampleDist = sample.quantity.doubleValue(for: .meter())
            guard sampleDist > 0 else { continue }

            let sampleDuration = sample.endDate.timeIntervalSince(sample.startDate)
            guard sampleDuration > 0 else { continue }

            // Unconsumed distance/time remaining in this sample.
            var remDist = sampleDist
            var remTime = sampleDuration

            // While-loop: emit one split per mile boundary crossed within this sample.
            // Consume the sample incrementally so a single coarse sample spanning
            // >1 mile correctly emits MULTIPLE consecutive splits (plan rev 18).
            while remDist > 0 && totalDist + remDist >= nextBoundary {
                let need = nextBoundary - totalDist          // meters from current total to boundary
                let frac = remDist > 0 ? (need / remDist) : 0   // fraction of REMAINING sample
                let timeToBoundary = remTime * frac

                totalDist = nextBoundary
                totalTime += timeToBoundary

                let splitDist = totalDist - splitStartDist   // ~1 mile
                let splitTime = totalTime - splitStartTime
                guard splitTime > 0 else { break }

                let pace = splitDist > 0 ? Int((splitTime / (splitDist / mileMeters)).rounded()) : 0
                splits.append(WorkoutSplit(
                    index: splitIndex,
                    distanceMeters: splitDist,
                    durationSec: Int(splitTime.rounded()),
                    paceSecPerMi: pace
                ))

                splitStartDist = totalDist
                splitStartTime = totalTime
                splitIndex += 1
                nextBoundary += mileMeters

                // Consume the used portion from this sample before the next iteration.
                remDist -= need
                remTime -= timeToBoundary
            }

            // Leftover distance/time in this sample goes into the in-progress split.
            totalDist += remDist
            totalTime += remTime
        }

        // Partial final split: distance remaining beyond the last full-mile boundary.
        let partialDist = totalDist - splitStartDist
        if partialDist > 1.0 {   // ignore negligible rounding residue
            let partialTime = totalTime - splitStartTime
            if partialTime > 0 {
                let pace = partialDist > 0 ? Int((partialTime / (partialDist / mileMeters)).rounded()) : 0
                splits.append(WorkoutSplit(
                    index: splitIndex,
                    distanceMeters: partialDist,
                    durationSec: Int(partialTime.rounded()),
                    paceSecPerMi: pace
                ))
            }
        }

        return splits.isEmpty ? nil : splits
    }

    /// Computes average cadence in steps-per-minute from `stepCount` samples for
    /// a run or walk workout. Uses `predicateForObjects(from:)` — NOT a date-range
    /// predicate — to avoid double-counting steps from overlapping samples.
    ///
    /// Returns nil when no steps are found (sparse/GPS-off workouts).
    nonisolated private func fetchAvgCadenceSpm(for workout: HKWorkout) async -> Int? {
        let stepType = HKQuantityType(.stepCount)
        let predicate = HKQuery.predicateForObjects(from: workout)

        let totalSteps: Double = await withCheckedContinuation { continuation in
            let q = HKStatisticsQuery(
                quantityType: stepType,
                quantitySamplePredicate: predicate,
                options: .cumulativeSum
            ) { _, result, _ in
                continuation.resume(returning: result?.sumQuantity()?.doubleValue(for: .count()) ?? 0)
            }
            store.execute(q)
        }

        guard totalSteps > 0 else { return nil }
        let durationMinutes = workout.duration / 60
        guard durationMinutes > 0 else { return nil }
        return Int((totalSteps / durationMinutes).rounded())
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
    /// confirm.
    ///
    /// Matching precedence (highest → lowest):
    ///   1. plannedTime window: if ANY candidate has a "HH:MM" plannedTime, pick
    ///      the one with the smallest |startDate − plannedTime| within ±2 hours.
    ///   2. Closest estimatedDurationMin fallback: used when no candidate has a
    ///      plannedTime (Phase-1 behaviour, preserved for back-compat).
    ///   3. First candidate: when no duration info is present either.
    ///
    /// plannedTime is parsed DST-safely via an explicit Calendar/DateComponents
    /// anchored to the workout's start-day — no actor-isolated `.current` hazard
    /// because `Calendar.current` is read in a nonisolated closure that captures
    /// the already-computed `startDate`.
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

            // A plan is "available" only when both matchedBurnId and suggestedBurnId are
            // absent or empty.  A non-nil, non-empty value in either field means another
            // burn has already claimed (or been suggested for) this plan → skip it.
            func isAvailable(_ data: [String: Any]) -> Bool {
                let matched   = data["matchedBurnId"]   as? String
                let suggested = data["suggestedBurnId"] as? String
                let matchedTaken   = matched   != nil && !matched!.isEmpty
                let suggestedTaken = suggested != nil && !suggested!.isEmpty
                return !matchedTaken && !suggestedTaken
            }

            let candidates = matches.documents.filter { isAvailable($0.data()) }
            guard !candidates.isEmpty else { return }

            // ─── Phase 1: plannedTime time-window matching ───────────────────────────
            // Parse "HH:MM" from the raw Firestore dict into a Date on the workout's
            // start-day using an explicit Calendar + DateComponents. This avoids any
            // actor-isolated Calendar.current hazard in a nonisolated/Sendable closure.
            let workoutStart = workout.startDate
            let twoHours: TimeInterval = 2 * 3600

            func parsePlannedTime(_ timeString: String, onDayOf anchorDate: Date) -> Date? {
                let parts = timeString.split(separator: ":")
                guard parts.count == 2,
                      let hour = Int(parts[0]),
                      let minute = Int(parts[1]),
                      hour >= 0, hour <= 23,
                      minute >= 0, minute <= 59
                else { return nil }

                // Use a static, tz-aware calendar to anchor to the workout's start-day.
                // Calendar.current is value-typed and safe to access from any context.
                var cal = Calendar(identifier: .gregorian)
                cal.timeZone = .current
                var comps = cal.dateComponents([.year, .month, .day], from: anchorDate)
                comps.hour = hour
                comps.minute = minute
                comps.second = 0
                return cal.date(from: comps)
            }

            // Candidates that carry a parseable plannedTime.
            let withPlannedTime: [(QueryDocumentSnapshot, Date)] = candidates.compactMap { doc in
                guard let timeStr = doc.data()["plannedTime"] as? String,
                      let planned = parsePlannedTime(timeStr, onDayOf: workoutStart)
                else { return nil }
                return (doc, planned)
            }

            let chosen: QueryDocumentSnapshot

            if !withPlannedTime.isEmpty {
                // Prefer the candidate within ±2h with the smallest absolute offset.
                let inWindow = withPlannedTime.filter { abs($0.1.timeIntervalSince(workoutStart)) <= twoHours }
                if let best = (inWindow.isEmpty ? withPlannedTime : inWindow)
                    .min(by: { abs($0.1.timeIntervalSince(workoutStart)) < abs($1.1.timeIntervalSince(workoutStart)) }) {
                    chosen = best.0
                } else {
                    chosen = candidates[0]
                }
            } else {
                // ─── Phase 2 fallback: closest estimatedDurationMin ──────────────────
                let actualMinutes = Int((workout.duration / 60).rounded())
                let withDuration = candidates.filter { $0.data()["estimatedDurationMin"] is Int ||
                                                        $0.data()["estimatedDurationMin"] is Double }
                if withDuration.isEmpty {
                    chosen = candidates[0]
                } else {
                    chosen = withDuration.min(by: {
                        let a = ($0.data()["estimatedDurationMin"] as? Double) ??
                                Double(($0.data()["estimatedDurationMin"] as? Int) ?? 0)
                        let b = ($1.data()["estimatedDurationMin"] as? Double) ??
                                Double(($1.data()["estimatedDurationMin"] as? Int) ?? 0)
                        return abs(a - Double(actualMinutes)) < abs(b - Double(actualMinutes))
                    }) ?? candidates[0]
                }
            }

            try await chosen.reference.updateData(["suggestedBurnId": burnId])
        } catch {
            print("Suggest-match error: \(error.localizedDescription)")
        }
    }

    // MARK: - Back-Attach Strength Session

    /// After a new "Strength Training" healthkit burn is written to Firestore, attempt to
    /// link it to a recent, unlinked strength_sessions doc for the same user.
    ///
    /// Strategy (R7, R12, R13):
    ///   - Query strength_sessions by userId over a 3-day window (ordered date desc).
    ///   - Client-side filter: skip docs that already have a non-empty appleBurnId (R13 —
    ///     no Firestore query on the absent field; single-claim guard).
    ///   - Match on TIMESTAMP: createdAt within ±4 hours of the burn's workout startDate (R7).
    ///   - Pick the closest-in-time unclaimed session; updateData(["appleBurnId": burnId])
    ///     — merge semantics keep existing fields intact, userId is preserved (R1).
    ///   - No-op gracefully when no match is found.
    private func backAttachStrengthSession(userId: String, workout: HKWorkout, burnId: String) async {
        // Compute a YYYY-MM-DD cutoff 3 days before the workout start date.
        guard let threeDaysAgo = Calendar.current.date(byAdding: .day, value: -3, to: workout.startDate) else { return }
        let cutoff = Self.dayFormatter.string(from: threeDaysAgo)

        do {
            let snapshot = try await db.collection("strength_sessions")
                .whereField("userId", isEqualTo: userId)
                .whereField("date", isGreaterThanOrEqualTo: cutoff)
                .order(by: "date", descending: true)
                .getDocuments()

            let burnStart = workout.startDate
            let fourHours: TimeInterval = 4 * 3600
            let isoFormatter = Self.isoFormatter

            // Client-side: drop any doc that already has a non-empty appleBurnId (single-claim, R12/R13).
            // Then keep only those whose createdAt timestamp is within ±4h of the burn's start (R7).
            let candidates: [(QueryDocumentSnapshot, TimeInterval)] = snapshot.documents.compactMap { doc in
                let data = doc.data()

                // Single-claim guard: skip already-attached sessions.
                if let existing = data["appleBurnId"] as? String, !existing.isEmpty {
                    return nil
                }

                // Timestamp window: parse createdAt ISO string → Date → |delta| ≤ 4h.
                guard let createdAtStr = data["createdAt"] as? String,
                      let createdAt = isoFormatter.date(from: createdAtStr) else {
                    return nil
                }

                let delta = abs(createdAt.timeIntervalSince(burnStart))
                guard delta <= fourHours else { return nil }

                return (doc, delta)
            }

            guard !candidates.isEmpty else { return }

            // Pick the session closest in time to the burn.
            guard let best = candidates.min(by: { $0.1 < $1.1 }) else { return }

            try await best.0.reference.updateData(["appleBurnId": burnId])
        } catch {
            print("Back-attach strength session error: \(error.localizedDescription)")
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
                "age": FieldValue.delete(),
                "biologicalSex": FieldValue.delete(),
                "bodyMetricsUpdatedAt": FieldValue.delete(),
                "budgetSource": "manual",
            ], merge: true)

            isAuthorized = false
            todaySteps = 0
            todayActiveCalories = 0
            todayBasalCalories = 0
            derivedBasalCalories = 0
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
