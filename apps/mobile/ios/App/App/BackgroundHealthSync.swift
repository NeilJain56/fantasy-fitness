import Foundation
import HealthKit
import Security

/// Background health sync: HealthKit wakes the app when new workouts, sleep, steps or resting heart
/// rate arrive (even when the app is closed), and this uploads the last two local days of raw
/// samples to `/api/ingest/native-raw`. The server runs the same normalizer the app runs, so the
/// scoring rules live in one place. Read-only: nothing is ever written to HealthKit.
final class BackgroundHealthSync {
    static let shared = BackgroundHealthSync()

    struct Config: Codable {
        let apiBaseUrl: String
        let timeZone: String
        let dayResetHour: Int
    }

    /// The only API hosts the sync token is ever sent to (prod and staging). Anything else the web
    /// layer passes is rejected, so a compromised page cannot redirect the token elsewhere.
    static let allowedApiHosts: Set<String> = [
        "app.playscrimmage.com",
        "api.playscrimmage.com",
        "app.fantasyfitness.club",
        "api.fantasyfitness.club",
    ]

    /// `https://<allowed host>` for an allowed origin (optionally with a trailing slash), else nil.
    static func allowedApiOrigin(_ raw: String) -> String? {
        guard let components = URLComponents(string: raw.trimmingCharacters(in: .whitespaces)),
              components.scheme?.lowercased() == "https",
              let host = components.host?.lowercased(), allowedApiHosts.contains(host),
              components.user == nil, components.password == nil,
              components.port == nil || components.port == 443,
              components.path.isEmpty || components.path == "/",
              components.query == nil, components.fragment == nil else {
            return nil
        }
        return "https://\(host)"
    }

    private let store = HKHealthStore()
    private let defaults = UserDefaults.standard
    private let configKey = "ff_bg_sync_config_v1"
    private let lastRunKey = "ff_bg_sync_last_run_v1"
    private let lastResultKey = "ff_bg_sync_last_result_v1"
    private let keychainService = "club.fantasyfitness.app.bg-sync"
    private let keychainAccount = "ingest-token"
    private let queue = DispatchQueue(label: "club.fantasyfitness.bg-sync")
    private var observers: [HKObserverQuery] = []
    private var running = false
    private var pendingCompletions: [() -> Void] = []
    /// Coalesces bursts (a workout save fires workouts, heart rate and steps together).
    private let minimumIntervalSec: TimeInterval = 5 * 60

