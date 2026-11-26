import Foundation

/// The one watch snapshot schema, checked the same way on both ends of the link — the
/// iPhone bridge before it sends, the watch before it keeps — and as the phone's own
/// `watch-snapshot.ts` checks it. There is no older schema to read.
enum TAOWatchSnapshotSchema {
    static let version: Int64 = 3
    static let privateKeys = [
        "freeBalanceTao", "freeBalanceUsd", "stakedValueTao", "stakedValueUsd",
        "portfolioTao", "portfolioUsd",
    ]
    static let maxAccounts = 20
    /// Minor-unit places of the codes whose places are not two — the phone's currency
    /// table, mirrored so the watch states a figure exactly as the phone rounded it, never
    /// with the places its own locale's currency happens to use.
    static let minorUnitsByCode: [String: Int] = [
        "bhd": 3, "clp": 0, "jpy": 0, "krw": 0, "kwd": 3, "vnd": 0,
    ]

    static func minorUnits(of code: String) -> Int {
        minorUnitsByCode[code.lowercased()] ?? 2
    }
    static let accountLabelMax = 24
    static let privateMetricTTL: Int64 = 60 * 60 * 1_000

    private static let snapshotKeys: Set<String> = Set([
        "schemaVersion", "publisherId", "revision", "generatedAt", "privacyMode",
        "fiatCode", "taoPriceUsd", "accounts", "accountsTruncated",
    ] + privateKeys)
    private static let accountKeys: Set<String> = Set(["id", "label", "icon"] + privateKeys)
    private static let iconKeys: Set<String> = ["size", "shapes"]
    private static let shapeKeys: Set<String> = ["fill", "polygons"]
    private static let priceKeys: Set<String> = ["valueUsd", "change24hPercent", "observedAt"]
    private static let privateMetricKeys: Set<String> = ["value", "observedAt", "expiresAt"]
    private static let maxIconShapes = 8
    private static let maxIconPolygons = 32
    private static let maxPolygonNumbers = 96

    struct Header {
        let publisherId: String
        let revision: Int64
        let generatedAt: Int64
        let privacyMode: String
    }

    /// The snapshot as a string-keyed dictionary and its header, or nil when anything in it
    /// is not exactly what the schema allows.
    static func validate(_ raw: Any) -> (dictionary: [String: Any], header: Header)? {
        guard let dictionary = stringDictionary(raw),
              Set(dictionary.keys).isSubset(of: snapshotKeys),
              integer(dictionary["schemaVersion"]) == version,
              let publisherId = dictionary["publisherId"] as? String,
              !publisherId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let revision = safeInteger(dictionary["revision"]), revision > 0,
              let generatedAt = safeInteger(dictionary["generatedAt"]),
              let privacyMode = dictionary["privacyMode"] as? String,
              privacyMode == "publicOnly" || privacyMode == "private",
              let fiatCode = dictionary["fiatCode"] as? String,
              // Exactly the phone's /^[a-z]{3}$/: three ASCII bytes, a to z — not any
              // three lower-case letters Unicode knows.
              fiatCode.utf8.count == 3,
              fiatCode.utf8.allSatisfy({ (97...122).contains($0) }) else {
            return nil
        }
        if privacyMode == "publicOnly",
           (privateKeys + ["accounts", "accountsTruncated"]).contains(where: { dictionary[$0] != nil }) {
            return nil
        }
        if let rawPrice = dictionary["taoPriceUsd"] {
            guard let price = stringDictionary(rawPrice),
                  Set(price.keys) == priceKeys,
                  finiteNonnegative(price["valueUsd"]) != nil,
                  finite(price["change24hPercent"]) != nil,
                  let observedAt = safeInteger(price["observedAt"]),
                  observedAt <= generatedAt else { return nil }
        }
        guard validMetrics(in: dictionary, generatedAt: generatedAt) else { return nil }
        if let rawAccounts = dictionary["accounts"] {
            guard let accounts = rawAccounts as? [Any],
                  accounts.count <= maxAccounts,
                  accounts.allSatisfy({ validAccount($0, generatedAt: generatedAt) }) else {
                return nil
            }
        }
        if let truncated = dictionary["accountsTruncated"] {
            guard let flag = truncated as? NSNumber,
                  CFGetTypeID(flag) == CFBooleanGetTypeID(),
                  flag.boolValue else { return nil }
        }
        guard PropertyListSerialization.propertyList(dictionary, isValidFor: .binary) else {
            return nil
        }
        return (
            dictionary,
            Header(
                publisherId: publisherId,
                revision: revision,
                generatedAt: generatedAt,
                privacyMode: privacyMode
            )
        )
    }

