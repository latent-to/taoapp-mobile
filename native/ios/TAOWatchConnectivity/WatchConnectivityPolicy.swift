import Foundation

enum TAOWatchConnectivityPolicy {
    struct Identity: Equatable {
        let publisherId: String
        let revision: Int64
        let generatedAt: Int64
    }

    enum IncomingSource {
        case applicationContext
        case privacyClear
    }

    enum DurableTransferCompletion: Equatable {
        case ignore
        case complete
        case retryOnce
        case keepPending
    }

    enum ActivationState {
        case notActivated
        case inactive
        case activated
    }

    static func shouldCoalesce(
        isExactRetry: Bool,
        transportState: String?,
        privacyClearPending: Bool
    ) -> Bool {
        isExactRetry && !privacyClearPending &&
            (transportState == "sent" || transportState == "current")
    }

    static func shouldAccept(
        current: Identity?,
        candidate: Identity,
        source: IncomingSource
    ) -> Bool {
        guard let current else { return source == .applicationContext }
        if current.publisherId == candidate.publisherId {
            return candidate.revision > current.revision
        }
        return source == .applicationContext &&
            candidate.generatedAt > current.generatedAt
    }

    static func durableTransferCompletion(
        intentionallyCancelled: Bool,
        matchesPendingIdentity: Bool,
        failed: Bool,
        alreadyAutoRetried: Bool
    ) -> DurableTransferCompletion {
        guard !intentionallyCancelled, matchesPendingIdentity else {
            return .ignore
        }
        guard failed else { return .complete }
        return alreadyAutoRetried ? .keepPending : .retryOnce
    }

    static func receiptMatches(latest: Identity, receipt: Identity) -> Bool {
        latest == receipt
    }

    static func shouldCompleteBackgroundTasks(
        hasTasks: Bool,
        hasSession: Bool,
        activationSettled: Bool,
        activationState: ActivationState,
        hasContentPending: Bool
    ) -> Bool {
        guard hasTasks else { return false }
        guard hasSession else { return true }
        guard activationSettled else { return false }
        guard activationState == .activated else { return true }
        return !hasContentPending
    }
}
