import Foundation

private enum HarnessFailure: Error {
    case failed(String)
}

private func expect(
    _ condition: @autoclosure () -> Bool,
    _ message: String
) throws {
    if !condition() { throw HarnessFailure.failed(message) }
}

private func makeSnapshot(
    generatedAt: Int64,
    value: Double? = 321.5,
    change: Double = 1.25,
    privateValue: Double? = nil,
    fiatCode: String = "usd"
) throws -> TAOWatchSnapshot {
    var raw: [String: Any] = [
        "schemaVersion": 3,
        "fiatCode": fiatCode,
        "publisherId": "phase5-harness",
        "revision": 1,
        "generatedAt": generatedAt,
        "privacyMode": privateValue == nil ? "publicOnly" : "private",
    ]
    if let value {
        raw["taoPriceUsd"] = [
            "valueUsd": value,
            "change24hPercent": change,
            "observedAt": generatedAt,
        ]
    }
    if let privateValue {
        raw["portfolioUsd"] = [
            "value": privateValue,
            "observedAt": generatedAt,
            "expiresAt": generatedAt + 60 * 60 * 1_000,
        ]
    }
    guard let snapshot = TAOWatchSnapshot.decode(raw) else {
        throw HarnessFailure.failed("Production snapshot decoder rejected fixture")
    }
    return snapshot
}

private func decision(
    _ state: TAOWatchTimelineState,
    snapshot: TAOWatchSnapshot?,
    at date: Int64
) -> TAOWatchTimelineDecision {
    .init(date: date, state: state, snapshot: snapshot)
}

@main
private enum WatchPricePresentationHarness {
    static func main() throws {
        let now: Int64 = 1_800_000_000_000
        let positive = try makeSnapshot(generatedAt: now)
        let current = TAOWatchPricePresentation.make(
            decision: decision(.current, snapshot: positive, at: now),
            locale: Locale(identifier: "en_US")
        )
        try expect(current.priceText == "$321.50", "US currency formatting must be stable")
        try expect(current.pairText == "TAO / USD", "The pair must name the currency it was sent in")

        // The places come from the phone's table, never from the watch's locale: dollars keep
        // their cents on a Japanese watch, yen carry none and dinar three anywhere.
        let dollarsInJapan = TAOWatchPricePresentation.make(
            decision: decision(.current, snapshot: positive, at: now),
            locale: Locale(identifier: "ja_JP")
        )
        try expect(
            dollarsInJapan.priceText.hasSuffix("321.50"),
            "USD must keep two places whatever the watch's locale"
        )
        let yen = TAOWatchPricePresentation.make(
            decision: decision(
                .current,
                snapshot: try makeSnapshot(generatedAt: now, value: 48_765, fiatCode: "jpy"),
                at: now
            ),
            locale: Locale(identifier: "en_US")
        )
        try expect(yen.priceText.hasSuffix("48,765"), "JPY must carry no minor unit")
        try expect(yen.pairText == "TAO / JPY", "The pair must name JPY")
        let dinar = TAOWatchPricePresentation.make(
            decision: decision(
                .current,
                snapshot: try makeSnapshot(generatedAt: now, value: 98.123, fiatCode: "kwd"),
                at: now
            ),
            locale: Locale(identifier: "en_US")
        )
        try expect(dinar.priceText.hasSuffix("98.123"), "KWD must carry three places")
        try expect(current.changeText == "+1.25%", "Positive change must include its sign")
        try expect(current.direction == .positive, "Positive direction must be explicit")
        try expect(current.statusText == "Updated now", "Current freshness must be explicit")
        try expect(current.hasPrice && !current.isPlaceholder, "Current price must render")
        try expect(
            current.accessibilityLabel.contains("24-hour change"),
            "VoiceOver label must name the 24-hour metric"
        )

        let localized = TAOWatchPricePresentation.make(
            decision: decision(.current, snapshot: positive, at: now),
            locale: Locale(identifier: "de_DE")
        )
        try expect(localized.priceText.contains("321,50"), "Currency must honor locale decimals")
        try expect(localized.changeText.contains("1,25"), "Percent must honor locale decimals")

        let negative = try makeSnapshot(generatedAt: now, change: -2.5)
        let negativeModel = TAOWatchPricePresentation.make(
            decision: decision(.current, snapshot: negative, at: now),
            locale: Locale(identifier: "en_US")
        )
        try expect(negativeModel.changeText == "-2.50%", "Negative change must retain its sign")
        try expect(negativeModel.direction == .negative, "Negative direction must be explicit")

        let neutral = try makeSnapshot(generatedAt: now, change: 0)
        let neutralModel = TAOWatchPricePresentation.make(
            decision: decision(.current, snapshot: neutral, at: now),
            locale: Locale(identifier: "en_US")
        )
        try expect(neutralModel.changeText == "0.00%", "Zero change must not claim a direction")
        try expect(neutralModel.direction == .neutral, "Zero direction must be neutral")

        let staleAt = now + 75 * 60 * 1_000
        let stale = TAOWatchPricePresentation.make(
            decision: decision(.stale, snapshot: positive, at: staleAt),
            locale: Locale(identifier: "en_US")
        )
        try expect(stale.hasPrice, "Stale state may render the last known public price")
        try expect(stale.statusText == "Stale 1h ago", "Staleness age must be visible")

        let futureSource = try makeSnapshot(generatedAt: now + 365 * 24 * 60 * 60 * 1_000)
        let locallyClamped = TAOWatchTimelinePolicy.decision(
            readResult: .available(snapshot: futureSource, acceptedAt: now),
            at: now + TAOWatchTimelineDecision.currentWindow + 60_001
        )
        let clampedPresentation = TAOWatchPricePresentation.make(
            decision: locallyClamped,
            locale: Locale(identifier: "en_US")
        )
        try expect(
            clampedPresentation.statusText == "Stale 16m ago",
            "Future sender clocks must not hide receiver-local staleness age"
        )

        for (state, expectedStatus) in [
            (TAOWatchTimelineState.offline, "Price offline"),
            (.unavailable, "Price unavailable"),
            (.corrupted, "Sync data corrupted"),
            (.unsupported, "Update TAOApp"),
        ] {
            let model = TAOWatchPricePresentation.make(
                decision: decision(state, snapshot: state == .offline ? positive : nil, at: now),
                locale: Locale(identifier: "en_US")
            )
            try expect(!model.hasPrice, "\(state) must not render a financial fallback")
            try expect(model.priceText == "—", "\(state) must render unavailable, never zero")
            try expect(model.statusText == expectedStatus, "\(state) status must remain distinct")
        }

        let placeholder = TAOWatchPricePresentation.make(
            decision: decision(.placeholder, snapshot: nil, at: now),
            locale: Locale(identifier: "en_US")
        )
        try expect(placeholder.isPlaceholder, "Placeholder must request redaction")
        try expect(!placeholder.hasPrice, "Placeholder sample must not be presented as data")

        let privateSnapshot = try makeSnapshot(
            generatedAt: now,
            privateValue: 999_999.99
        )
        let publicPresentation = TAOWatchPricePresentation.make(
            decision: decision(.current, snapshot: privateSnapshot, at: now),
            locale: Locale(identifier: "en_US")
        )
        try expect(
            !publicPresentation.accessibilityLabel.contains("999"),
            "Private portfolio values must never enter public presentation"
        )

        print("Watch price presentation harness passed")
    }
}
