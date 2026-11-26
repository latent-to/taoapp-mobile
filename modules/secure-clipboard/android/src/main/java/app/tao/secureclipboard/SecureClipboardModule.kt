package app.tao.secureclipboard

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.PersistableBundle
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Writes a secret to the clipboard the way the OS wants secrets written:
 * marked sensitive on every Android version. The system copy preview hides
 * the text from 13 on, and keyboards that honor the contract (Gboard does)
 * keep it out of their clipboard history on older versions too.
 */
class SecureClipboardModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("SecureClipboard")

    // expireSeconds is an iOS-only pasteboard feature; Android takes it and ignores it.
    Function("setSensitiveString") { text: String, _expireSeconds: Double ->
      // Returning quietly would let JS report a copy that never happened.
      val context = appContext.reactContext
        ?: throw IllegalStateException("No context to reach the clipboard")
      val manager = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
      val clip = ClipData.newPlainText("", text)
      clip.description.extras = PersistableBundle().apply {
        // EXTRA_IS_SENSITIVE is a compile-time String constant, inlined by the
        // compiler — safe to set on every API level (extras exist since 24);
        // consumers that predate the contract simply ignore the key.
        putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
      }
      manager.setPrimaryClip(clip)
    }
  }
}
