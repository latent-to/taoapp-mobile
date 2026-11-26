import Foundation
import WatchConnectivity

private enum WatchMessage {
    static let type = "messageType"
    static let snapshot = "snapshot"
    static let snapshotType = "snapshot"
    static let privacyClearType = "privacyClear"
    static let receiptType = "receipt"
}

private enum WatchStatusKey {
    private static let namespace = "app.tao.watchConnectivity."
    static let state = namespace + "state"
    static let updatedAt = namespace + "updatedAt"
    static let errorCode = namespace + "errorCode"
    static let latestPublisherId = namespace + "latestPublisherId"
    static let latestRevision = namespace + "latestRevision"
    static let latestGeneratedAt = namespace + "latestGeneratedAt"
    static let lastSuccessfulSyncAt = namespace + "lastSuccessfulSyncAt"
    static let lastSnapshot = namespace + "lastSnapshot"
    static let clearQueuedIdentity = namespace + "clearQueuedIdentity"
    static let clearAutoRetryIdentity = namespace + "clearAutoRetryIdentity"
    static let privacyClearPending = namespace + "privacyClearPending"
}

private enum WatchStatusField {
    static let state = "state"
    static let updatedAt = "updatedAt"
    static let errorCode = "errorCode"
    static let latestPublisherId = "latestPublisherId"
    static let latestRevision = "latestRevision"
    static let latestGeneratedAt = "latestGeneratedAt"
    static let lastSuccessfulSyncAt = "lastSuccessfulSyncAt"
}

private enum WatchTransportState: String {
    case unavailable
    case notPaired
    case notInstalled
    case activating
    case queued
    case sent
    case current
    case transferFailure
}

private struct ValidatedWatchSnapshot {
    let dictionary: [String: Any]
    let publisherId: String
    let revision: Int64
    let generatedAt: Int64
    let privacyMode: String
}

/// The bridge's gate: only a snapshot the shared schema accepts is ever sent.
private enum WatchSnapshotValidation {
    static func decode(_ raw: NSDictionary) throws -> ValidatedWatchSnapshot {
        guard let (dictionary, header) = TAOWatchSnapshotSchema.validate(raw) else {
            throw NSError(
                domain: "TAOWatchConnectivity.Validation",
                code: 1,
                userInfo: [NSLocalizedDescriptionKey: "Watch snapshot does not match the schema"]
            )
        }
        return ValidatedWatchSnapshot(
            dictionary: dictionary,
            publisherId: header.publisherId,
            revision: header.revision,
            generatedAt: header.generatedAt,
            privacyMode: header.privacyMode
        )
    }
}

private final class WatchConnectivityPublisher: NSObject, WCSessionDelegate {
    static let shared = WatchConnectivityPublisher()

    private let queue = DispatchQueue(label: "app.tao.watch-connectivity")
    private let defaults = UserDefaults.standard
    private var session: WCSession?
    private var intentionallyCancelledTransfers: Set<ObjectIdentifier> = []

    private override init() {
        super.init()
        guard WCSession.isSupported() else {
            persistStatus(.unavailable)
            return
        }
        let session = WCSession.default
        self.session = session
        session.delegate = self
        session.activate()
        persistStatus(.activating)
    }

    func publish(_ raw: NSDictionary, completion: @escaping ([String: Any]) -> Void) {
        queue.async {
            do {
                let snapshot = try WatchSnapshotValidation.decode(raw)
                let previous = self.defaults.dictionary(forKey: WatchStatusKey.lastSnapshot)
                let isExactRetry = previous.map {
                    NSDictionary(dictionary: $0).isEqual(to: snapshot.dictionary)
                } ?? false
                if TAOWatchConnectivityPolicy.shouldCoalesce(
                    isExactRetry: isExactRetry,
                    transportState: self.defaults.string(forKey: WatchStatusKey.state),
                    privacyClearPending: self.defaults.bool(
                        forKey: WatchStatusKey.privacyClearPending
                    )
                ) {
                    completion(self.status(overridingState: "coalesced"))
                    return
                } else if let previous,
                          !isExactRetry,
                   let acceptedPrevious = try? WatchSnapshotValidation.decode(previous as NSDictionary),
                   !Self.shouldReplace(acceptedPrevious, with: snapshot) {
                    completion(self.status(overridingState: "staleRejected"))
                    return
                }

                let previousSnapshot = previous.flatMap {
                    try? WatchSnapshotValidation.decode($0 as NSDictionary)
                }
                let requiresPrivacyClear = snapshot.privacyMode == "publicOnly" &&
                    (previousSnapshot == nil || previousSnapshot?.privacyMode == "private")
                if requiresPrivacyClear {
                    self.defaults.set(true, forKey: WatchStatusKey.privacyClearPending)
                }

                self.defaults.set(snapshot.dictionary, forKey: WatchStatusKey.lastSnapshot)
                self.defaults.set(snapshot.publisherId, forKey: WatchStatusKey.latestPublisherId)
                self.defaults.set(snapshot.revision, forKey: WatchStatusKey.latestRevision)
                self.defaults.set(snapshot.generatedAt, forKey: WatchStatusKey.latestGeneratedAt)
                self.defaults.removeObject(forKey: WatchStatusKey.errorCode)

                guard let session = self.session else {
                    self.persistStatus(.unavailable)
                    completion(self.status())
                    return
                }
                guard session.activationState == .activated else {
                    self.persistStatus(.queued)
                    session.activate()
                    completion(self.status())
                    return
                }
                self.send(snapshot, using: session)
                completion(self.status())
            } catch {
                completion([
                    WatchStatusField.state: "invalidSnapshot",
                    WatchStatusField.updatedAt: Self.now(),
                    WatchStatusField.errorCode: (error as NSError).localizedDescription,
                ])
            }
        }
    }

