import Foundation
import Sentry

// Only Sentry-owned diagnostics; never operational requests, signing data or storage.
enum TAOSentryPrivacy {
    static let redacted = "[redacted]"
    static let privateField = try! NSRegularExpression(pattern: "address|coldkey|hotkey|publickey|privatekey|secret|mnemonic|seedphrase|password|signature|accountid|walletid|walletname|authorization|cookie|headers|requestbody|responsebody|responsetext|ciphertext|payload|signedtransaction|extrinsichash|transactionhash", options: .caseInsensitive)
    static let uuid = try! NSRegularExpression(pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", options: .caseInsensitive)
    static let patterns = [
        #"(?i)(?:0x[0-9a-f]{40,}|[0-9a-f]{64,})"#,
        #"(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/_-]{43}=?(?![A-Za-z0-9+/_=-])"#,
        // Conservative native match; no new crypto dependency in the crash handler.
        #"[1-9A-HJ-NP-Za-km-z]{35,}"#,
        #"[1-9A-HJ-NP-Za-km-z]{4,}(?:…|\.\.\.)[1-9A-HJ-NP-Za-km-z]{4,}"#,
        #"\{(?:\s*"\d{1,3}"\s*:\s*\d{1,3}\s*,?){20,}\s*\}"#,
        #"\[(?:\s*\d{1,3}\s*,){19,}\s*\d{1,3}\s*\]"#,
    ].map { try! NSRegularExpression(pattern: $0) }
    static let percent = try! NSRegularExpression(pattern: #"(?:%[0-9a-f]{2})+"#, options: .caseInsensitive)
    static let escaped = try! NSRegularExpression(pattern: #"\\u00([0-9a-f]{2})"#, options: .caseInsensitive)
    static func matches(_ regex: NSRegularExpression, _ value: String) -> Bool {
        regex.firstMatch(in: value, range: NSRange(value.startIndex..., in: value)) != nil
    }
    static func text(_ value: String) -> String {
        var result = value
        for _ in 0..<3 {
            for match in escaped.matches(in: result, range: NSRange(result.startIndex..., in: result)).reversed() {
                if let range = Range(match.range, in: result), let hexRange = Range(match.range(at: 1), in: result), let byte = UInt8(result[hexRange], radix: 16) {
                    result.replaceSubrange(range, with: String(UnicodeScalar(byte)))
                }
            }
            for match in percent.matches(in: result, range: NSRange(result.startIndex..., in: result)).reversed() {
                if let range = Range(match.range, in: result) {
                    result.replaceSubrange(range, with: String(result[range]).removingPercentEncoding ?? redacted)
                }
            }
        }
        for pattern in patterns { result = pattern.stringByReplacingMatches(in: result, range: NSRange(result.startIndex..., in: result), withTemplate: redacted) }
        return result
    }
    static func url(_ value: String) -> String {
        let clean = text(value).components(separatedBy: CharacterSet(charactersIn: "?#")).first ?? ""
        return clean.replacingOccurrences(of: #"(?i)(https?://)[^/\s]*@"#, with: "$1", options: .regularExpression)
    }
    static func clean(_ value: Any, depth: Int = 0) -> Any {
        if depth > 20 { return redacted }
        if let string = value as? String { return text(string) }
        if value is Data { return redacted }
        if let array = value as? [Any] {
            if array.count >= 20 && array.allSatisfy({ ($0 as? NSNumber).map { $0.doubleValue == floor($0.doubleValue) && (0...255).contains($0.intValue) } ?? false }) { return redacted }
            return array.map { clean($0, depth: depth + 1) }
        }
        if let dict = value as? [String: Any] {
            if dict.count >= 20 && dict.allSatisfy({ Int($0.key) != nil && ($0.value as? NSNumber).map { (0...255).contains($0.intValue) } == true }) { return redacted }
            var result: [String: Any] = [:]
            for (key, field) in dict {
                let name = key.lowercased().filter { $0.isLetter || $0.isNumber }
                if matches(privateField, name) { continue }
                if name == "user" {
                    if let id = (field as? [String: Any])?["id"] as? String, matches(uuid, id) { result[text(key)] = ["id": id] }
                } else if name == "userid" {
                    if let id = field as? String, matches(uuid, id) { result[text(key)] = id }
                } else if ["url", "uri", "endpoint"].contains(where: name.hasSuffix), let string = field as? String {
                    result[text(key)] = url(string)
                } else { result[text(key)] = clean(field, depth: depth + 1) }
            }
            return result
        }
        return value is NSNumber || value is NSNull ? value : redacted
    }
    static func dictionary(_ value: [String: Any]?) -> [String: Any]? { value.map { clean($0) as? [String: Any] ?? [:] } }
    static func breadcrumb(_ crumb: Breadcrumb) -> Breadcrumb {
        let result = crumb
        result.category = text(crumb.category)
        result.timestamp = crumb.timestamp; result.type = crumb.type.map(text)
        result.origin = crumb.origin.map(text); result.message = crumb.message.map(text)
        result.data = dictionary(crumb.data)
        return result
    }
    static func stack(_ stack: SentryStacktrace?) {
        guard let stack else { return }
        stack.registers = dictionary(stack.registers) as? [String: String] ?? [:]
        for frame in stack.frames {
            frame.fileName = frame.fileName.map(text); frame.function = frame.function.map(text)
            frame.module = frame.module.map(text); frame.package = frame.package.map(text)
            frame.contextLine = frame.contextLine.map(text); frame.preContext = frame.preContext?.map(text)
            frame.postContext = frame.postContext?.map(text); frame.vars = dictionary(frame.vars)
            // Short machine pointers are preserved for symbolication; AccountId32 is not.
            frame.instructionAddress = frame.instructionAddress.map(text)
            frame.imageAddress = frame.imageAddress.map(text); frame.symbolAddress = frame.symbolAddress.map(text)
        }
    }
    static func event(_ event: Event) -> Event? {
        // Native tracing is disabled, as in the RN SDK. Performance events use the
        // JS envelope filter; Cocoa transaction subclasses add fields after beforeSend.
        if event.type == "transaction" { return nil }
        // Keep the RN SDK's duplicate-JS-crash exclusion.
        if event.exceptions?.contains(where: { $0.type?.contains("Unhandled JS Exception") == true || $0.value?.contains("ExceptionsManager.reportException") == true }) == true { return nil }
        if let message = event.message {
            let replacement = SentryMessage(formatted: text(message.formatted))
            replacement.message = message.message.map(text); replacement.params = message.params?.map(text)
            event.message = replacement
        }
        event.user = event.user?.userId.flatMap { matches(uuid, $0) ? User(userId: $0) : nil }
        event.tags = dictionary(event.tags) as? [String: String]; event.extra = dictionary(event.extra)
        event.context = dictionary(event.context) as? [String: [String: Any]]
        event.fingerprint = event.fingerprint?.map(text); event.transaction = event.transaction.map(text)
        event.logger = event.logger.map(text); event.serverName = nil
        event.breadcrumbs = event.breadcrumbs?.map(breadcrumb)
        if let request = event.request {
            request.url = request.url.map(url); request.headers = nil; request.cookies = nil
            request.queryString = nil; request.fragment = nil
        }
        for exception in event.exceptions ?? [] {
            exception.value = exception.value.map(text); exception.type = exception.type.map(text)
            exception.module = exception.module.map(text)
            if let mechanism = exception.mechanism {
                mechanism.type = text(mechanism.type); mechanism.desc = mechanism.desc.map(text)
                mechanism.data = dictionary(mechanism.data); mechanism.helpLink = mechanism.helpLink.map(url)
                if let error = mechanism.meta?.error { error.domain = text(error.domain) }
                mechanism.meta?.signal = dictionary(mechanism.meta?.signal)
                mechanism.meta?.machException = dictionary(mechanism.meta?.machException)
            }
            stack(exception.stacktrace)
        }
        stack(event.stacktrace)
        for thread in event.threads ?? [] { thread.name = thread.name.map(text); stack(thread.stacktrace) }
        for image in event.debugMeta ?? [] { image.codeFile = image.codeFile.map(text) }
        return event
    }
    static func start(dsn: String, environment: String) {
        #if !DEBUG
        guard !dsn.isEmpty else { return }
        SentrySDK.start { options in
            options.dsn = dsn; options.environment = environment
            // Previously serialized envelopes bypass beforeSend. Never drain the legacy queue.
            options.cacheDirectoryPath = (options.cacheDirectoryPath as NSString).appendingPathComponent("tao-privacy-v1")
            options.tracesSampleRate = 0
            options.sendDefaultPii = false; options.attachScreenshot = false; options.attachViewHierarchy = false
            options.enableCaptureFailedRequests = false
            options.maxAttachmentSize = 0
            options.enableMetricKitRawPayload = false
            options.enableLogs = false // App logs use the filtered JS pipeline (logsOrigin: js).
            options.beforeSend = event; options.beforeBreadcrumb = breadcrumb
            options.beforeSendSpan = { span in
                span.operation = text(span.operation); span.spanDescription = span.spanDescription.map(text)
                let data = dictionary(span.data) ?? [:]
                for key in span.data.keys { span.removeData(key: key) }
                for (key, value) in data { span.setData(value: value, key: key) }
                let tags = dictionary(span.tags) as? [String: String] ?? [:]
                for key in span.tags.keys { span.removeTag(key: key) }
                for (key, value) in tags { span.setTag(value: value, key: key) }
                return span
            }
        }
        #endif
    }
}
