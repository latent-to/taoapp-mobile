import Foundation

private enum HarnessFailure: Error {
    case failed(String)
}

private func expect(_ condition: @autoclosure () -> Bool, _ message: String) throws {
    if !condition() { throw HarnessFailure.failed(message) }
}

private func snapshot(now: Int64, includePrivate: Bool = true) throws -> TAOWatchSnapshot {
    var raw: [String: Any] = [
        "schemaVersion": 3,
        "fiatCode": "usd",
        "publisherId": "phase6-harness",
        "revision": 1,
        "generatedAt": now,
        "privacyMode": includePrivate ? "private" : "publicOnly",
        "taoPriceUsd": [
            "valueUsd": 400.0,
            "change24hPercent": 1.0,
            "observedAt": now,
        ],
    ]
    if includePrivate {
        for (key, value) in [
            ("portfolioUsd", 2_800.0),
            ("freeBalanceUsd", 800.0),
            ("stakedValueUsd", 2_000.0),
            ("portfolioTao", 7.0),
            ("freeBalanceTao", 2.0),
            ("stakedValueTao", 5.0),
        ] {
            raw[key] = [
                "value": value,
                "observedAt": now,
                "expiresAt": now + 60 * 60 * 1_000,
            ]
        }
    }
    guard let decoded = TAOWatchSnapshot.decode(raw) else {
        throw HarnessFailure.failed("Production decoder rejected private fixture")
    }
    return decoded
}

