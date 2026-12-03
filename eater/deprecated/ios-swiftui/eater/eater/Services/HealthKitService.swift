import Foundation
import HealthKit

@Observable @MainActor
final class HealthKitService {
    /// Whether we *assume* Health access: the prompt was answered and the user hasn't
    /// disconnected. HealthKit never reveals per-type read authorization, so this can't
    /// be proof — but it is the right gate for sync work, which must not be blocked
    /// because a probe of three types happened to find no samples.
    var isAuthorized = false
    /// A Health read actually returned data. The only positive proof of access, so it
    /// is what the UI claims a connection on. Never cleared by a failed query — only by
    /// disconnecting or signing out. Set through `recordDataRead()`, never directly
    /// (previews aside).
    var hasReadData = false
    /// What the user is shown as "connected": assumed access *and* data flowing.
    var isConnected: Bool { isAuthorized && hasReadData }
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

    private static let authorizationRequestedKey = "eater.healthkit.authorization-requested"
    private static let explicitlyDisconnectedKey = "eater.healthkit.explicitly-disconnected"
    /// Persisted so a relaunch doesn't flash "not connected" at a user we have already
    /// read data for, while we wait for the first query to come back.
    private static let hasReadDataKey = "eater.healthkit.has-read-data"
    /// Per-user timestamp of the last *successful* multi-day backfill.
    /// Keyed by user so switching accounts doesn't inherit the other one's stamp.
    private static func lastFullSyncKey(userId: String) -> String {
        "eater.healthkit.last-full-sync.\(userId)"
    }

    private let store = HKHealthStore()

    // Launch triggers the same HealthKit work from the scene-phase handler and from
    // TodayView. These collapse the duplicate runs (see `SingleFlight`).
    @ObservationIgnored private let authStateFlight = SingleFlight()
    @ObservationIgnored private let todaySummaryFlight = SingleFlight()
    @ObservationIgnored private let fullSyncFlight = SingleFlight()

    /// Bumped by `reset()`. HealthKit queries run through `withCheckedContinuation` and
    /// so ignore task cancellation; a read started before a sign-out would otherwise
    /// land afterwards and repopulate the previous account's numbers. Every write of
    /// observable state checks the generation it started under.
    @ObservationIgnored private var stateGeneration = 0

    init() {
        let defaults = UserDefaults.standard
        hasRequestedAccess = defaults.bool(forKey: Self.authorizationRequestedKey)
        isAuthorized = hasRequestedAccess && !defaults.bool(forKey: Self.explicitlyDisconnectedKey)
        hasReadData = isAuthorized && defaults.bool(forKey: Self.hasReadDataKey)
    }

    /// True while the work that started at `generation` still owns the state it writes.
    private func isCurrent(_ generation: Int) -> Bool { generation == stateGeneration }

    /// Records that a read came back with data — the one signal that proves access.
    private func recordDataRead() {
        hasReadData = true
        isAuthorized = true
        UserDefaults.standard.set(true, forKey: Self.hasReadDataKey)
    }

