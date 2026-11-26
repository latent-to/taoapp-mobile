import Darwin
import Foundation

enum TAOWatchSnapshotSource {
    case applicationContext
    case privacyClear
}

struct TAOWatchPriceMetric {
    let valueUsd: Double
    let change24hPercent: Double
    let observedAt: Int64
}

struct TAOWatchPrivateMetric {
    let value: Double
    let observedAt: Int64
    let expiresAt: Int64
}

/// One account as the watch shows it: its name, its identicon's shapes, its figures.
struct TAOWatchAccount {
    let id: String
    let label: String
    let iconSize: Double
    /// Each fill colour with its outlines, flat [x0, y0, x1, y1, …] lists.
    let iconShapes: [(fill: String, polygons: [[Double]])]
    let metrics: [String: TAOWatchPrivateMetric]
}

struct TAOWatchSnapshot {
    static let privateKeys = TAOWatchSnapshotSchema.privateKeys

    let dictionary: [String: Any]
    let identity: TAOWatchConnectivityPolicy.Identity
    let privacyMode: String

    /// The currency every *Usd figure was sent in; the schema guarantees it is present.
    var fiatCode: String {
        dictionary["fiatCode"] as? String ?? "usd"
    }

    var price: TAOWatchPriceMetric? {
        guard let metric = dictionary["taoPriceUsd"] as? NSDictionary,
              let value = (metric["valueUsd"] as? NSNumber)?.doubleValue,
              let change = (metric["change24hPercent"] as? NSNumber)?.doubleValue,
              let observedAt = Self.integer(metric["observedAt"]) else { return nil }
        return .init(
            valueUsd: value,
            change24hPercent: change,
            observedAt: observedAt
        )
    }

    var priceObservedAt: Int64? {
        price?.observedAt
    }

    func privateMetric(_ key: String) -> TAOWatchPrivateMetric? {
        Self.metric(key, in: dictionary)
    }

    /// Every shown account, in the phone's order.
    var accounts: [TAOWatchAccount] {
        (dictionary["accounts"] as? [Any] ?? []).compactMap { raw in
            guard let account = TAOWatchSnapshotSchema.stringDictionary(raw),
                  let id = account["id"] as? String,
                  let label = account["label"] as? String,
                  let icon = account["icon"].flatMap(TAOWatchSnapshotSchema.stringDictionary),
                  let size = TAOWatchSnapshotSchema.finite(icon["size"]),
                  let shapes = icon["shapes"] as? [Any] else { return nil }
            return TAOWatchAccount(
                id: id,
                label: label,
                iconSize: size,
                iconShapes: shapes.compactMap { rawShape in
                    // Read the way the schema validates it (WatchSnapshotSchema): the list,
                    // then each polygon — so the decoder takes exactly what passed validation.
                    guard let shape = TAOWatchSnapshotSchema.stringDictionary(rawShape),
                          let fill = shape["fill"] as? String,
                          let polygons = shape["polygons"] as? [Any] else { return nil }
                    return (
                        fill: fill,
                        polygons: polygons.compactMap { rawPolygon in
                            (rawPolygon as? [Any])?.compactMap(TAOWatchSnapshotSchema.finite)
                        }
                    )
                },
                metrics: Dictionary(uniqueKeysWithValues: Self.privateKeys.compactMap { key in
                    Self.metric(key, in: account).map { (key, $0) }
                })
            )
        }
    }

    /// Every private figure's expiry: the portfolio's and each account's, keyed apart.
    private var keyedExpiries: [String: Int64] {
        var expiries: [String: Int64] = [:]
        for key in Self.privateKeys {
            if let expiry = Self.metric(key, in: dictionary)?.expiresAt { expiries[key] = expiry }
        }
        for account in dictionary["accounts"] as? [Any] ?? [] {
            guard let fields = TAOWatchSnapshotSchema.stringDictionary(account),
                  let id = fields["id"] as? String else { continue }
            for key in Self.privateKeys {
                if let expiry = Self.metric(key, in: fields)?.expiresAt {
                    expiries["accounts.\(id).\(key)"] = expiry
                }
            }
        }
        return expiries
    }

