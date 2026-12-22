import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    // MainViewController (not a plain CAPBridgeViewController) registers BackgroundHealthSyncPlugin
    // in capacitorDidLoad; without it, background sync silently never configures.
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        MainViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}
