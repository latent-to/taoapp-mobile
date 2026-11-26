import Foundation

@main
struct WatchSnapshotStoreTests {
    private static func expect(
        _ condition: @autoclosure () -> Bool,
        _ message: String
    ) {
        guard condition() else { fatalError(message) }
    }

    private static func snapshot(
        publisherId: String = "publisher-a",
        revision: Int64,
        generatedAt: Int64,
        priceObservedAt: Int64? = nil,
        privateExpiry: Int64? = nil
    ) -> [String: Any] {
        var value: [String: Any] = [
            "schemaVersion": 3,
            "fiatCode": "usd",
            "publisherId": publisherId,
            "revision": revision,
            "generatedAt": generatedAt,
            "privacyMode": privateExpiry == nil ? "publicOnly" : "private",
        ]
        if let priceObservedAt {
            value["taoPriceUsd"] = [
                "valueUsd": 321.5,
                "change24hPercent": -1.25,
                "observedAt": priceObservedAt,
            ]
        }
        if let privateExpiry {
            value["freeBalanceTao"] = [
                "value": 4.25,
                "observedAt": generatedAt - 1_000,
                "expiresAt": privateExpiry,
            ]
        }
        return value
    }

    private static func writePlist(_ value: Any, to url: URL) throws {
        let data = try PropertyListSerialization.data(
            fromPropertyList: value,
            format: .binary,
            options: 0
        )
        try data.write(to: url, options: .atomic)
    }

    private static func persistedSnapshot(at url: URL) throws -> NSDictionary {
        let data = try Data(contentsOf: url)
        let envelope = try PropertyListSerialization.propertyList(
            from: data,
            options: [],
            format: nil
        ) as! NSDictionary
        return envelope["snapshot"] as! NSDictionary
    }

    private static func account(
        _ id: String,
        observedAt: Int64,
        expiresAt: Int64,
        label: String? = nil
    ) -> [String: Any] {
        [
            "id": id,
            "label": label ?? "Account \(id)",
            "icon": [
                "size": 64,
                "shapes": [["fill": "#4c4c4cff", "polygons": [[19, 6, 19, 19, 12.5, 19]]]],
            ],
            "freeBalanceTao": ["value": 1.5, "observedAt": observedAt, "expiresAt": expiresAt],
        ]
    }