    var privateExpiries: [Int64] {
        Array(keyedExpiries.values)
    }

    func effectivePrivateExpiries(localPrivateExpiresAt: Int64) -> [String: Int64] {
        keyedExpiries.mapValues { min($0, localPrivateExpiresAt) }
    }

    func redacted(at now: Int64, localPrivateExpiresAt: Int64) -> TAOWatchSnapshot {
        let expired = { (fields: [String: Any], key: String) -> Bool in
            guard let expiresAt = Self.metric(key, in: fields)?.expiresAt else { return false }
            return min(expiresAt, localPrivateExpiresAt) <= now
        }
        var redacted = dictionary
        for key in Self.privateKeys where expired(redacted, key) {
            redacted.removeValue(forKey: key)
        }
        // An account keeps its place and its figures that are still fresh; one with none left
        // shows dashes. Names live only as long as some private figure does: with none fresh
        // anywhere, every account, name and icon goes and the snapshot is public again.
        let accounts: [[String: Any]] = (redacted["accounts"] as? [Any] ?? []).compactMap { raw in
            guard var account = TAOWatchSnapshotSchema.stringDictionary(raw) else { return nil }
            for key in Self.privateKeys where expired(account, key) {
                account.removeValue(forKey: key)
            }
            return account
        }
        let anyFresh = Self.privateKeys.contains(where: { redacted[$0] != nil })
            || accounts.contains { account in Self.privateKeys.contains { account[$0] != nil } }
        if anyFresh, !accounts.isEmpty {
            redacted["accounts"] = accounts
        } else {
            redacted.removeValue(forKey: "accounts")
            redacted.removeValue(forKey: "accountsTruncated")
        }
        if !anyFresh {
            redacted["privacyMode"] = "publicOnly"
        }
        if let decoded = Self.decode(redacted) {
            return decoded
        }

        // Removing fields must never make a valid snapshot unsafe. If a future
        // schema change violates that assumption, fail closed to identity-only
        // public state instead of returning the private source dictionary.
        let publicOnly: [String: Any] = [
            "schemaVersion": TAOWatchSnapshotSchema.version,
            "publisherId": identity.publisherId,
            "revision": identity.revision,
            "generatedAt": identity.generatedAt,
            "privacyMode": "publicOnly",
            // The schema requires the currency; the fallback keeps the one it came with.
            "fiatCode": fiatCode,
        ]
        return TAOWatchSnapshot(
            dictionary: publicOnly,
            identity: identity,
            privacyMode: "publicOnly"
        )
    }

    func privacyCleared() -> TAOWatchSnapshot {
        var cleared = dictionary
        Self.privateKeys.forEach { cleared.removeValue(forKey: $0) }
        cleared.removeValue(forKey: "accounts")
        cleared.removeValue(forKey: "accountsTruncated")
        cleared["privacyMode"] = "publicOnly"
        return Self.decode(cleared) ?? TAOWatchSnapshot(
            dictionary: [
                "schemaVersion": TAOWatchSnapshotSchema.version,
                "publisherId": identity.publisherId,
                "revision": identity.revision,
                "generatedAt": identity.generatedAt,
                "privacyMode": "publicOnly",
                "fiatCode": fiatCode,
            ],
            identity: identity,
            privacyMode: "publicOnly"
        )
    }

    func materiallyEquals(_ other: TAOWatchSnapshot) -> Bool {
        var left = dictionary
        var right = other.dictionary
        for key in ["publisherId", "revision", "generatedAt"] {
            left.removeValue(forKey: key)
            right.removeValue(forKey: key)
        }
        return NSDictionary(dictionary: left).isEqual(to: right)
    }

    static func decode(_ raw: Any) -> TAOWatchSnapshot? {
        guard let (dictionary, header) = TAOWatchSnapshotSchema.validate(raw) else { return nil }
        return TAOWatchSnapshot(
            dictionary: dictionary,
            identity: .init(
                publisherId: header.publisherId,
                revision: header.revision,
                generatedAt: header.generatedAt
            ),
            privacyMode: header.privacyMode
        )
    }