    func getStatus(completion: @escaping ([String: Any]) -> Void) {
        queue.async { completion(self.status()) }
    }

    private func send(
        _ snapshot: ValidatedWatchSnapshot,
        using session: WCSession,
        excludingPrivacyClearTransfer excludedTransfer: WCSessionUserInfoTransfer? = nil
    ) {
        if snapshot.privacyMode == "private" {
            // A superseding private snapshot makes every queued privacy clear
            // obsolete even if the companion is currently unavailable.
            cancelOutstandingPrivacyClears(in: session)
            defaults.set(false, forKey: WatchStatusKey.privacyClearPending)
        }

        guard session.isPaired else {
            persistStatus(.notPaired)
            return
        }
        guard session.isWatchAppInstalled else {
            persistStatus(.notInstalled)
            return
        }

        do {
            try session.updateApplicationContext([
                WatchMessage.type: WatchMessage.snapshotType,
                WatchMessage.snapshot: snapshot.dictionary,
            ])
            if snapshot.privacyMode == "publicOnly" &&
                defaults.bool(forKey: WatchStatusKey.privacyClearPending) {
                queuePrivacyClear(
                    snapshot,
                    in: session,
                    excluding: excludedTransfer
                )
            }
            persistStatus(.sent)
        } catch {
            persistStatus(.transferFailure, errorCode: String((error as NSError).code))
        }
    }

    private func cancelOutstandingPrivacyClears(in session: WCSession) {
        for transfer in session.outstandingUserInfoTransfers where
            transfer.userInfo[WatchMessage.type] as? String == WatchMessage.privacyClearType {
            intentionallyCancelledTransfers.insert(ObjectIdentifier(transfer))
            transfer.cancel()
        }
        defaults.removeObject(forKey: WatchStatusKey.clearQueuedIdentity)
        defaults.removeObject(forKey: WatchStatusKey.clearAutoRetryIdentity)
    }

    private func queuePrivacyClear(
        _ snapshot: ValidatedWatchSnapshot,
        in session: WCSession,
        excluding excludedTransfer: WCSessionUserInfoTransfer?
    ) {
        let identity = Self.identity(for: snapshot)
        for transfer in session.outstandingUserInfoTransfers where
            transfer.userInfo[WatchMessage.type] as? String == WatchMessage.privacyClearType {
            if transfer === excludedTransfer { continue }
            if let raw = transfer.userInfo[WatchMessage.snapshot] as? NSDictionary,
               let queued = try? WatchSnapshotValidation.decode(raw),
               NSDictionary(dictionary: Self.identity(for: queued)).isEqual(
                to: identity
               ) {
                defaults.set(identity, forKey: WatchStatusKey.clearQueuedIdentity)
                return
            }
            intentionallyCancelledTransfers.insert(ObjectIdentifier(transfer))
            transfer.cancel()
        }
        session.transferUserInfo([
            WatchMessage.type: WatchMessage.privacyClearType,
            WatchMessage.snapshot: snapshot.dictionary,
        ])
        defaults.set(identity, forKey: WatchStatusKey.clearQueuedIdentity)
    }