    private let observedTypes: [(HKSampleType, HKUpdateFrequency)] = {
        var types: [(HKSampleType, HKUpdateFrequency)] = [(HKObjectType.workoutType(), .immediate)]
        if let sleep = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) {
            types.append((sleep, .immediate))
        }
        if let steps = HKObjectType.quantityType(forIdentifier: .stepCount) {
            types.append((steps, .hourly))
        }
        if let resting = HKObjectType.quantityType(forIdentifier: .restingHeartRate) {
            types.append((resting, .hourly))
        }
        return types
    }()

    // MARK: Configuration

    var config: Config? {
        guard let data = defaults.data(forKey: configKey) else { return nil }
        return try? JSONDecoder().decode(Config.self, from: data)
    }

    var isEnabled: Bool { config != nil && readToken() != nil }
    var lastRunAt: String? { defaults.string(forKey: lastRunKey) }
    var lastResult: String? { defaults.string(forKey: lastResultKey) }

    func configure(_ config: Config, token: String) {
        if let data = try? JSONEncoder().encode(config) {
            defaults.set(data, forKey: configKey)
        }
        saveToken(token)
        startIfConfigured()
    }

    func disable() {
        queue.sync {
            for query in observers { store.stop(query) }
            observers.removeAll()
        }
        store.disableAllBackgroundDelivery { _, _ in }
        defaults.removeObject(forKey: configKey)
        defaults.removeObject(forKey: lastRunKey)
        defaults.removeObject(forKey: lastResultKey)
        deleteToken()
    }

    /// Must run in `application(_:didFinishLaunchingWithOptions:)` so background launches by
    /// HealthKit find their observer queries registered.
    func startIfConfigured() {
        guard HKHealthStore.isHealthDataAvailable(), isEnabled else { return }
        queue.sync {
            guard observers.isEmpty else { return }
            for (type, frequency) in observedTypes {
                let query = HKObserverQuery(sampleType: type, predicate: nil) { [weak self] _, completion, error in
                    guard let self, error == nil else {
                        completion()
                        return
                    }
                    self.syncNow(completion: completion)
                }
                store.execute(query)
                observers.append(query)
                store.enableBackgroundDelivery(for: type, frequency: frequency) { _, _ in }
            }
        }
    }

    // MARK: Sync

    /// Runs one upload; `completion` must be called so HealthKit keeps delivering updates.
    func syncNow(force: Bool = false, completion: @escaping () -> Void) {
        queue.async {
            self.pendingCompletions.append(completion)
            if self.running { return }
            if !force, let last = self.lastRunAt.flatMap(Self.parseIso),
               Date().timeIntervalSince(last) < self.minimumIntervalSec {
                self.finish(result: nil)
                return
            }
            guard let config = self.config, let token = self.readToken() else {
                self.finish(result: "not_configured")
                return
            }
            self.running = true
            self.collectAndUpload(config: config, token: token) { result in
                self.queue.async {
                    self.running = false
                    self.finish(result: result)
                }
            }
        }
    }

    private func finish(result: String?) {
        if let result {
            defaults.set(Self.isoFormatter.string(from: Date()), forKey: lastRunKey)
            defaults.set(result, forKey: lastResultKey)
        }
        let completions = pendingCompletions
        pendingCompletions.removeAll()
        completions.forEach { $0() }
    }

    private func collectAndUpload(config: Config, token: String, done: @escaping (String) -> Void) {
        let timeZone = TimeZone(identifier: config.timeZone) ?? .current
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let now = Date()
        let resetHour = max(0, min(12, config.dayResetHour))
        // Start of yesterday's local day (at the league's reset hour), so both days are complete.
        let shiftedNow = now.addingTimeInterval(TimeInterval(-resetHour * 3600))
        let todayStart = calendar.startOfDay(for: shiftedNow)
        guard let yesterdayStart = calendar.date(byAdding: .day, value: -1, to: todayStart) else {
            done("window_error")
            return
        }
        let windowStart = yesterdayStart.addingTimeInterval(TimeInterval(resetHour * 3600))
        // Sleep is read from the evening before so the first day's night is complete.
        let sleepStart = windowStart.addingTimeInterval(-18 * 3600)
        let dayFormatter = DateFormatter()
        dayFormatter.calendar = calendar
        dayFormatter.timeZone = timeZone
        dayFormatter.locale = Locale(identifier: "en_US_POSIX")
        dayFormatter.dateFormat = "yyyy-MM-dd"
        let fromLocalDate = dayFormatter.string(from: yesterdayStart)

        let group = DispatchGroup()
        var steps: [[String: Any]] = []
        var sleep: [[String: Any]] = []
        var workouts: [HKWorkout] = []
        var resting: [[String: Any]] = []
        var readFailed = false
        // HealthKit calls back on its own threads.
        let lock = NSLock()
        func record(_ apply: () -> Void) {
            lock.lock()
            apply()
            lock.unlock()
            group.leave()
        }

        group.enter()
        readSteps(from: windowStart, to: now, anchor: windowStart, calendar: calendar) { result in
            record { if let result { steps = result } else { readFailed = true } }
        }
        group.enter()
        readSleep(from: sleepStart, to: now) { result in
            record { if let result { sleep = result } else { readFailed = true } }
        }
        group.enter()
        readWorkouts(from: windowStart, to: now) { result in
            record { if let result { workouts = result } else { readFailed = true } }
        }
        group.enter()
        readQuantity(.restingHeartRate, from: windowStart, to: now, limit: 50) { result in
            record { if let result { resting = result } else { readFailed = true } }
        }

        group.notify(queue: queue) {
            // Health data is encrypted while the phone is locked: skip rather than upload partial days.
            if readFailed {
                done("health_data_unavailable")
                return
            }
            // Zone 2 counts only inside workouts, so heart rate is read only during each workout.
            self.readWorkoutHeartRate(workouts) { heartRate in
                let body: [String: Any] = [
                    "source": "apple_healthkit",
                    "timeZone": timeZone.identifier,
                    "dayResetHour": resetHour,
                    "fromLocalDate": fromLocalDate,
                    "raw": [
                        "steps": steps,
                        "sleep": sleep,
                        "workouts": workouts.map(Self.workoutPayload),
                        "heartRate": heartRate,
                        "restingHr": resting,
                    ],
                ]
                self.upload(body: body, config: config, token: token, done: done)
            }
        }
    }

    private func upload(body: [String: Any], config: Config, token: String, done: @escaping (String) -> Void) {
        guard let origin = Self.allowedApiOrigin(config.apiBaseUrl),
              let url = URL(string: "\(origin)/api/ingest/native-raw"),
              let data = try? JSONSerialization.data(withJSONObject: body) else {
            done("invalid_request")
            return
        }
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = data
        URLSession.shared.dataTask(with: request) { _, response, error in
            if error != nil {
                done("network_error")
                return
            }
            let status = (response as? HTTPURLResponse)?.statusCode ?? 0
            done(status == 200 ? "ok" : "http_\(status)")
        }.resume()
    }

    // MARK: HealthKit reads

    /// Daily step totals with days starting at `anchor`'s time of day (the league's reset hour).
    /// Steps typed in by hand are left out. Used by the background sync and, through the plugin's
    /// `readSteps`, by the foreground sync (the health plugin can only bucket from midnight).
    func readSteps(from start: Date, to end: Date, anchor: Date, calendar: Calendar,
                   completion: @escaping ([[String: Any]]?) -> Void) {
        guard let type = HKObjectType.quantityType(forIdentifier: .stepCount) else {
            completion([])
            return
        }
        let predicate = NSCompoundPredicate(andPredicateWithSubpredicates: [
            HKQuery.predicateForSamples(withStart: start, end: end, options: []),
            Self.notUserEnteredPredicate,
        ])
        let query = HKStatisticsCollectionQuery(quantityType: type, quantitySamplePredicate: predicate,
                                                options: .cumulativeSum, anchorDate: anchor,
                                                intervalComponents: DateComponents(day: 1))
        query.initialResultsHandler = { _, results, error in
            guard error == nil, let results else {
                completion(nil)
                return
            }
            var buckets: [[String: Any]] = []
            results.enumerateStatistics(from: start, to: end) { stats, _ in
                guard let sum = stats.sumQuantity() else { return }
                buckets.append([
                    "startDate": Self.isoFormatter.string(from: stats.startDate),
                    "endDate": Self.isoFormatter.string(from: stats.endDate),
                    "count": sum.doubleValue(for: .count()),
                ])
            }
            completion(buckets)
        }
        store.execute(query)
    }

    private func readSleep(from start: Date, to end: Date, completion: @escaping ([[String: Any]]?) -> Void) {
        guard let type = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) else {
            completion([])
            return
        }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: [])
        let query = HKSampleQuery(sampleType: type, predicate: predicate, limit: 5000,
                                  sortDescriptors: nil) { _, samples, error in
            guard error == nil else {
                completion(nil)
                return
            }
            let out: [[String: Any]] = (samples as? [HKCategorySample] ?? []).compactMap { sample in
                guard let stage = Self.sleepStage(sample.value) else { return nil }
                var entry = Self.metadata(sample)
                entry["startDate"] = Self.isoFormatter.string(from: sample.startDate)
                entry["endDate"] = Self.isoFormatter.string(from: sample.endDate)
                entry["stage"] = stage
                return entry
            }
            completion(out)
        }
        store.execute(query)
    }

    private func readWorkouts(from start: Date, to end: Date, completion: @escaping ([HKWorkout]?) -> Void) {
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: .strictStartDate)
        let query = HKSampleQuery(sampleType: HKObjectType.workoutType(), predicate: predicate,
                                  limit: 200, sortDescriptors: nil) { _, samples, error in
            guard error == nil else {
                completion(nil)
                return
            }
            completion(samples as? [HKWorkout] ?? [])
        }
        store.execute(query)
    }

    private func readQuantity(_ identifier: HKQuantityTypeIdentifier, from start: Date, to end: Date,
                              limit: Int, completion: @escaping ([[String: Any]]?) -> Void) {
        guard let type = HKObjectType.quantityType(forIdentifier: identifier) else {
            completion([])
            return
        }
        let predicate = HKQuery.predicateForSamples(withStart: start, end: end, options: [])
        let query = HKSampleQuery(sampleType: type, predicate: predicate, limit: limit,
                                  sortDescriptors: nil) { _, samples, error in
            guard error == nil else {
                completion(nil)
                return
            }
            let unit = HKUnit.count().unitDivided(by: .minute())
            let out: [[String: Any]] = (samples as? [HKQuantitySample] ?? []).map { sample in
                var entry = Self.metadata(sample)
                entry["startDate"] = Self.isoFormatter.string(from: sample.startDate)
                entry["endDate"] = Self.isoFormatter.string(from: sample.endDate)
                entry["value"] = sample.quantity.doubleValue(for: unit)
                return entry
            }
            completion(out)
        }
        store.execute(query)
    }

    private func readWorkoutHeartRate(_ workouts: [HKWorkout], completion: @escaping ([[String: Any]]) -> Void) {
        let group = DispatchGroup()
        var all: [[String: Any]] = []
        let lock = NSLock()
        for workout in workouts {
            group.enter()
            readQuantity(.heartRate, from: workout.startDate, to: workout.endDate, limit: 5000) { result in
                lock.lock()
                all.append(contentsOf: result ?? [])
                lock.unlock()
                group.leave()
            }
        }
        group.notify(queue: queue) { completion(Array(all.prefix(20_000))) }
    }

    // MARK: Payload helpers (field names match `@fantasy-fitness/connectors/native-health`)

    /// Start and end of every hand-entered sleep sample and workout in the window, so the
    /// foreground sync (whose health plugin reports no manual-entry flag) can leave them out.
    func readManualEntryWindows(from start: Date, to end: Date, completion: @escaping ([[String: Any]]?) -> Void) {
        let predicate = NSCompoundPredicate(andPredicateWithSubpredicates: [
            HKQuery.predicateForSamples(withStart: start, end: end, options: []),
            NSPredicate(format: "metadata.%K == YES", HKMetadataKeyWasUserEntered),
        ])
        var kinds: [(String, HKSampleType)] = [("workout", HKObjectType.workoutType())]
        if let sleep = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) { kinds.append(("sleep", sleep)) }
        let group = DispatchGroup()
        let lock = NSLock()
        var windows: [[String: Any]] = []
        var failed = false
        for (kind, type) in kinds {
            group.enter()
            let query = HKSampleQuery(sampleType: type, predicate: predicate, limit: 500, sortDescriptors: nil) { _, samples, error in
                lock.lock()
                if error != nil {
                    failed = true
                } else {
                    for sample in samples ?? [] {
                        windows.append([
                            "kind": kind,
                            "startDate": Self.isoFormatter.string(from: sample.startDate),
                            "endDate": Self.isoFormatter.string(from: sample.endDate),
                        ])
                    }
                }
                lock.unlock()
                group.leave()
            }
            store.execute(query)
        }
        group.notify(queue: queue) { completion(failed ? nil : windows) }
    }

    /// Matches samples without HKMetadataKeyWasUserEntered = YES (samples lacking the key match too).
    static let notUserEnteredPredicate = NSPredicate(format: "metadata.%K != YES", HKMetadataKeyWasUserEntered)

    private static func metadata(_ sample: HKSample) -> [String: Any] {
        var entry: [String: Any] = ["sourceName": sample.sourceRevision.source.name]
        if let entered = sample.metadata?[HKMetadataKeyWasUserEntered] as? NSNumber, entered.boolValue {
            entry["wasUserEntered"] = true
        }
        return entry
    }

    private static func workoutPayload(_ workout: HKWorkout) -> [String: Any] {
        var entry = metadata(workout)
        // Same ID the foreground plugin reports, so both paths update one stored workout.
        entry["externalId"] = workout.uuid.uuidString
        entry["type"] = workoutTypeName(workout.workoutActivityType)
        entry["startDate"] = isoFormatter.string(from: workout.startDate)
        entry["endDate"] = isoFormatter.string(from: workout.endDate)
        entry["durationSec"] = Int(workout.duration)
        if let kcal = workout.totalEnergyBurned?.doubleValue(for: .kilocalorie()) {
            entry["activeKcal"] = kcal
        }
        return entry
    }

    /// Matches the foreground plugin's stage names; in-bed and awake samples are dropped.
    private static func sleepStage(_ value: Int) -> String? {
        if #available(iOS 16.0, *) {
            switch value {
            case HKCategoryValueSleepAnalysis.asleepCore.rawValue: return "light"
            case HKCategoryValueSleepAnalysis.asleepDeep.rawValue: return "deep"
            case HKCategoryValueSleepAnalysis.asleepREM.rawValue: return "rem"
            default: break
            }
        }
        // asleepUnspecified (iOS 16+) shares the raw value of the older `asleep` case.
        if value == 1 { return "asleep" }
        return nil
    }

    /// The common types use the foreground plugin's names; others report "other" (scoring ignores type).
    private static func workoutTypeName(_ type: HKWorkoutActivityType) -> String {
        switch type {
        case .running: return "running"
        case .cycling: return "cycling"
        case .walking: return "walking"
        case .swimming: return "swimming"
        case .hiking: return "hiking"
        case .yoga: return "yoga"
        case .traditionalStrengthTraining: return "strengthTraining"
        case .functionalStrengthTraining: return "functionalStrengthTraining"
        case .highIntensityIntervalTraining: return "highIntensityIntervalTraining"
        case .elliptical: return "elliptical"
        case .rowing: return "rowing"
        case .stairClimbing: return "stairClimbing"
        case .pilates: return "pilates"
        case .dance: return "dance"
        case .tennis: return "tennis"
        case .basketball: return "basketball"
        case .soccer: return "soccer"
        default: return "other"
        }
    }

    static let isoFormatter: ISO8601DateFormatter = {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter
    }()

    private static func parseIso(_ value: String) -> Date? { isoFormatter.date(from: value) }

    // MARK: Keychain (the sync token stays readable after first unlock, for background wakes)

    private func saveToken(_ token: String) {
        KeychainStore.set(token, service: keychainService, account: keychainAccount)
    }

    private func readToken() -> String? {
        KeychainStore.get(service: keychainService, account: keychainAccount)
    }

    private func deleteToken() {
        KeychainStore.remove(service: keychainService, account: keychainAccount)
    }
}

/// This-device-only Keychain items (never synced or restored to another phone). Used for the
/// background sync token and, through the plugin, for the web layer's sync token.
enum KeychainStore {
    static func set(_ value: String, service: String, account: String) {
        remove(service: service, account: account)
        let item: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            kSecValueData as String: Data(value.utf8),
        ]
        SecItemAdd(item as CFDictionary, nil)
    }

    static func get(service: String, account: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func remove(service: String, account: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        SecItemDelete(query as CFDictionary)
    }
}