    private static func metric(_ key: String, in fields: [String: Any]) -> TAOWatchPrivateMetric? {
        guard privateKeys.contains(key),
              let metric = fields[key] as? NSDictionary,
              let value = (metric["value"] as? NSNumber)?.doubleValue,
              let observedAt = integer(metric["observedAt"]),
              let expiresAt = integer(metric["expiresAt"]) else { return nil }
        return .init(value: value, observedAt: observedAt, expiresAt: expiresAt)
    }

    static func identity(from raw: Any) -> TAOWatchConnectivityPolicy.Identity? {
        guard let dictionary = stringDictionary(raw),
              let publisherId = dictionary["publisherId"] as? String,
              !publisherId.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let revision = safeInteger(dictionary["revision"]), revision > 0,
              let generatedAt = safeInteger(dictionary["generatedAt"]) else {
            return nil
        }
        return .init(
            publisherId: publisherId,
            revision: revision,
            generatedAt: generatedAt
        )
    }

    fileprivate static func stringDictionary(_ raw: Any) -> [String: Any]? {
        TAOWatchSnapshotSchema.stringDictionary(raw)
    }

    fileprivate static func integer(_ raw: Any?) -> Int64? {
        TAOWatchSnapshotSchema.integer(raw)
    }

    fileprivate static func safeInteger(_ raw: Any?) -> Int64? {
        TAOWatchSnapshotSchema.safeInteger(raw)
    }
}

enum TAOWatchSnapshotAcceptance {
    case accepted(snapshot: TAOWatchSnapshot, materiallyChanged: Bool)
    case sanitized(snapshot: TAOWatchSnapshot?, materiallyChanged: Bool)
    case rejectedMalformed
    case rejectedStale
}

enum TAOWatchSnapshotReadResult {
    case available(snapshot: TAOWatchSnapshot, acceptedAt: Int64)
    case unavailable
    case corrupted
    case unsupported
}

struct TAOWatchSnapshotReadOutcome {
    let result: TAOWatchSnapshotReadResult
    let cacheSanitized: Bool
}

final class TAOWatchSnapshotStore {
    static let appGroupIdentifier = "group.app.tao.ios.watchkitapp"
    static let shared = TAOWatchSnapshotStore(appGroupIdentifier: appGroupIdentifier)
    static let privateLocalLifetime: Int64 = 60 * 60 * 1_000
    static let futureSourceTolerance: Int64 = 5 * 60 * 1_000

    private let snapshotURL: URL
    private let lockURL: URL

    private enum LoadedCache {
        case available(snapshot: TAOWatchSnapshot, acceptedAt: Int64)
        case unavailable
        case corrupted(identity: TAOWatchConnectivityPolicy.Identity?)
        case unsupported(identity: TAOWatchConnectivityPolicy.Identity?)

        var identity: TAOWatchConnectivityPolicy.Identity? {
            switch self {
            case let .available(snapshot, acceptedAt):
                return .init(
                    publisherId: snapshot.identity.publisherId,
                    revision: snapshot.identity.revision,
                    generatedAt: min(snapshot.identity.generatedAt, acceptedAt)
                )
            case let .corrupted(identity), let .unsupported(identity):
                return identity
            case .unavailable:
                return nil
            }
        }
    }