    private static let isoFormatter = ISO8601DateFormatter()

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
            isAuthorized = true
            UserDefaults.standard.set(true, forKey: Self.authorizationRequestedKey)
            UserDefaults.standard.set(false, forKey: Self.explicitlyDisconnectedKey)
            // Access just changed — the once-a-day backfill should run now, not tomorrow.
            clearFullSyncStamps()
            // `requestAuthorization` returns cleanly whether the user granted or denied,
            // so the flag above is only an assumption until a read confirms it.
            await checkAuthorizationStatus()
        } catch {
            print("HealthKit authorization error: \(error)")
            self.error = "Unable to connect to Health. Please try again."
        }
    }

    private static var readTypes: Set<HKObjectType> {
        let types: Set<HKObjectType> = [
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

    /// HealthKit never reveals read-authorization status for privacy — it only tells us
    /// whether another prompt is needed, which is the same answer whether the user
    /// granted or denied. We track `hasRequestedAccess` so we know the prompt was shown.
    var hasRequestedAccess = false

    /// Probes the three streams nearly every iPhone user has. Data back proves a read
    /// was granted, so it promotes the connection to "confirmed".
    ///
    /// Nothing back is *not* proof of denial — the same silence covers a user who
    /// granted only sleep or body metrics, and one who simply has no samples. So an
    /// empty probe leaves the assumption alone rather than tearing a working connection
    /// down; only a user who never answered the prompt is marked unauthorized.
    func checkAuthorizationStatus() async {
        guard isAvailable else {
            isAuthorized = false
            return
        }
        let generation = stateGeneration
        let now = Date()
        let start = Calendar.current.date(byAdding: .day, value: -7, to: now)
            ?? Calendar.current.startOfDay(for: now)
        async let steps = fetchSum(type: .stepCount, from: start, to: now)
        async let active = fetchSum(type: .activeEnergyBurned, from: start, to: now)
        async let basal = fetchSum(type: .basalEnergyBurned, from: start, to: now)
        let (s, a, b) = await (steps, active, basal)
        guard isCurrent(generation) else { return }

        if s > 0 || a > 0 || b > 0 {
            recordDataRead()
        } else if !hasRequestedAccess {
            isAuthorized = false
        }
    }

    /// Restores connection state across launches without asking for Health data.
    /// HealthKit only tells us whether another authorization prompt is needed,
    /// not which read types the user enabled.
    func refreshAuthorizationState() async {
        await authStateFlight.run { [weak self] in
            await self?.performAuthorizationStateRefresh()
        }
    }

    private func performAuthorizationStateRefresh() async {
        guard isAvailable else {
            isAuthorized = false
            return
        }
        guard !UserDefaults.standard.bool(forKey: Self.explicitlyDisconnectedKey) else {
            hasRequestedAccess = false
            isAuthorized = false
            return
        }

        let generation = stateGeneration
        let wasAuthorized = isAuthorized
        do {
            let status = try await store.statusForAuthorizationRequest(toShare: [], read: Self.readTypes)
            guard isCurrent(generation) else { return }
            if status == .unnecessary {
                // `.unnecessary` only says the prompt has been answered — it reads the
                // same for a denial, so it establishes the assumption, not a connection.
                // `fetchTodaySummary` (which runs alongside this) confirms it with data.
                hasRequestedAccess = true
                isAuthorized = true
                UserDefaults.standard.set(true, forKey: Self.authorizationRequestedKey)
            } else if !hasRequestedAccess {
                isAuthorized = false
            }
        } catch {
            // A failed status request says nothing about access — probe, and leave an
            // established connection standing.
            await checkAuthorizationStatus()
        }
        guard isCurrent(generation) else { return }

        // Access granted since the last check (e.g. enabled in the Health app while we
        // were backgrounded) — let the once-a-day backfill run again.
        if !wasAuthorized && isAuthorized { clearFullSyncStamps() }
    }

    // MARK: - Sync Status

    /// Saves HealthKit connection status to the Worker-backed settings record.
    func syncConnectionStatus(userId: String) async {
        do {
            let _: HealthSettingsResponse = try await APIClient.sendJSON("/settings", method: "PATCH", body: [
                "budgetSource": isAuthorized ? "healthkit" : "manual",
                "healthKitAuthorized": isAuthorized,
            ], as: HealthSettingsResponse.self)
        } catch {
            print("Failed to sync HealthKit status: \(error.localizedDescription)")
        }
    }

    // MARK: - Read Today's Summary

    /// Reads today's HealthKit numbers. Roughly a dozen queries, so concurrent callers
    /// (the app's activation handler and TodayView both ask on launch) share one run.
    func fetchTodaySummary() async {
        await todaySummaryFlight.run { [weak self] in
            await self?.performTodaySummary()
        }
    }

    private func performTodaySummary() async {
        let generation = stateGeneration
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
        // A sign-out landed while these were in flight — the values belong to an account
        // that is no longer on screen.
        guard isCurrent(generation) else { return }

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
            recordDataRead()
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
        let generation = stateGeneration
        let stats = await currentBodyStats()
        guard isCurrent(generation) else { return }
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

    // MARK: - Multi-Day Backfill Scheduling

    /// True when the multi-day rollup + body-metric backfill hasn't succeeded yet today.
    ///
    /// That backfill is ~11 HealthKit queries per day plus eight body-metric streams and
    /// several uploads — far too heavy for every foreground activation. Today's live
    /// numbers come from `fetchTodaySummary()`; the history only needs a daily pass.
    func isFullSyncDue(userId: String) -> Bool {
        guard let last = UserDefaults.standard.object(forKey: Self.lastFullSyncKey(userId: userId)) as? Date else {
            return true
        }
        return !Calendar.current.isDateInToday(last)
    }

    /// Runs the multi-day rollup + body-metric backfill at most once per calendar day.
    /// Granting (or re-granting) Health access clears the stamp so a fresh connection
    /// backfills immediately. Concurrent callers share one run.
    func syncFullHistoryIfDue(userId: String, dailyDays: Int = 7, bodyDays: Int = 14) async {
        guard isAuthorized, isFullSyncDue(userId: userId) else { return }

        await fullSyncFlight.run { [weak self] in
            guard let self else { return }
            // Re-check inside the flight: a run that finished while we waited for the
            // slot already stamped today.
            guard self.isFullSyncDue(userId: userId) else { return }

            let daily = await self.syncDailyHealth(userId: userId, lastNDays: dailyDays)
            let body = await self.syncBodyMetrics(userId: userId, lastNDays: bodyDays)
            // Only stamp a *successful* pass, so a failed upload retries on the next
            // activation instead of waiting for tomorrow.
            if daily && body {
                UserDefaults.standard.set(Date(), forKey: Self.lastFullSyncKey(userId: userId))
            }
        }
    }

    /// Forget every stored backfill stamp (access granted, or Health disconnected).
    private func clearFullSyncStamps() {
        let defaults = UserDefaults.standard
        for key in defaults.dictionaryRepresentation().keys
        where key.hasPrefix("eater.healthkit.last-full-sync") {
            defaults.removeObject(forKey: key)
        }
    }

    // MARK: - Daily Health Sync

    /// Syncs per-day health rollups for the last `lastNDays` days into `daily_health`.
    /// Returns false only when the upload failed (nothing to send counts as success).
    @discardableResult
    func syncDailyHealth(userId: String, lastNDays: Int = 30) async -> Bool {
        let calendar = Calendar.current
        let now = Date()
        guard let oldestStart = calendar.date(byAdding: .day, value: -(lastNDays - 1), to: calendar.startOfDay(for: now)) else {
            return false
        }

        var cursor = oldestStart
        var days: [[String: Any]] = []
        while cursor <= now {
            let startOfDay = calendar.startOfDay(for: cursor)
            let endOfDay = calendar.date(byAdding: .day, value: 1, to: startOfDay) ?? now
            let queryEnd = min(endOfDay, now)
            let dateKey = DayBoundary.localDateKey(for: startOfDay)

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

            // Skip empty days entirely.
            if data.count > 3 {
                data.removeValue(forKey: "userId")
                days.append(data)
            }

            guard let next = calendar.date(byAdding: .day, value: 1, to: cursor) else { break }
            cursor = next
        }

        guard !days.isEmpty else { return true }
        do {
            let _: HealthSyncResponse = try await APIClient.sendJSON("/health/sync", body: ["dailyHealth": days], as: HealthSyncResponse.self, timeout: 60)
            return true
        } catch {
            print("Failed to sync daily health: \(error.localizedDescription)")
            return false
        }
    }

    // MARK: - Body Metrics Sync

    /// Pulls weight, body fat %, lean mass, and height samples from the last `lastNDays` days,
    /// dedupes via the HealthKit sample UUID, writes to `body_metrics`, and updates the
    /// snapshot fields on `user_settings` (the latest value of each, plus age + biological
    /// sex) that the server reads to derive BMR.
    /// Returns false when any upload failed.
    @discardableResult
    func syncBodyMetrics(userId: String, lastNDays: Int = 90) async -> Bool {
        guard let startDate = Calendar.current.date(byAdding: .day, value: -lastNDays, to: Date()) else { return false }
        let now = Date()
        var succeeded = true

        // Time-series backfill (windowed): write recent samples into body_metrics.
        async let weights = fetchQuantitySamples(type: .bodyMass, from: startDate, to: now)
        async let bodyFats = fetchQuantitySamples(type: .bodyFatPercentage, from: startDate, to: now)
        async let leanMasses = fetchQuantitySamples(type: .leanBodyMass, from: startDate, to: now)
        async let heights = fetchQuantitySamples(type: .height, from: startDate, to: now)

        let (w, bf, lm, h) = await (weights, bodyFats, leanMasses, heights)

        let metrics = bodyMetricPayloads(samples: w, type: .weightKg, unit: "kg")
            + bodyMetricPayloads(samples: bf, type: .bodyFatPct, unit: "pct")
            + bodyMetricPayloads(samples: lm, type: .leanMassKg, unit: "kg")
            + bodyMetricPayloads(samples: h, type: .heightCm, unit: "cm")
        for start in stride(from: 0, to: metrics.count, by: 200) {
            let end = min(start + 200, metrics.count)
            do {
                let _: HealthSyncResponse = try await APIClient.sendJSON(
                    "/health/sync",
                    body: ["bodyMetrics": Array(metrics[start..<end])],
                    as: HealthSyncResponse.self,
                    timeout: 60
                )
            } catch {
                print("Body metric sync error: \(error.localizedDescription)")
                succeeded = false
            }
        }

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
                let _: HealthSettingsResponse = try await APIClient.sendJSON("/settings", method: "PATCH", body: snapshot, as: HealthSettingsResponse.self)
            } catch {
                print("Failed to update user_settings body snapshot: \(error.localizedDescription)")
                succeeded = false
            }
        }

        return succeeded
    }

    private func bodyMetricPayloads(
        samples: [HKQuantitySample],
        type: BodyMetricType,
        unit: String
    ) -> [[String: Any]] {
        samples.compactMap { sample in
            let value: Double
            switch type {
            case .weightKg, .leanMassKg:
                value = sample.quantity.doubleValue(for: .gramUnit(with: .kilo))
            case .bodyFatPct:
                value = sample.quantity.doubleValue(for: .percent()) * 100
            case .heightCm:
                value = sample.quantity.doubleValue(for: .meterUnit(with: .centi))
            }
            guard value.isFinite, value > 0 else { return nil }
            let externalId = sample.uuid.uuidString
            return [
                "id": externalId,
                "type": type.rawValue,
                "value": value,
                "unit": unit,
                "measuredAt": Self.isoFormatter.string(from: sample.endDate),
                "source": "healthkit",
                "externalId": externalId,
            ]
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
        let generation = stateGeneration
        isSyncing = true
        error = nil
        syncedCount = nil

        do {
            let workouts = try await fetchRecentWorkouts()
            var burns: [[String: Any]] = []

            for workout in workouts {
                let externalId = workout.uuid.uuidString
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
                    "id": externalId,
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
                burns.append(burnData)
            }

            if burns.isEmpty {
                guard isCurrent(generation) else { return }
                syncedCount = 0
                isAuthorized = true
            } else {
                let response: HealthSyncResponse = try await APIClient.sendJSON(
                    "/health/sync",
                    body: ["burns": burns],
                    as: HealthSyncResponse.self,
                    timeout: 60
                )
                guard isCurrent(generation) else { return }
                syncedCount = response.synced
                // Workouts came back, so a read was granted.
                recordDataRead()
            }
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

    // MARK: - Disconnect (remove HealthKit-sourced data)

    func disconnect(userId: String) async {
        do {
            try await APIClient.delete("/health")

            hasRequestedAccess = false
            isAuthorized = false
            UserDefaults.standard.set(false, forKey: Self.authorizationRequestedKey)
            UserDefaults.standard.set(true, forKey: Self.explicitlyDisconnectedKey)
            // A later reconnect must backfill again rather than see today's stamp.
            clearFullSyncStamps()
            fullSyncFlight.cancel()
            clearTodayValues()
        } catch {
            print("HealthKit disconnect error: \(error)")
            self.error = "Unable to disconnect Health. Please try again."
        }
    }

    /// Drop today's readings on sign-out / account switch. Authorization belongs to the
    /// device rather than the account, so it is left alone — but the numbers on screen
    /// must not survive into the next session.
    ///
    /// Bumping the generation first is what makes that stick: the in-flight reads are
    /// cancelled, but HealthKit's continuations still resume, so their results are
    /// discarded on the way out rather than landing after this.
    func reset() {
        stateGeneration &+= 1
        todaySummaryFlight.cancel()
        authStateFlight.cancel()
        fullSyncFlight.cancel()
        clearTodayValues()
        error = nil
        syncedCount = nil
        isSyncing = false
    }

    private func clearTodayValues() {
        hasReadData = false
        UserDefaults.standard.set(false, forKey: Self.hasReadDataKey)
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
    }
}

private struct HealthSyncResponse: Decodable {
    let synced: Int
}

private struct HealthSettingsResponse: Decodable {}
