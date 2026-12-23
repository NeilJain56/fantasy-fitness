import Capacitor
import Foundation

/// JS bridge for `apps/web/src/lib/background-sync.ts`.
@objc(BackgroundHealthSyncPlugin)
public class BackgroundHealthSyncPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BackgroundHealthSyncPlugin"
    public let jsName = "BackgroundHealthSync"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "configure", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "disable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readSteps", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "readManualEntries", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getSecureValue", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setSecureValue", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "removeSecureValue", returnType: CAPPluginReturnPromise),
    ]

    @objc func configure(_ call: CAPPluginCall) {
        guard let apiBaseUrl = call.getString("apiBaseUrl"), !apiBaseUrl.isEmpty,
              let token = call.getString("token"), !token.isEmpty,
              let timeZone = call.getString("timeZone"), TimeZone(identifier: timeZone) != nil else {
            call.reject("apiBaseUrl, token and a valid timeZone are required")
            return
        }
        guard let apiOrigin = BackgroundHealthSync.allowedApiOrigin(apiBaseUrl) else {
            call.reject("apiBaseUrl is not an allowed Scrimmage API origin")
            return
        }
        let config = BackgroundHealthSync.Config(
            apiBaseUrl: apiOrigin,
            timeZone: timeZone,
            dayResetHour: call.getInt("dayResetHour") ?? 0
        )
        BackgroundHealthSync.shared.configure(config, token: token)
        call.resolve(statusPayload())
    }

    @objc func disable(_ call: CAPPluginCall) {
        BackgroundHealthSync.shared.disable()
        call.resolve()
    }

    @objc func status(_ call: CAPPluginCall) {
        call.resolve(statusPayload())
    }

    /// Daily step totals for the foreground sync: days start at `startDate`'s time of day (the
    /// league's reset hour) and hand-entered steps are left out.
    @objc func readSteps(_ call: CAPPluginCall) {
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let plain = ISO8601DateFormatter()
        func parse(_ key: String) -> Date? {
            guard let value = call.getString(key) else { return nil }
            return iso.date(from: value) ?? plain.date(from: value)
        }
        guard let start = parse("startDate"), let end = parse("endDate"), start < end,
              let timeZoneId = call.getString("timeZone"), let timeZone = TimeZone(identifier: timeZoneId) else {
            call.reject("startDate, endDate and a valid timeZone are required")
            return
        }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        BackgroundHealthSync.shared.readSteps(from: start, to: end, anchor: start, calendar: calendar) { buckets in
            guard let buckets else {
                call.reject("Could not read steps")
                return
            }
            call.resolve(["buckets": buckets])
        }
    }

    /// Windows of hand-entered sleep and workouts, for the foreground sync to leave out.
    @objc func readManualEntries(_ call: CAPPluginCall) {
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let plain = ISO8601DateFormatter()
        func parse(_ key: String) -> Date? {
            guard let value = call.getString(key) else { return nil }
            return iso.date(from: value) ?? plain.date(from: value)
        }
        guard let start = parse("startDate"), let end = parse("endDate"), start < end else {
            call.reject("startDate and endDate are required")
            return
        }
        BackgroundHealthSync.shared.readManualEntryWindows(from: start, to: end) { windows in
            guard let windows else {
                call.reject("Could not read manual entries")
                return
            }
            call.resolve(["entries": windows])
        }
    }

    // Keychain-backed values for the web layer (its personal sync token), instead of UserDefaults.
    private static let secureService = "club.fantasyfitness.app.secure"

    private func secureKey(_ call: CAPPluginCall) -> String? {
        guard let key = call.getString("key"), !key.isEmpty, key.count <= 128 else {
            call.reject("key is required")
            return nil
        }
        return key
    }

    @objc func getSecureValue(_ call: CAPPluginCall) {
        guard let key = secureKey(call) else { return }
        if let value = KeychainStore.get(service: Self.secureService, account: key) {
            call.resolve(["value": value])
        } else {
            call.resolve(["value": NSNull()])
        }
    }

    @objc func setSecureValue(_ call: CAPPluginCall) {
        guard let key = secureKey(call) else { return }
        guard let value = call.getString("value") else {
            call.reject("value is required")
            return
        }
        KeychainStore.set(value, service: Self.secureService, account: key)
        call.resolve()
    }

    @objc func removeSecureValue(_ call: CAPPluginCall) {
        guard let key = secureKey(call) else { return }
        KeychainStore.remove(service: Self.secureService, account: key)
        call.resolve()
    }

    private func statusPayload() -> [String: Any] {
        let sync = BackgroundHealthSync.shared
        var payload: [String: Any] = ["enabled": sync.isEnabled]
        if let lastRunAt = sync.lastRunAt { payload["lastRunAt"] = lastRunAt }
        if let lastResult = sync.lastResult { payload["lastResult"] = lastResult }
        return payload
    }
}