    convenience init?(appGroupIdentifier: String) {
        guard let container = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: appGroupIdentifier
        ) else { return nil }
        self.init(directoryURL: container)
    }

    init?(directoryURL: URL) {
        do {
            try FileManager.default.createDirectory(
                at: directoryURL,
                withIntermediateDirectories: true
            )
            // The file an earlier build wrote: a schema-1 snapshot left in it reads as
            // unsupported and is removed, so no older private figures outlive the update.
            snapshotURL = directoryURL.appendingPathComponent("watch-snapshot-v1.plist")
            lockURL = directoryURL.appendingPathComponent("watch-snapshot-v1.lock")
            if !FileManager.default.fileExists(atPath: lockURL.path) {
                guard FileManager.default.createFile(atPath: lockURL.path, contents: Data()) else {
                    return nil
                }
            }
        } catch {
            return nil
        }
    }

    func accept(
        _ raw: Any,
        source: TAOWatchSnapshotSource,
        now: Int64
    ) -> TAOWatchSnapshotAcceptance {
        guard let candidate = TAOWatchSnapshot.decode(raw),
              source != .privacyClear || candidate.privacyMode == "publicOnly" else {
            return .rejectedMalformed
        }
        return withLock(defaultValue: .rejectedMalformed) {
            let loaded = loadUnlocked(now: now)
            let current: TAOWatchSnapshot?
            let currentAcceptedAt: Int64?
            if case let .available(snapshot, acceptedAt) = loaded {
                current = snapshot.redacted(
                    at: now,
                    localPrivateExpiresAt: acceptedAt + Self.privateLocalLifetime
                )
                currentAcceptedAt = acceptedAt
            } else {
                current = nil
                currentAcceptedAt = nil
            }
            let policySource: TAOWatchConnectivityPolicy.IncomingSource =
                source == .applicationContext ? .applicationContext : .privacyClear
            let shouldAccept = TAOWatchConnectivityPolicy.shouldAccept(
                current: loaded.identity,
                candidate: candidate.identity,
                source: policySource
            )
            let currentIdentity = loaded.identity
            let isMonotonicSamePublisherClear = source == .privacyClear &&
                currentIdentity?.publisherId == candidate.identity.publisherId &&
                candidate.identity.revision > (currentIdentity?.revision ?? Int64.max)
            guard candidate.identity.generatedAt <= now + Self.futureSourceTolerance ||
                    isMonotonicSamePublisherClear else {
                return sanitizeRejectedCache(
                    loaded: loaded,
                    current: current,
                    currentAcceptedAt: currentAcceptedAt,
                    source: source
                ) ?? .rejectedMalformed
            }
            guard shouldAccept else {
                return sanitizeRejectedCache(
                    loaded: loaded,
                    current: current,
                    currentAcceptedAt: currentAcceptedAt,
                    source: source
                ) ?? .rejectedStale
            }
            let stored = candidate.redacted(
                at: now,
                localPrivateExpiresAt: now + Self.privateLocalLifetime
            )
            let currentPrivateExpiries = current?.effectivePrivateExpiries(
                localPrivateExpiresAt: (currentAcceptedAt ?? now) + Self.privateLocalLifetime
            ) ?? [:]
            let storedPrivateExpiries = stored.effectivePrivateExpiries(
                localPrivateExpiresAt: now + Self.privateLocalLifetime
            )
            let localDeadlineChanged = currentPrivateExpiries != storedPrivateExpiries
            let materiallyChanged = current.map {
                !$0.materiallyEquals(stored) || localDeadlineChanged
            } ?? true
            do {
                try writeUnlocked(stored.dictionary, acceptedAt: now)
                return .accepted(snapshot: stored, materiallyChanged: materiallyChanged)
            } catch {
                return .rejectedMalformed
            }
        }
    }

    func read(at now: Int64) -> TAOWatchSnapshot? {
        guard case let .available(snapshot, _) = readOutcome(at: now).result else { return nil }
        return snapshot
    }

    func readResult(at now: Int64) -> TAOWatchSnapshotReadResult {
        readOutcome(at: now).result
    }

    func readOutcome(at now: Int64) -> TAOWatchSnapshotReadOutcome {
        withLock(
            defaultValue: .init(result: .corrupted, cacheSanitized: false)
        ) {
            switch loadUnlocked(now: now) {
            case let .available(snapshot, acceptedAt):
                let redacted = snapshot.redacted(
                    at: now,
                    localPrivateExpiresAt: acceptedAt + Self.privateLocalLifetime
                )
                if !snapshot.materiallyEquals(redacted) || snapshot.privacyMode != redacted.privacyMode {
                    do {
                        try writeUnlocked(redacted.dictionary, acceptedAt: acceptedAt)
                    } catch {
                        return .init(result: .corrupted, cacheSanitized: false)
                    }
                    return .init(
                        result: .available(snapshot: redacted, acceptedAt: acceptedAt),
                        cacheSanitized: true
                    )
                }
                return .init(
                    result: .available(snapshot: redacted, acceptedAt: acceptedAt),
                    cacheSanitized: false
                )
            case .unavailable:
                return .init(result: .unavailable, cacheSanitized: false)
            case .corrupted:
                do {
                    try removeUnlocked()
                    return .init(result: .corrupted, cacheSanitized: true)
                } catch {
                    return .init(result: .corrupted, cacheSanitized: false)
                }
            case .unsupported:
                do {
                    try removeUnlocked()
                    return .init(result: .unsupported, cacheSanitized: true)
                } catch {
                    return .init(result: .unsupported, cacheSanitized: false)
                }
            }
        }
    }

    private func loadUnlocked(now: Int64) -> LoadedCache {
        guard FileManager.default.fileExists(atPath: snapshotURL.path) else {
            return .unavailable
        }
        guard let data = try? Data(contentsOf: snapshotURL),
              let raw = try? PropertyListSerialization.propertyList(
                from: data,
                options: [],
                format: nil
              ) else { return .corrupted(identity: nil) }
        guard let envelope = TAOWatchSnapshot.stringDictionary(raw),
              Set(envelope.keys) == Set(["snapshot", "acceptedAt"]),
              let acceptedAt = TAOWatchSnapshot.safeInteger(envelope["acceptedAt"]),
              acceptedAt <= now + Self.futureSourceTolerance,
              let rawSnapshot = envelope["snapshot"] else {
            return classifyInvalid(raw)
        }
        let identity = TAOWatchSnapshot.identity(from: rawSnapshot)
        if let dictionary = TAOWatchSnapshot.stringDictionary(rawSnapshot),
           let schemaVersion = TAOWatchSnapshot.integer(dictionary["schemaVersion"]),
           schemaVersion != TAOWatchSnapshotSchema.version {
            return .unsupported(identity: identity)
        }
        guard let snapshot = TAOWatchSnapshot.decode(rawSnapshot) else {
            return .corrupted(identity: identity)
        }
        return .available(snapshot: snapshot, acceptedAt: acceptedAt)
    }

    private func classifyInvalid(_ raw: Any) -> LoadedCache {
        let candidateRaw = TAOWatchSnapshot.stringDictionary(raw)?["snapshot"] ?? raw
        let identity = TAOWatchSnapshot.identity(from: candidateRaw)
        if let dictionary = TAOWatchSnapshot.stringDictionary(candidateRaw),
           let schemaVersion = TAOWatchSnapshot.integer(dictionary["schemaVersion"]),
           schemaVersion != TAOWatchSnapshotSchema.version {
            return .unsupported(identity: identity)
        }
        return .corrupted(identity: identity)
    }

    private func sanitizeRejectedCache(
        loaded: LoadedCache,
        current: TAOWatchSnapshot?,
        currentAcceptedAt: Int64?,
        source: TAOWatchSnapshotSource
    ) -> TAOWatchSnapshotAcceptance? {
        do {
            if let current, let currentAcceptedAt {
                try writeUnlocked(current.dictionary, acceptedAt: currentAcceptedAt)
                return nil
            }
            if case .unavailable = loaded {
                return nil
            }
            try removeUnlocked()
            return .sanitized(snapshot: nil, materiallyChanged: true)
        } catch {
            return .rejectedMalformed
        }
    }

    private func removeUnlocked() throws {
        guard FileManager.default.fileExists(atPath: snapshotURL.path) else { return }
        try FileManager.default.removeItem(at: snapshotURL)
    }

    private func writeUnlocked(_ dictionary: [String: Any], acceptedAt: Int64) throws {
        let data = try PropertyListSerialization.data(
            fromPropertyList: [
                "snapshot": dictionary,
                "acceptedAt": acceptedAt,
            ],
            format: .binary,
            options: 0
        )
        try data.write(to: snapshotURL, options: .atomic)
    }

    private func withLock<T>(defaultValue: T, _ body: () -> T) -> T {
        guard let handle = try? FileHandle(forUpdating: lockURL) else { return defaultValue }
        defer { try? handle.close() }
        guard flock(handle.fileDescriptor, LOCK_EX) == 0 else { return defaultValue }
        defer { flock(handle.fileDescriptor, LOCK_UN) }
        return body()
    }
}