@main
private enum WatchPrivatePresentationHarness {
    static func main() throws {
        let now: Int64 = 1_800_000_000_000
        let privateSnapshot = try snapshot(now: now)
        let current = TAOWatchTimelinePolicy.decision(
            readResult: .available(snapshot: privateSnapshot, acceptedAt: now),
            at: now
        )
        let presentation = TAOWatchPrivatePresentation.make(
            decision: current,
            locale: Locale(identifier: "en_US")
        )
        try expect(presentation.hasPrivateValues, "Accepted private values must render")
        try expect(presentation.hasPortfolioValue, "Accepted portfolio must render")
        let usd = presentation.values(in: .usd)
        let tao = presentation.values(in: .tao)
        try expect(usd.portfolioText == "$2,800.00", "Portfolio must format in USD")
        try expect(usd.availableText == "$800.00", "Available TAO must format in USD")
        try expect(usd.stakedValueText == "$2,000.00", "Staked value must format in USD")
        try expect(tao.portfolioText == "7.00 τ", "Portfolio must format in TAO, signed τ")
        try expect(tao.availableText == "2.00 τ", "Available TAO must format in TAO, signed τ")
        try expect(tao.stakedValueText == "5.00 τ", "Staked value must format in TAO, signed τ")
        try expect(
            !tao.accessibilityLabel.contains("τ") && tao.accessibilityLabel.contains("7.00 TAO"),
            "VoiceOver reads TAO, not the symbol"
        )
        try expect(TAOWatchPortfolioUnit.usd.alternate == .tao, "USD must toggle to TAO")
        try expect(TAOWatchPortfolioUnit.tao.alternate == .usd, "TAO must toggle to USD")
        try expect(
            presentation.hasValues(in: .usd) && presentation.hasValues(in: .tao),
            "Both display units must be available for a complete snapshot"
        )
        try expect(
            usd.accessibilityLabel.contains("Portfolio $2,800.00") &&
                usd.accessibilityLabel.contains("Available TAO $800.00") &&
                usd.accessibilityLabel.contains("Staked value $2,000.00"),
            "VoiceOver must announce USD private values"
        )
        try expect(
            tao.accessibilityLabel.contains("Portfolio 7.00 TAO") &&
                tao.accessibilityLabel.contains("Available TAO 2.00 TAO") &&
                tao.accessibilityLabel.contains("Staked value 5.00 TAO"),
            "VoiceOver must announce TAO private values"
        )
        try expect(
            !presentation.accessibilityLabel(unit: .usd, isPrivacyRedacted: true).contains("2,800"),
            "Privacy redaction must remove financial values from VoiceOver"
        )

        let localized = TAOWatchPrivatePresentation.make(
            decision: current,
            locale: Locale(identifier: "de_DE")
        )
        try expect(
            localized.values(in: .usd).portfolioText.contains("2.800,00"),
            "USD must honor locale"
        )
        try expect(
            localized.values(in: .tao).availableText.contains("2,00"),
            "TAO must honor locale"
        )

        let expiredDecision = TAOWatchTimelinePolicy.decision(
            readResult: .available(snapshot: privateSnapshot, acceptedAt: now),
            at: now + TAOWatchSnapshotStore.privateLocalLifetime
        )
        let expired = TAOWatchPrivatePresentation.make(decision: expiredDecision)
        try expect(!expired.hasPrivateValues, "Expired private values must not render")
        try expect(!expired.hasPortfolioValue, "Expired portfolio must not render")
        try expect(
            !expired.values(in: .usd).accessibilityLabel.contains("2,800"),
            "Expired values must not remain in accessibility output"
        )

        let publicSnapshot = try snapshot(now: now, includePrivate: false)
        let publicOnly = TAOWatchPrivatePresentation.make(
            decision: TAOWatchTimelinePolicy.decision(
                readResult: .available(snapshot: publicSnapshot, acceptedAt: now),
                at: now
            )
        )
        try expect(!publicOnly.hasPrivateValues, "Public-only snapshots must hide private UI")

        let account = TAOWatchAccount(
            id: "a",
            label: "Account",
            iconSize: 64,
            iconShapes: [],
            metrics: [
                "freeBalanceTao": .init(value: 1.9999, observedAt: now, expiresAt: now + 1_000),
                "portfolioUsd": .init(value: 12.34, observedAt: now, expiresAt: now + 1_000),
            ]
        )
        let accountPresentation = TAOWatchPrivatePresentation.make(
            account: account,
            fiatCode: "usd",
            locale: Locale(identifier: "en_US")
        )
        try expect(accountPresentation.hasPrivateValues, "An account's figures must show")
        try expect(
            accountPresentation.values(in: .tao).availableText == "1.9999 τ",
            "An account's TAO must show as sent, never rounded up"
        )
        try expect(
            accountPresentation.values(in: .usd).portfolioText == "$12.34",
            "An account's dollars must show to the cent"
        )
        try expect(
            accountPresentation.totalLabel == "Total"
                && accountPresentation.values(in: .usd).accessibilityLabel.contains("Total $12.34"),
            "An account's total must be named Total on screen and to VoiceOver alike"
        )
        try expect(!accountPresentation.isWaitingForPhone, "An account with figures is not waiting")
        let unread = TAOWatchPrivatePresentation.make(
            account: TAOWatchAccount(id: "u", label: "Unread", iconSize: 1, iconShapes: [], metrics: [:]),
            fiatCode: "usd",
            locale: Locale(identifier: "en_US")
        )
        try expect(
            unread.isWaitingForPhone && unread.values(in: .tao).portfolioText == "—"
                && unread.values(in: .tao).accessibilityLabel == "Total, waiting for iPhone",
            "An account with no figures keeps its place with dashes, waiting for iPhone"
        )
        try expect(!publicOnly.isWaitingForPhone, "Public-only snapshots never wait for private figures")
        try expect(
            !TAOWatchPrivatePresentation.make(
                decision: TAOWatchTimelinePolicy.decision(
                    readResult: .available(snapshot: privateSnapshot, acceptedAt: now),
                    at: now
                )
            ).isWaitingForPhone,
            "A portfolio with its sum is not waiting"
        )
        let unsummed = TAOWatchSnapshot.decode([
            "schemaVersion": 3,
            "fiatCode": "usd",
            "publisherId": "phase6-harness",
            "revision": 2,
            "generatedAt": now,
            "privacyMode": "private",
            "accounts": [[
                "id": "a", "label": "A", "icon": ["size": 1, "shapes": []],
                "freeBalanceTao": ["value": 1.0, "observedAt": now, "expiresAt": now + 1_000],
            ]],
        ] as [String: Any])!
        let waitingSum = TAOWatchPrivatePresentation.make(
            decision: TAOWatchTimelinePolicy.decision(
                readResult: .available(snapshot: unsummed, acceptedAt: now),
                at: now
            ),
            locale: Locale(identifier: "en_US")
        )
        try expect(
            waitingSum.isWaitingForPhone
                && waitingSum.values(in: .tao).accessibilityLabel == "Portfolio, waiting for iPhone",
            "Accounts named with no sum yet: the portfolio waits for iPhone, and says so"
        )
        let tinted = TAOWatchAccount(
            id: "t", label: "T", iconSize: 1,
            iconShapes: [(fill: "#4c4c4cff", polygons: []), (fill: "#3dc2a3ff", polygons: [])],
            metrics: [:]
        )
        try expect(
            TAOWatchIconOutlines.tint(account: tinted).map { abs($0.green - 0xc2 / 255.0) < 1e-9 } == true,
            "A page is tinted with its icon's most colourful fill"
        )
        try expect(
            TAOWatchIconOutlines.tint(
                account: TAOWatchAccount(
                    id: "g", label: "G", iconSize: 1,
                    iconShapes: [(fill: "#4c4c4cff", polygons: [])], metrics: [:]
                )
            ) == nil,
            "An icon of greys alone leaves its page untinted"
        )
        let drawn = TAOWatchAccount(
            id: "icon",
            label: "Icon",
            iconSize: 64,
            iconShapes: [
                (fill: "#66cc69", polygons: [[0, 0, 64, 0, 64, 64, 0, 64], [16, 16, 16, 48, 48, 48, 48, 16]]),
                (fill: "not-a-colour", polygons: [[0, 0, 1, 0, 1, 1]]),
                (fill: "#4c4c4c80", polygons: [[1, 2, 3]]),
            ],
            metrics: [:]
        )
        let outlines = TAOWatchIconOutlines.make(account: drawn, side: 24)
        try expect(outlines.count == 1, "A shape with no colour or no outline must not be drawn")
        try expect(
            outlines[0].outlines[0].map { [Double($0.x), Double($0.y)] }
                == [[0, 0], [24, 0], [24, 24], [0, 24]],
            "An icon must scale to the side it is drawn at"
        )
        func signedArea(_ points: [CGPoint]) -> Double {
            zip(points, points.dropFirst() + [points[0]]).reduce(0) { $0 + Double($1.0.x * $1.1.y - $1.1.x * $1.0.y) }
        }
        try expect(
            signedArea(outlines[0].outlines[0]) * signedArea(outlines[0].outlines[1]) < 0,
            "An inner outline must keep its reversed winding, so nonzero cuts the hole"
        )
        try expect(
            abs(outlines[0].green - 0.8) < 0.001 && outlines[0].alpha == 1,
            "A colour must arrive as sent, opaque unless it says otherwise"
        )
        print("Watch private presentation harness passed")
    }
}
