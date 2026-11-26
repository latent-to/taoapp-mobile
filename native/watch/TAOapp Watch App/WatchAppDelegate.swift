import WatchKit

final class WatchAppDelegate: NSObject, WKApplicationDelegate {
    func applicationDidFinishLaunching() {
        WatchConnectivityReceiver.shared.start()
    }

    func handle(_ backgroundTasks: Set<WKRefreshBackgroundTask>) {
        WatchConnectivityReceiver.shared.handle(backgroundTasks)
    }
}
