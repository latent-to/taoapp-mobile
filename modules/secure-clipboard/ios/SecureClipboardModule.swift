import ExpoModulesCore
import UIKit

/**
 Writes a secret to the pasteboard the way the OS wants secrets written:
 always kept off Universal Clipboard, and — when the person has the
 auto-clear setting on — carrying an expiration date, so the OS erases it
 even if the app is long dead by then.
 */
public final class SecureClipboardModule: Module {
  public func definition() -> ModuleDefinition {
    Name("SecureClipboard")

    Function("setSensitiveString") { (text: String, expireSeconds: Double) in
      var options: [UIPasteboard.OptionsKey: Any] = [.localOnly: true]
      if expireSeconds > 0 {
        options[.expirationDate] = Date().addingTimeInterval(expireSeconds)
      }
      UIPasteboard.general.setItems(
        [["public.utf8-plain-text": text]],
        options: options
      )
    }
  }
}
