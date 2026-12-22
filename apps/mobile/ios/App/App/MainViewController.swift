import Capacitor
import UIKit

/// Registers the app's own Capacitor plugins (npm plugins register themselves).
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(BackgroundHealthSyncPlugin())
    }
}