enum TAOWatchTimelineState: Equatable {
    case current
    case stale
    case offline
    case unavailable
    case corrupted
    case unsupported
    case placeholder
}

struct TAOWatchTimelineDecision {
    static let currentWindow: Int64 = 15 * 60 * 1_000
    static let currentRefresh: Int64 = 15 * 60 * 1_000
    static let staleRefresh: Int64 = 60 * 60 * 1_000

    let date: Int64
    let state: TAOWatchTimelineState
    let snapshot: TAOWatchSnapshot?
    let publicObservedAt: Int64?

    init(
        date: Int64,
        state: TAOWatchTimelineState,
        snapshot: TAOWatchSnapshot?,
        publicObservedAt: Int64? = nil
    ) {
        self.date = date
        self.state = state
        self.snapshot = snapshot
        self.publicObservedAt = publicObservedAt
    }
}

enum TAOWatchTimelinePolicy {
    static func decision(
        readResult: TAOWatchSnapshotReadResult,
        at now: Int64
    ) -> TAOWatchTimelineDecision {
        let snapshot: TAOWatchSnapshot
        let acceptedAt: Int64
        switch readResult {
        case let .available(value, localAcceptedAt):
            snapshot = value
            acceptedAt = localAcceptedAt
        case .unavailable:
            return .init(date: now, state: .unavailable, snapshot: nil)
        case .corrupted:
            return .init(date: now, state: .corrupted, snapshot: nil)
        case .unsupported:
            return .init(date: now, state: .unsupported, snapshot: nil)
        }
        let localPrivateExpiresAt = acceptedAt + TAOWatchSnapshotStore.privateLocalLifetime
        guard let sourceObservedAt = snapshot.priceObservedAt else {
            return .init(
                date: now,
                state: .offline,
                snapshot: snapshot.redacted(
                    at: now,
                    localPrivateExpiresAt: localPrivateExpiresAt
                )
            )
        }
        let observedAt = min(sourceObservedAt, acceptedAt)
        let state: TAOWatchTimelineState =
            now <= observedAt + TAOWatchTimelineDecision.currentWindow ? .current : .stale
        return .init(
            date: now,
            state: state,
            snapshot: snapshot.redacted(
                at: now,
                localPrivateExpiresAt: localPrivateExpiresAt
            ),
            publicObservedAt: observedAt
        )
    }