    /// Each account keeps its own figures and loses them on its own schedule.
    private static func accountCases() throws {
        let now: Int64 = 1_900_000_000_000
        let hour: Int64 = 60 * 60 * 1_000
        var raw = snapshot(revision: 1, generatedAt: now, privateExpiry: now - 1_000 + hour)
        raw["accounts"] = [
            account("a", observedAt: now - 1_000, expiresAt: now - 1_000 + hour),
            account("b", observedAt: now - 30 * 60 * 1_000, expiresAt: now - 30 * 60 * 1_000 + hour),
        ]
        raw["accountsTruncated"] = true
        guard let decoded = TAOWatchSnapshot.decode(raw) else {
            fatalError("A snapshot with accounts must decode")
        }
        expect(decoded.accounts.map(\.id) == ["a", "b"], "Accounts must keep the phone's order")
        expect(
            decoded.accounts[0].iconShapes.first?.polygons.first == [19, 6, 19, 19, 12.5, 19],
            "An account's icon must arrive as sent"
        )

        // Half an hour on, b's figures are an hour old: b keeps its place with no figures, a
        // and the sum stay.
        let later = decoded.redacted(at: now + 31 * 60 * 1_000, localPrivateExpiresAt: now + 2 * hour)
        expect(later.accounts.map(\.id) == ["a", "b"], "An account keeps its place")
        expect(later.accounts[1].metrics.isEmpty, "An account's expired figures must go")
        expect(!later.accounts[0].metrics.isEmpty, "An account's fresh figures must stay")
        expect(later.privacyMode == "private", "Fresh figures keep the snapshot private")

        // Names with no figure anywhere (nothing read yet): nothing private is shown at all.
        var namesOnly = snapshot(revision: 2, generatedAt: now, privateExpiry: nil)
        namesOnly["privacyMode"] = "private"
        namesOnly["accounts"] = [["id": "c", "label": "c", "icon": ["size": 1, "shapes": []]]]
        guard let namesOnlyDecoded = TAOWatchSnapshot.decode(namesOnly) else {
            fatalError("A snapshot naming accounts without figures must decode")
        }
        let namesOnlyShown = namesOnlyDecoded.redacted(at: now, localPrivateExpiresAt: now + hour)
        expect(
            namesOnlyShown.privacyMode == "publicOnly" &&
                namesOnlyShown.dictionary["accounts"] == nil,
            "Names never outlive every figure: with none, no account may remain"
        )
        let gone = decoded.redacted(at: now + 2 * hour, localPrivateExpiresAt: now + 3 * hour)
        expect(
            gone.privacyMode == "publicOnly" && gone.dictionary["accounts"] == nil &&
                gone.dictionary["accountsTruncated"] == nil,
            "With every figure expired no account, name or icon may remain"
        )
        let cleared = decoded.privacyCleared()
        expect(
            cleared.dictionary["accounts"] == nil && cleared.dictionary["accountsTruncated"] == nil,
            "A privacy clear must drop every account"
        )
        expect(
            decoded.effectivePrivateExpiries(localPrivateExpiresAt: now + 2 * hour)
                .keys.contains("accounts.b.freeBalanceTao"),
            "An account's expiry must count toward the timeline"
        )

        var tooLong = raw
        tooLong["accounts"] = [
            account("a", observedAt: now - 1_000, expiresAt: now - 1_000 + hour,
                    label: String(repeating: "x", count: 25)),
        ]
        expect(TAOWatchSnapshot.decode(tooLong) == nil, "A name past the limit must be rejected")
        var badFill = raw
        var brokenAccount = account("a", observedAt: now - 1_000, expiresAt: now - 1_000 + hour)
        brokenAccount["icon"] = ["size": 64, "shapes": [["fill": "red", "polygons": []]]]
        badFill["accounts"] = [brokenAccount]
        expect(TAOWatchSnapshot.decode(badFill) == nil, "An icon fill must be a hex colour")
        for polygon in [[1, 2, 3, 4], Array(repeating: 1, count: 98)] as [[Double]] {
            var outOfBounds = raw
            var bounded = account("a", observedAt: now - 1_000, expiresAt: now - 1_000 + hour)
            bounded["icon"] = ["size": 64, "shapes": [["fill": "#000000", "polygons": [polygon]]]]
            outOfBounds["accounts"] = [bounded]
            expect(
                TAOWatchSnapshot.decode(outOfBounds) == nil,
                "An outline must hold 6 to 96 numbers"
            )
        }
        var publicWithAccounts = snapshot(revision: 1, generatedAt: now)
        publicWithAccounts["accounts"] = raw["accounts"]
        expect(
            TAOWatchSnapshot.decode(publicWithAccounts) == nil,
            "A public-only snapshot must carry no account"
        )
        var tooMany = raw
        tooMany["accounts"] = (0...20).map {
            account("\($0)", observedAt: now - 1_000, expiresAt: now - 1_000 + hour)
        }
        expect(TAOWatchSnapshot.decode(tooMany) == nil, "More than twenty accounts must be rejected")
    }

    static func main() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(
            "tao-watch-store-\(UUID().uuidString)",
            isDirectory: true
        )
        defer { try? FileManager.default.removeItem(at: root) }
        guard let store = TAOWatchSnapshotStore(directoryURL: root) else {
            fatalError("Store must initialize")
        }