    private static func validMetrics(in dictionary: [String: Any], generatedAt: Int64) -> Bool {
        for key in privateKeys {
            guard let rawMetric = dictionary[key] else { continue }
            guard let metric = stringDictionary(rawMetric),
                  Set(metric.keys) == privateMetricKeys,
                  finiteNonnegative(metric["value"]) != nil,
                  let observedAt = safeInteger(metric["observedAt"]),
                  let expiresAt = safeInteger(metric["expiresAt"]),
                  observedAt <= generatedAt,
                  expiresAt > generatedAt,
                  expiresAt >= observedAt,
                  expiresAt <= observedAt + privateMetricTTL else { return false }
        }
        return true
    }

    private static func validAccount(_ raw: Any, generatedAt: Int64) -> Bool {
        guard let account = stringDictionary(raw),
              Set(account.keys).isSubset(of: accountKeys),
              let id = account["id"] as? String,
              !id.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let label = account["label"] as? String,
              label.unicodeScalars.count <= accountLabelMax,
              let icon = account["icon"],
              validIcon(icon) else { return false }
        return validMetrics(in: account, generatedAt: generatedAt)
    }

    private static func validIcon(_ raw: Any) -> Bool {
        guard let icon = stringDictionary(raw),
              Set(icon.keys) == iconKeys,
              let size = finiteNonnegative(icon["size"]), size > 0,
              let shapes = icon["shapes"] as? [Any],
              shapes.count <= maxIconShapes else { return false }
        return shapes.allSatisfy { rawShape in
            guard let shape = stringDictionary(rawShape),
                  Set(shape.keys) == shapeKeys,
                  let fill = shape["fill"] as? String,
                  color(fill) != nil,
                  let polygons = shape["polygons"] as? [Any],
                  polygons.count <= maxIconPolygons else { return false }
            return polygons.allSatisfy { rawPolygon in
                guard let polygon = rawPolygon as? [Any],
                      polygon.count >= 6,
                      polygon.count <= maxPolygonNumbers,
                      polygon.count % 2 == 0 else { return false }
                return polygon.allSatisfy { finite($0) != nil }
            }
        }
    }

    /// `#rrggbb` or `#rrggbbaa` as red, green, blue and alpha in 0…1.
    static func color(_ hex: String) -> (red: Double, green: Double, blue: Double, alpha: Double)? {
        guard hex.hasPrefix("#") else { return nil }
        let digits = String(hex.dropFirst())
        guard digits.count == 6 || digits.count == 8,
              digits.allSatisfy({ $0.isHexDigit }),
              let value = UInt64(digits, radix: 16) else { return nil }
        let channels = digits.count == 8 ? value : (value << 8) | 0xff
        return (
            red: Double((channels >> 24) & 0xff) / 255,
            green: Double((channels >> 16) & 0xff) / 255,
            blue: Double((channels >> 8) & 0xff) / 255,
            alpha: Double(channels & 0xff) / 255
        )
    }

    static func stringDictionary(_ raw: Any) -> [String: Any]? {
        guard let dictionary = raw as? NSDictionary else { return nil }
        var result: [String: Any] = [:]
        for (key, value) in dictionary {
            guard let stringKey = key as? String else { return nil }
            result[stringKey] = value
        }
        return result
    }

    static func integer(_ raw: Any?) -> Int64? {
        guard let number = raw as? NSNumber,
              CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        let value = number.doubleValue
        guard value.isFinite, value.rounded() == value,
              value >= Double(Int64.min), value <= Double(Int64.max) else { return nil }
        return number.int64Value
    }

    static func safeInteger(_ raw: Any?) -> Int64? {
        guard let value = integer(raw), value >= 0,
              Double(value) <= 9_007_199_254_740_991 else { return nil }
        return value
    }

    static func finite(_ raw: Any?) -> Double? {
        guard let number = raw as? NSNumber,
              CFGetTypeID(number) != CFBooleanGetTypeID(),
              number.doubleValue.isFinite else { return nil }
        return number.doubleValue
    }

    static func finiteNonnegative(_ raw: Any?) -> Double? {
        guard let value = finite(raw), value >= 0 else { return nil }
        return value
    }
}
