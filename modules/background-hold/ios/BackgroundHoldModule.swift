import ExpoModulesCore
import UIKit

/**
 Holds the OS off while something short must finish: `begin` asks iOS for the
 standard background grace (~30 s after the app leaves the foreground), `end`
 gives it back. iOS enforces the ceiling itself — the expiration handler ends
 the task, so an overrun is suspended, never killed for the hold.
 */
public final class BackgroundHoldModule: Module {
  /// Ends a task exactly once, whoever asks second — the expiration handler or JS.
  /// UIKit treats a second endBackgroundTask for the same identifier as a programming
  /// error, and the two callers race by design.
  private let lock = NSLock()
  private var liveTasks = Set<Int>()

  private func endOnce(_ raw: Int) {
    lock.lock()
    let wasLive = liveTasks.remove(raw) != nil
    lock.unlock()
    guard wasLive else { return }
    UIApplication.shared.endBackgroundTask(UIBackgroundTaskIdentifier(rawValue: raw))
  }

  public func definition() -> ModuleDefinition {
    Name("BackgroundHold")

    Function("begin") { (reason: String) -> Double in
      var raw = -1
      let taskId = UIApplication.shared.beginBackgroundTask(withName: reason) { [weak self] in
        if raw >= 0 { self?.endOnce(raw) }
      }
      guard taskId != .invalid else {
        // -1 travels better than the platform's invalid sentinel, whose raw value is
        // an implementation detail this bridge must not bake into JavaScript.
        return -1
      }
      raw = taskId.rawValue
      self.lock.lock()
      self.liveTasks.insert(raw)
      self.lock.unlock()
      return Double(raw)
    }

    Function("end") { (id: Double) in
      guard id >= 0 else { return }
      self.endOnce(Int(id))
    }
  }
}