        let generatedAt: Int64 = 1_000_000
        let expiry: Int64 = generatedAt + 60_000
        let initial = snapshot(
            revision: 1,
            generatedAt: generatedAt,
            priceObservedAt: generatedAt - 5_000,
            privateExpiry: expiry
        )
        guard case let .accepted(accepted, materiallyChanged) = store.accept(
            initial,
            source: .applicationContext,
            now: generatedAt
        ) else { fatalError("Valid initial snapshot must be accepted") }
        expect(materiallyChanged, "Initial snapshot must be material")
        expect(accepted.dictionary["freeBalanceTao"] != nil, "Private value must persist before expiry")

        var malformed = initial
        malformed["unsupported"] = true
        if case .rejectedMalformed = store.accept(
            malformed,
            source: .applicationContext,
            now: generatedAt
        ) {} else { fatalError("Unknown fields must be rejected") }

        var unsupported = initial
        unsupported["schemaVersion"] = 4
        if case .rejectedMalformed = store.accept(
            unsupported,
            source: .applicationContext,
            now: generatedAt
        ) {} else { fatalError("Unsupported schema must be rejected") }

        if case .rejectedStale = store.accept(
            snapshot(revision: 1, generatedAt: generatedAt + 1),
            source: .applicationContext,
            now: generatedAt
        ) {} else { fatalError("Same revision must not overwrite current state") }

        if case .rejectedStale = store.accept(
            snapshot(publisherId: "publisher-b", revision: 1, generatedAt: generatedAt + 1),
            source: .privacyClear,
            now: generatedAt
        ) {} else { fatalError("Privacy clear must not switch publishers") }
        expect(
            store.read(at: generatedAt)?.dictionary["freeBalanceTao"] != nil,
            "Rejected privacy clear must preserve newer valid private state"
        )

        if case .rejectedStale = store.accept(
            snapshot(revision: 1, generatedAt: generatedAt - 1),
            source: .privacyClear,
            now: generatedAt
        ) {} else { fatalError("Delayed privacy clear must be rejected") }
        expect(
            store.read(at: generatedAt)?.identity.revision == 1 &&
                store.read(at: generatedAt)?.dictionary["freeBalanceTao"] != nil,
            "Delayed privacy clear must not erase a newer valid opt-in snapshot"
        )

        let timeline = TAOWatchTimelinePolicy.timeline(
            readResult: .available(snapshot: accepted, acceptedAt: generatedAt),
            from: generatedAt
        )
        expect(timeline.first?.state == .current, "Fresh price must be current")
        expect(timeline.contains(where: { $0.date == expiry }), "Timeline must include private expiry")
        expect(
            timeline.first(where: { $0.date == expiry })?.snapshot?.dictionary["freeBalanceTao"] == nil,
            "Expiry entry must never contain expired private data"
        )
        expect(
            TAOWatchTimelinePolicy.nextReload(after: generatedAt, decisions: timeline) == expiry,
            "Private expiry must preempt the normal refresh cadence"
        )
        expect(
            TAOWatchTimelinePolicy.decision(
                readResult: .available(snapshot: accepted, acceptedAt: generatedAt),
                at: generatedAt + TAOWatchTimelineDecision.currentWindow + 1
            ).state == .stale,
            "Old price must become stale"
        )
        expect(
            TAOWatchTimelinePolicy.decision(
                readResult: .unavailable,
                at: generatedAt
            ).state == .unavailable,
            "Missing cache must be unavailable"
        )
        let placeholder = TAOWatchTimelineDecision(
            date: generatedAt,
            state: .placeholder,
            snapshot: nil
        )
        expect(placeholder.state == .placeholder, "Placeholder state must remain explicit")

        guard let expired = store.read(at: expiry) else {
            fatalError("Public projection must remain readable after private expiry")
        }
        expect(expired.dictionary["freeBalanceTao"] == nil, "Read must redact expired private data")
        expect(expired.privacyMode == "publicOnly", "Fully redacted cache must become public-only")
        let cacheURL = root.appendingPathComponent("watch-snapshot-v1.plist")
        let persisted = try persistedSnapshot(at: cacheURL)
        expect(persisted["freeBalanceTao"] == nil, "Expiry must be physically redacted on execution")

