import android.content.Context
import io.sentry.Breadcrumb
import io.sentry.SentryEvent
import io.sentry.ISerializer
import io.sentry.android.core.SentryAndroid
import io.sentry.protocol.SentryTransaction
import org.json.JSONArray
import org.json.JSONObject
import java.io.StringReader
import java.io.StringWriter
import java.net.URLDecoder

// Diagnostic copies only. The operational exception/request is never modified.
internal object TAOSentryPrivacy {
    private const val REDACTED = "[redacted]"
    private val privateField = Regex("address|coldkey|hotkey|publickey|privatekey|secret|mnemonic|seedphrase|password|signature|accountid|walletid|walletname|authorization|cookie|headers|requestbody|responsebody|responsetext|ciphertext|payload|signedtransaction|extrinsichash|transactionhash", RegexOption.IGNORE_CASE)
    private val uuid = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", RegexOption.IGNORE_CASE)
    private val patterns = listOf(
        "(?i)(?:0x[0-9a-f]{40,}|[0-9a-f]{64,})",
        "(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/_-]{43}=?(?![A-Za-z0-9+/_=-])",
        "[1-9A-HJ-NP-Za-km-z]{35,}",
        "[1-9A-HJ-NP-Za-km-z]{4,}(?:…|\\.\\.\\.)[1-9A-HJ-NP-Za-km-z]{4,}",
        "\\{(?:\\s*\"\\d{1,3}\"\\s*:\\s*\\d{1,3}\\s*,?){20,}\\s*\\}",
        "\\[(?:\\s*\\d{1,3}\\s*,){19,}\\s*\\d{1,3}\\s*\\]"
    ).map(::Regex)
    private val escaped = Regex("\\\\u00([0-9a-f]{2})", RegexOption.IGNORE_CASE)
    fun text(value: String): String {
        var result = value
        repeat(3) {
            result = escaped.replace(result) { it.groupValues[1].toInt(16).toChar().toString() }
            result = Regex("(?:%[0-9a-f]{2})+", RegexOption.IGNORE_CASE).replace(result) {
                try { URLDecoder.decode(it.value, "UTF-8") } catch (_: IllegalArgumentException) { REDACTED }
            }
        }
        for (pattern in patterns) result = pattern.replace(result, REDACTED)
        return result
    }
    fun url(value: String): String = text(value).substringBefore('?').substringBefore('#')
        .replace(Regex("(https?://)[^/\\s]*@", RegexOption.IGNORE_CASE), "$1")
    fun clean(value: Any?, depth: Int = 0): Any? {
        if (depth > 20) return REDACTED
        return when (value) {
            is String -> text(value)
            is JSONArray -> {
                val items = (0 until value.length()).map { value.get(it) }
                if (items.size >= 20 && items.all { it is Number && it.toDouble() == it.toInt().toDouble() && it.toInt() in 0..255 }) REDACTED
                else JSONArray(items.map { clean(it, depth + 1) })
            }
            is JSONObject -> {
                val keys = value.keys().asSequence().toList()
                if (keys.size >= 20 && keys.all { key -> key.toIntOrNull() != null && value.opt(key) is Number && value.getInt(key) in 0..255 }) return REDACTED
                val result = JSONObject()
                for (key in keys) {
                    val name = key.lowercase().filter(Char::isLetterOrDigit)
                    if (privateField.containsMatchIn(name)) continue
                    val field = value.get(key)
                    when {
                        name == "user" -> {
                            val id = (field as? JSONObject)?.optString("id")
                            if (id != null && uuid.matches(id)) result.put(text(key), JSONObject().put("id", id))
                        }
                        name == "userid" -> { if (field is String && uuid.matches(field)) result.put(text(key), field) }
                        field is String && listOf("url", "uri", "endpoint").any(name::endsWith) -> result.put(text(key), url(field))
                        else -> result.put(text(key), clean(field, depth + 1))
                    }
                }
                result
            }
            else -> value
        }
    }
    fun <T : Any> scrub(value: T, type: Class<T>, serializer: ISerializer): T? = try {
        val writer = StringWriter()
        serializer.serialize(value, writer)
        serializer.deserialize(StringReader(clean(JSONObject(writer.toString())).toString()), type)
    } catch (_: Exception) {
        // Never send the unfiltered original when the diagnostic serializer fails.
        null
    }
    fun start(context: Context, dsn: String, environment: String, debug: Boolean) {
        if (debug || dsn.isEmpty()) return
        SentryAndroid.init(context) { options ->
            // Legacy envelopes bypass callbacks when replayed from disk. Use a new queue.
            options.cacheDirPath = java.io.File(context.cacheDir, "sentry-privacy-v1").absolutePath
            options.dsn = dsn
            options.environment = environment
            options.isSendDefaultPii = false
            options.isAttachScreenshot = false
            options.isAttachViewHierarchy = false
            options.maxAttachmentSize = 0
            options.logs.isEnabled = false // Existing app logs use the filtered JS pipeline.
            options.addIgnoredExceptionForType(com.facebook.react.common.JavascriptException::class.java)
            options.setBeforeSend { event, _ -> scrub(event, SentryEvent::class.java, options.serializer) }
            options.setBeforeSendTransaction { transaction, _ -> scrub(transaction, SentryTransaction::class.java, options.serializer) }
            options.setBeforeBreadcrumb { crumb, _ -> scrub(crumb, Breadcrumb::class.java, options.serializer) }
        }
    }
}
