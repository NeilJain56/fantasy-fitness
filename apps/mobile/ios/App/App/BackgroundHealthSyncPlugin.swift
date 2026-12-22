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
    ]

    @objc func configure(_ call: CAPPluginCall) {
        guard let apiBaseUrl = call.getString("apiBaseUrl"), !apiBaseUrl.isEmpty,
              let token = call.getString("token"), !token.isEmpty,
              let timeZone = call.getString("timeZone"), TimeZone(identifier: timeZone) != nil else {
            call.reject("apiBaseUrl, token and a valid timeZone are required")
            return
        }
        let config = BackgroundHealthSync.Config(
            apiBaseUrl: apiBaseUrl,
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

    private func statusPayload() -> [String: Any] {
        let sync = BackgroundHealthSync.shared
        var payload: [String: Any] = ["enabled": sync.isEnabled]
        if let lastRunAt = sync.lastRunAt { payload["lastRunAt"] = lastRunAt }
        if let lastResult = sync.lastResult { payload["lastResult"] = lastResult }
        return payload
    }
}