        let samePresentation = snapshot(
            revision: 2,
            generatedAt: generatedAt + 10_000,
            priceObservedAt: generatedAt - 5_000
        )
        guard case let .accepted(_, sameMaterial) = store.accept(
            samePresentation,
            source: .applicationContext,
            now: generatedAt + 10_000
        ) else { fatalError("Newer revision must be accepted") }
        expect(!sameMaterial, "Identity-only updates must not reload WidgetKit")

        let privacyClear = snapshot(revision: 3, generatedAt: generatedAt + 20_000)
        guard case let .accepted(cleared, clearMaterial) = store.accept(
            privacyClear,
            source: .privacyClear,
            now: generatedAt + 20_000
        ) else { fatalError("Newer same-publisher privacy clear must be accepted") }
        expect(clearMaterial, "Privacy projection change must reload WidgetKit")
        expect(
            TAOWatchSnapshot.privateKeys.allSatisfy { cleared.dictionary[$0] == nil },
            "Privacy clear must contain zero private fields"
        )

        try writePlist(
            ["schemaVersion": 3, "freeBalanceTao": ["value": 999]],
            to: cacheURL
        )
        let corruptedOutcome = store.readOutcome(at: generatedAt + 30_000)
        let corruptedResult = corruptedOutcome.result
        if case .corrupted = corruptedResult {} else {
            fatalError("Malformed cache must have a corrupted state")
        }
        expect(
            corruptedOutcome.cacheSanitized,
            "Corrupted-cache execution must signal coordinated WidgetKit reload"
        )
        expect(
            !FileManager.default.fileExists(atPath: cacheURL.path),
            "Malformed private cache must be physically removed on read"
        )
        expect(
            TAOWatchTimelinePolicy.decision(
                readResult: corruptedResult,
                at: generatedAt + 30_000
            ).state == .corrupted,
            "Malformed cache must not collapse to offline"
        )

        // What an earlier build left at the same path: its private figures go on first read.
        try writePlist(
            [
                "snapshot": [
                    "schemaVersion": 1,
                    "publisherId": "publisher-a",
                    "revision": 39,
                    "generatedAt": generatedAt + 35_000,
                    "privacyMode": "private",
                    "freeBalanceTao": ["value": 999],
                ],
                "acceptedAt": generatedAt + 35_000,
            ],
            to: cacheURL
        )
        let earlierBuildOutcome = store.readOutcome(at: generatedAt + 35_000)
        if case .unsupported = earlierBuildOutcome.result {} else {
            fatalError("An earlier build's schema-1 cache must read as unsupported")
        }
        expect(earlierBuildOutcome.cacheSanitized, "Removing it must reload WidgetKit")
        expect(
            !FileManager.default.fileExists(atPath: cacheURL.path),
            "An earlier build's private cache must be physically removed on read"
        )

        try writePlist(
            [
                "schemaVersion": 4,
                "publisherId": "publisher-a",
                "revision": 40,
                "generatedAt": generatedAt + 40_000,
                "privacyMode": "private",
                "freeBalanceTao": ["value": 999],
            ],
            to: cacheURL
        )
        let unsupportedOutcome = store.readOutcome(at: generatedAt + 40_000)
        let unsupportedResult = unsupportedOutcome.result
        if case .unsupported = unsupportedResult {} else {
            fatalError("Unsupported cache must have an unsupported state")
        }
        expect(
            unsupportedOutcome.cacheSanitized,
            "Unsupported-cache execution must signal coordinated WidgetKit reload"
        )
        expect(
            !FileManager.default.fileExists(atPath: cacheURL.path),
            "Unsupported private cache must be physically removed on read"
        )
        expect(
            TAOWatchTimelinePolicy.decision(
                readResult: unsupportedResult,
                at: generatedAt + 40_000
            ).state == .unsupported,
            "Unsupported cache must not collapse to offline"
        )