    private func sendLatestIfPresent(using session: WCSession) {
        guard let raw = defaults.dictionary(forKey: WatchStatusKey.lastSnapshot) else { return }
        do {
            send(try WatchSnapshotValidation.decode(raw as NSDictionary), using: session)
        } catch {
            defaults.removeObject(forKey: WatchStatusKey.lastSnapshot)
            persistStatus(.transferFailure, errorCode: "invalidPersistedSnapshot")
        }
    }

    private func acceptReceipt(_ userInfo: [String: Any]) {
        guard userInfo[WatchMessage.type] as? String == WatchMessage.receiptType,
              let publisherId = userInfo["publisherId"] as? String,
              let revision = Self.receiptInteger(userInfo["revision"]),
              let generatedAt = Self.receiptInteger(userInfo["generatedAt"]),
              let latestPublisherId = defaults.string(
                forKey: WatchStatusKey.latestPublisherId
              ),
              let latestRevision = (defaults.object(
                forKey: WatchStatusKey.latestRevision
              ) as? NSNumber)?.int64Value,
              let latestGeneratedAt = (defaults.object(
                forKey: WatchStatusKey.latestGeneratedAt
              ) as? NSNumber)?.int64Value,
              TAOWatchConnectivityPolicy.receiptMatches(
                latest: .init(
                    publisherId: latestPublisherId,
                    revision: latestRevision,
                    generatedAt: latestGeneratedAt
                ),
                receipt: .init(
                    publisherId: publisherId,
                    revision: revision,
                    generatedAt: generatedAt
                )
              ) else {
            return
        }
        defaults.set(Self.now(), forKey: WatchStatusKey.lastSuccessfulSyncAt)
        persistStatus(.current)
        if let session {
            cancelOutstandingPrivacyClears(in: session)
        }
        defaults.set(false, forKey: WatchStatusKey.privacyClearPending)
    }

    private func persistStatus(_ state: WatchTransportState, errorCode: String? = nil) {
        defaults.set(state.rawValue, forKey: WatchStatusKey.state)
        defaults.set(Self.now(), forKey: WatchStatusKey.updatedAt)
        if let errorCode {
            defaults.set(errorCode, forKey: WatchStatusKey.errorCode)
        } else {
            defaults.removeObject(forKey: WatchStatusKey.errorCode)
        }
    }

    private func status(overridingState: String? = nil) -> [String: Any] {
        var result: [String: Any] = [
            WatchStatusField.state: overridingState ?? defaults.string(forKey: WatchStatusKey.state) ?? WatchTransportState.unavailable.rawValue,
            WatchStatusField.updatedAt: defaults.object(forKey: WatchStatusKey.updatedAt) ?? Self.now(),
        ]
        for (field, key) in [
            (WatchStatusField.errorCode, WatchStatusKey.errorCode),
            (WatchStatusField.latestPublisherId, WatchStatusKey.latestPublisherId),
            (WatchStatusField.latestRevision, WatchStatusKey.latestRevision),
            (WatchStatusField.latestGeneratedAt, WatchStatusKey.latestGeneratedAt),
            (WatchStatusField.lastSuccessfulSyncAt, WatchStatusKey.lastSuccessfulSyncAt),
        ] {
            if let value = defaults.object(forKey: key) { result[field] = value }
        }
        if let session {
            result["activationState"] = session.activationState.rawValue
            result["isPaired"] = session.isPaired
            result["isWatchAppInstalled"] = session.isWatchAppInstalled
            result["hasContentPending"] = session.hasContentPending
        }
        return result
    }

    private static func now() -> Int64 {
        Int64(Date().timeIntervalSince1970 * 1_000)
    }

    private static func shouldReplace(
        _ current: ValidatedWatchSnapshot,
        with candidate: ValidatedWatchSnapshot
    ) -> Bool {
        if current.publisherId == candidate.publisherId {
            return candidate.revision > current.revision
        }
        return candidate.generatedAt > current.generatedAt
    }

    private static func identity(for snapshot: ValidatedWatchSnapshot) -> [String: Any] {
        [
            "publisherId": snapshot.publisherId,
            "revision": snapshot.revision,
            "generatedAt": snapshot.generatedAt,
        ]
    }

    private static func receiptInteger(_ raw: Any?) -> Int64? {
        guard let number = raw as? NSNumber,
              CFGetTypeID(number) != CFBooleanGetTypeID() else { return nil }
        let value = number.doubleValue
        guard value.isFinite, value.rounded() == value, value >= 0,
              value <= 9_007_199_254_740_991 else { return nil }
        return number.int64Value
    }

