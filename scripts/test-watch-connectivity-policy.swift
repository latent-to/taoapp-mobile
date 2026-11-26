import Foundation

@main
struct WatchConnectivityPolicyTests {
    private static func expect(
        _ condition: @autoclosure () -> Bool,
        _ message: String
    ) {
        guard condition() else { fatalError(message) }
    }

    static func main() {
        for state in ["sent", "current"] {
            expect(
                TAOWatchConnectivityPolicy.shouldCoalesce(
                    isExactRetry: true,
                    transportState: state,
                    privacyClearPending: false
                ),
                "A successful exact snapshot must coalesce"
            )
        }
        for state in [
            "transferFailure", "queued", "notPaired", "notInstalled",
            "unavailable", "activating",
        ] {
            expect(
                !TAOWatchConnectivityPolicy.shouldCoalesce(
                    isExactRetry: true,
                    transportState: state,
                    privacyClearPending: false
                ),
                "A retryable transport state must not coalesce"
            )
        }
        expect(
            !TAOWatchConnectivityPolicy.shouldCoalesce(
                isExactRetry: true,
                transportState: "sent",
                privacyClearPending: true
            ),
            "A pending privacy clear must not coalesce"
        )

        let current = TAOWatchConnectivityPolicy.Identity(
            publisherId: "publisher-a",
            revision: 2,
            generatedAt: 200
        )
        expect(
            TAOWatchConnectivityPolicy.shouldAccept(
                current: current,
                candidate: .init(
                    publisherId: "publisher-a",
                    revision: 3,
                    generatedAt: 100
                ),
                source: .privacyClear
            ),
            "Same-publisher higher revision must win despite clock correction"
        )
        expect(
            !TAOWatchConnectivityPolicy.shouldAccept(
                current: current,
                candidate: .init(
                    publisherId: "publisher-b",
                    revision: 1,
                    generatedAt: 201
                ),
                source: .privacyClear
            ),
            "Privacy-clear user info must not authorize a publisher change"
        )
        expect(
            TAOWatchConnectivityPolicy.shouldAccept(
                current: current,
                candidate: .init(
                    publisherId: "publisher-b",
                    revision: 1,
                    generatedAt: 201
                ),
                source: .applicationContext
            ),
            "Newer application context may authorize a publisher change"
        )

        expect(
            TAOWatchConnectivityPolicy.durableTransferCompletion(
                intentionallyCancelled: false,
                matchesPendingIdentity: true,
                failed: true,
                alreadyAutoRetried: false
            ) == .retryOnce,
            "First matching asynchronous failure must retry"
        )
        expect(
            TAOWatchConnectivityPolicy.durableTransferCompletion(
                intentionallyCancelled: false,
                matchesPendingIdentity: true,
                failed: true,
                alreadyAutoRetried: true
            ) == .keepPending,
            "Repeated asynchronous failure must remain pending without a loop"
        )
        expect(
            TAOWatchConnectivityPolicy.durableTransferCompletion(
                intentionallyCancelled: true,
                matchesPendingIdentity: true,
                failed: true,
                alreadyAutoRetried: false
            ) == .ignore,
            "Intentional cancellation must not resurrect obsolete state"
        )

        expect(
            TAOWatchConnectivityPolicy.receiptMatches(
                latest: current,
                receipt: current
            ),
            "Exact receipt must match"
        )
        expect(
            !TAOWatchConnectivityPolicy.receiptMatches(
                latest: current,
                receipt: .init(
                    publisherId: current.publisherId,
                    revision: current.revision,
                    generatedAt: current.generatedAt + 1
                )
            ),
            "generatedAt mismatch must reject a receipt"
        )

        expect(
            !TAOWatchConnectivityPolicy.shouldCompleteBackgroundTasks(
                hasTasks: true,
                hasSession: true,
                activationSettled: false,
                activationState: .notActivated,
                hasContentPending: false
            ),
            "Background work must wait for activation settlement"
        )
        expect(
            !TAOWatchConnectivityPolicy.shouldCompleteBackgroundTasks(
                hasTasks: true,
                hasSession: true,
                activationSettled: true,
                activationState: .activated,
                hasContentPending: true
            ),
            "Background work must wait for pending content"
        )
        expect(
            TAOWatchConnectivityPolicy.shouldCompleteBackgroundTasks(
                hasTasks: true,
                hasSession: true,
                activationSettled: true,
                activationState: .activated,
                hasContentPending: false
            ),
            "Background work must complete after content drains"
        )

        print("WatchConnectivityPolicy tests passed.")
    }
}