        try writePlist(
            [
                "schemaVersion": 4,
                "publisherId": "publisher-a",
                "revision": 50,
                "generatedAt": generatedAt + 50_000,
                "privacyMode": "private",
                "freeBalanceTao": ["value": 999],
            ],
            to: cacheURL
        )
        let clearAfterUnsupported = snapshot(
            revision: 51,
            generatedAt: generatedAt + 51_000
        )
        guard case let .accepted(clearedUnsupported, _) = store.accept(
            clearAfterUnsupported,
            source: .privacyClear,
            now: generatedAt + 51_000
        ) else { fatalError("Newer privacy clear must replace unsupported cache") }
        let persistedUnsupportedClear = try persistedSnapshot(at: cacheURL)
        expect(
            clearedUnsupported.dictionary["freeBalanceTao"] == nil &&
                persistedUnsupportedClear["freeBalanceTao"] == nil,
            "Unsupported cache must retain no private bytes after privacy clear"
        )

        try writePlist(
            [
                "schemaVersion": 3,
                "fiatCode": "usd",
                "publisherId": "publisher-a",
                "revision": 60,
                "generatedAt": generatedAt + 60_000,
                "privacyMode": "private",
                "freeBalanceTao": ["value": 999],
                "unexpected": true,
            ],
            to: cacheURL
        )
        guard case let .sanitized(malformedProjection, malformedMaterial) = store.accept(
            snapshot(revision: 59, generatedAt: generatedAt + 59_000),
            source: .privacyClear,
            now: generatedAt + 60_000
        ) else { fatalError("Stale privacy clear must sanitize malformed cache") }
        expect(malformedProjection == nil && malformedMaterial, "Malformed cache must be removed")
        expect(
            !FileManager.default.fileExists(atPath: cacheURL.path),
            "Malformed private cache must retain no private bytes after privacy clear"
        )

        try writePlist(
            [
                "snapshot": [
                    "schemaVersion": 3,
                    "fiatCode": "usd",
                    "publisherId": "publisher-a",
                    "revision": 70,
                    "generatedAt": generatedAt + 70_000,
                    "privacyMode": "private",
                    "freeBalanceTao": ["value": 999],
                    "unexpected": true,
                ],
                "acceptedAt": generatedAt + 70_000,
            ],
            to: cacheURL
        )
        guard case let .sanitized(rejectedApplicationProjection, rejectedApplicationMaterial) =
            store.accept(
                snapshot(revision: 69, generatedAt: generatedAt + 69_000),
                source: .applicationContext,
                now: generatedAt + 70_000
            ) else {
            fatalError("Rejected app context must signal invalid-cache sanitation")
        }
        expect(
            rejectedApplicationProjection == nil && rejectedApplicationMaterial,
            "Invalid-cache removal must request WidgetKit reload without accepting candidate"
        )
        expect(
            !FileManager.default.fileExists(atPath: cacheURL.path),
            "Rejected app context must leave no corrupted private cache bytes"
        )

        let delayedClearRoot = root.appendingPathComponent("delayed-clear", isDirectory: true)
        guard let delayedClearStore = TAOWatchSnapshotStore(directoryURL: delayedClearRoot) else {
            fatalError("Delayed-clear store must initialize")
        }
        guard case .accepted = delayedClearStore.accept(
            snapshot(
                revision: 3,
                generatedAt: generatedAt + 70_000,
                privateExpiry: generatedAt + 70_000 - 1_000 + 60_000
            ),
            source: .applicationContext,
            now: generatedAt + 70_000
        ) else { fatalError("Newer private opt-in snapshot must be accepted") }
        if case .rejectedStale = delayedClearStore.accept(
            snapshot(revision: 2, generatedAt: generatedAt + 60_000),
            source: .privacyClear,
            now: generatedAt + 70_000
        ) {} else { fatalError("Delayed rev2 clear must be rejected after private rev3") }
        guard let preservedPrivate = delayedClearStore.read(at: generatedAt + 70_000) else {
            fatalError("Valid private rev3 must remain readable")
        }
        expect(
            preservedPrivate.identity.revision == 3 &&
                preservedPrivate.dictionary["freeBalanceTao"] != nil,
            "Delayed rev2 clear must not erase valid newer private rev3"
        )