    private func isLatest(_ snapshot: ValidatedWatchSnapshot) -> Bool {
        guard let publisherId = defaults.string(forKey: WatchStatusKey.latestPublisherId),
              let revision = (defaults.object(forKey: WatchStatusKey.latestRevision) as? NSNumber)?.int64Value,
              let generatedAt = (defaults.object(forKey: WatchStatusKey.latestGeneratedAt) as? NSNumber)?.int64Value else {
            return false
        }
        return TAOWatchConnectivityPolicy.receiptMatches(
            latest: .init(
                publisherId: publisherId,
                revision: revision,
                generatedAt: generatedAt
            ),
            receipt: .init(
                publisherId: snapshot.publisherId,
                revision: snapshot.revision,
                generatedAt: snapshot.generatedAt
            )
        )
    }

    private func storedIdentityMatches(_ identity: [String: Any], key: String) -> Bool {
        NSDictionary(
            dictionary: defaults.dictionary(forKey: key) ?? [:]
        ).isEqual(to: identity)
    }

    func session(
        _ session: WCSession,
        activationDidCompleteWith activationState: WCSessionActivationState,
        error: Error?
    ) {
        queue.async {
            if let error {
                self.persistStatus(.transferFailure, errorCode: String((error as NSError).code))
                return
            }
            self.sendLatestIfPresent(using: session)
        }
    }

    func sessionDidBecomeInactive(_ session: WCSession) {
        queue.async { self.persistStatus(.activating) }
    }

    func sessionDidDeactivate(_ session: WCSession) {
        queue.async {
            self.persistStatus(.activating)
            session.activate()
        }
    }

    func sessionWatchStateDidChange(_ session: WCSession) {
        queue.async { self.sendLatestIfPresent(using: session) }
    }

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        queue.async { self.acceptReceipt(userInfo) }
    }

    func session(
        _ session: WCSession,
        didFinish userInfoTransfer: WCSessionUserInfoTransfer,
        error: Error?
    ) {
        queue.async {
            let transferId = ObjectIdentifier(userInfoTransfer)
            guard userInfoTransfer.userInfo[WatchMessage.type] as? String == WatchMessage.privacyClearType,
                  let raw = userInfoTransfer.userInfo[WatchMessage.snapshot] as? NSDictionary,
                  let snapshot = try? WatchSnapshotValidation.decode(raw) else {
                return
            }
            let identity = Self.identity(for: snapshot)
            let alreadyRetried = self.storedIdentityMatches(
                identity,
                key: WatchStatusKey.clearAutoRetryIdentity
            )
            let completion = TAOWatchConnectivityPolicy.durableTransferCompletion(
                intentionallyCancelled: self.intentionallyCancelledTransfers.remove(
                    transferId
                ) != nil,
                matchesPendingIdentity: self.isLatest(snapshot) &&
                    self.storedIdentityMatches(
                        identity,
                        key: WatchStatusKey.clearQueuedIdentity
                    ),
                failed: error != nil,
                alreadyAutoRetried: alreadyRetried
            )
            switch completion {
            case .ignore:
                return
            case .retryOnce, .keepPending:
                guard let error else { return }
                self.defaults.set(true, forKey: WatchStatusKey.privacyClearPending)
                self.persistStatus(
                    .transferFailure,
                    errorCode: String((error as NSError).code)
                )
                if completion == .retryOnce {
                    self.defaults.set(
                        identity,
                        forKey: WatchStatusKey.clearAutoRetryIdentity
                    )
                    self.send(
                        snapshot,
                        using: session,
                        excludingPrivacyClearTransfer: userInfoTransfer
                    )
                }
                return
            case .complete:
                break
            }
            self.defaults.set(false, forKey: WatchStatusKey.privacyClearPending)
            self.defaults.removeObject(forKey: WatchStatusKey.clearQueuedIdentity)
            self.defaults.removeObject(forKey: WatchStatusKey.clearAutoRetryIdentity)
        }
    }
}

@objc(TAOWatchConnectivity)
final class TAOWatchConnectivityModule: NSObject {
    @objc static func requiresMainQueueSetup() -> Bool { false }

    static func bootstrap() {
        _ = WatchConnectivityPublisher.shared
    }

    @objc func publishSnapshot(
        _ snapshot: NSDictionary,
        resolver resolve: @escaping (Any?) -> Void,
        rejecter reject: @escaping (String?, String?, Error?) -> Void
    ) {
        WatchConnectivityPublisher.shared.publish(snapshot, completion: resolve)
    }

    @objc func getStatus(
        _ resolve: @escaping (Any?) -> Void,
        rejecter reject: @escaping (String?, String?, Error?) -> Void
    ) {
        WatchConnectivityPublisher.shared.getStatus(completion: resolve)
    }
}