    static func timeline(
        readResult: TAOWatchSnapshotReadResult,
        from now: Int64
    ) -> [TAOWatchTimelineDecision] {
        guard case let .available(snapshot, acceptedAt) = readResult else {
            return [decision(readResult: readResult, at: now)]
        }
        var dates = Set([now])
        if let sourceObservedAt = snapshot.priceObservedAt {
            let observedAt = min(sourceObservedAt, acceptedAt)
            let staleAt = observedAt + TAOWatchTimelineDecision.currentWindow + 1
            if staleAt > now { dates.insert(staleAt) }
        }
        let localPrivateExpiresAt = acceptedAt + TAOWatchSnapshotStore.privateLocalLifetime
        for sourceExpiry in snapshot.privateExpiries {
            let expiry = min(sourceExpiry, localPrivateExpiresAt)
            if expiry > now { dates.insert(expiry) }
        }
        return dates.sorted().map {
            decision(
                readResult: .available(snapshot: snapshot, acceptedAt: acceptedAt),
                at: $0
            )
        }
    }

    static func nextReload(after now: Int64, decisions: [TAOWatchTimelineDecision]) -> Int64 {
        let futureBoundary = decisions.map(\.date).filter { $0 > now }.min()
        let cadence = decisions.first?.state == .current
            ? TAOWatchTimelineDecision.currentRefresh
            : TAOWatchTimelineDecision.staleRefresh
        return min(futureBoundary ?? Int64.max, now + cadence)
    }
}