        let effectiveDeadlineRoot = root.appendingPathComponent(
            "effective-deadline",
            isDirectory: true
        )
        guard let effectiveDeadlineStore = TAOWatchSnapshotStore(
            directoryURL: effectiveDeadlineRoot
        ) else { fatalError("Effective-deadline store must initialize") }
        let deadlineBase: Int64 = 2_000_000
        var deadlineSnapshot = snapshot(
            revision: 1,
            generatedAt: deadlineBase,
            privateExpiry: deadlineBase + 10 * 60 * 1_000
        )
        guard case .accepted = effectiveDeadlineStore.accept(
            deadlineSnapshot,
            source: .applicationContext,
            now: deadlineBase
        ) else { fatalError("Initial effective-deadline snapshot must be accepted") }
        deadlineSnapshot["revision"] = 2
        deadlineSnapshot["generatedAt"] = deadlineBase + 1_000
        guard case let .accepted(_, deadlineMaterial) = effectiveDeadlineStore.accept(
            deadlineSnapshot,
            source: .applicationContext,
            now: deadlineBase + 1_000
        ) else { fatalError("Newer identity-only private snapshot must be accepted") }
        expect(
            !deadlineMaterial,
            "Unchanged effective private expiry must not reload WidgetKit"
        )

        let skewRoot = root.appendingPathComponent("skew", isDirectory: true)
        guard let skewStore = TAOWatchSnapshotStore(directoryURL: skewRoot) else {
            fatalError("Skew store must initialize")
        }
        let localAcceptedAt: Int64 = 10_000_000
        let toleratedFuture = localAcceptedAt + TAOWatchSnapshotStore.futureSourceTolerance
        let skewed = snapshot(
            revision: 1,
            generatedAt: toleratedFuture,
            priceObservedAt: toleratedFuture,
            privateExpiry: toleratedFuture - 1_000 +
                TAOWatchSnapshotStore.privateLocalLifetime
        )
        guard case let .accepted(skewedAccepted, _) = skewStore.accept(
            skewed,
            source: .applicationContext,
            now: localAcceptedAt
        ) else { fatalError("Snapshot at explicit future tolerance must be accepted") }
        let skewTimeline = TAOWatchTimelinePolicy.timeline(
            readResult: .available(
                snapshot: skewedAccepted,
                acceptedAt: localAcceptedAt
            ),
            from: localAcceptedAt
        )
        let localPrivateExpiry = localAcceptedAt + TAOWatchSnapshotStore.privateLocalLifetime
        expect(
            skewTimeline.contains(where: { $0.date == localPrivateExpiry }),
            "Timeline must use receiver-local private expiry"
        )
        expect(
            TAOWatchTimelinePolicy.decision(
                readResult: .available(
                    snapshot: skewedAccepted,
                    acceptedAt: localAcceptedAt
                ),
                at: localAcceptedAt + TAOWatchTimelineDecision.currentWindow + 1
            ).state == .stale,
            "Future source time must not extend public freshness"
        )
        guard let restartedStore = TAOWatchSnapshotStore(directoryURL: skewRoot) else {
            fatalError("Restarted store must initialize")
        }
        let localExpiryOutcome = restartedStore.readOutcome(at: localPrivateExpiry)
        guard case let .available(afterLocalCap, _) = localExpiryOutcome.result else {
            fatalError("Restarted store must preserve the public projection")
        }
        expect(
            localExpiryOutcome.cacheSanitized,
            "Local expiry execution must signal coordinated WidgetKit reload"
        )
        expect(
            afterLocalCap.dictionary["freeBalanceTao"] == nil,
            "Receiver-local cap must survive restart and redact private values at 60 minutes"
        )
        let persistedAfterLocalCap = try persistedSnapshot(
            at: skewRoot.appendingPathComponent("watch-snapshot-v1.plist")
        )
        expect(
            persistedAfterLocalCap["freeBalanceTao"] == nil,
            "Receiver-local expiry must physically redact private bytes on next execution"
        )

        let farFuture = snapshot(
            revision: 2,
            generatedAt: localAcceptedAt + 365 * 24 * 60 * 60 * 1_000,
            priceObservedAt: localAcceptedAt + 365 * 24 * 60 * 60 * 1_000
        )
        if case .rejectedMalformed = skewStore.accept(
            farFuture,
            source: .applicationContext,
            now: localAcceptedAt
        ) {} else { fatalError("Unreasonable future source timestamp must be rejected") }

        let futureClearRoot = root.appendingPathComponent("future-clear", isDirectory: true)
        guard let futureClearStore = TAOWatchSnapshotStore(directoryURL: futureClearRoot) else {
            fatalError("Future-clear store must initialize")
        }
        let futureClearNow: Int64 = 20_000_000
        guard case .accepted = futureClearStore.accept(
            snapshot(
                revision: 3,
                generatedAt: futureClearNow,
                privateExpiry: futureClearNow - 1_000 + 60 * 60 * 1_000
            ),
            source: .applicationContext,
            now: futureClearNow
        ) else { fatalError("Private rev3 before future clear must be accepted") }
        let oneYear: Int64 = 365 * 24 * 60 * 60 * 1_000
        guard case let .accepted(futureCleared, futureClearMaterial) = futureClearStore.accept(
            snapshot(revision: 4, generatedAt: futureClearNow + oneYear),
            source: .privacyClear,
            now: futureClearNow
        ) else { fatalError("Monotonic same-publisher future clear must be accepted") }
        expect(futureClearMaterial, "Future clear must trigger immediate WidgetKit reload")
        expect(
            futureCleared.identity.generatedAt == futureClearNow + oneYear,
            "Accepted clear must preserve original identity for exact receipt"
        )
        guard let futureClearRestart = TAOWatchSnapshotStore(directoryURL: futureClearRoot),
              let futureClearedAfterRestart = futureClearRestart.read(at: futureClearNow) else {
            fatalError("Future-clear public state must survive restart")
        }
        expect(
            futureClearedAfterRestart.dictionary["freeBalanceTao"] == nil,
            "Future-skewed privacy clear must leave no private values"
        )
        let publisherBSnapshot = snapshot(
            publisherId: "publisher-b",
            revision: 1,
            generatedAt: futureClearNow + 1,
            privateExpiry: futureClearNow + 1 - 1_000 + 60 * 60 * 1_000
        )
        guard case let .accepted(publisherB, _) = futureClearRestart.accept(
            publisherBSnapshot,
            source: .applicationContext,
            now: futureClearNow + 1
        ) else {
            fatalError("Local publisher switch must not be blocked by future-clear timestamp")
        }
        expect(
            publisherB.identity.publisherId == "publisher-b" &&
                publisherB.dictionary["freeBalanceTao"] != nil,
            "Publisher B application context must become the valid private current state"
        )
        if case .rejectedStale = futureClearRestart.accept(
            snapshot(
                publisherId: "publisher-a",
                revision: 5,
                generatedAt: futureClearNow + 2
            ),
            source: .privacyClear,
            now: futureClearNow + 2
        ) {} else { fatalError("Foreign privacy clear must be rejected after publisher switch") }
        guard let publisherBAfterForeignClear = futureClearRestart.read(
            at: futureClearNow + 2
        ) else { fatalError("Publisher B state must remain readable") }
        expect(
            publisherBAfterForeignClear.identity.publisherId == "publisher-b" &&
                publisherBAfterForeignClear.dictionary["freeBalanceTao"] != nil,
            "Foreign privacy clear must preserve valid publisher B private state"
        )

        try accountCases()

        print("WatchSnapshotStore tests passed.")
    }
}
