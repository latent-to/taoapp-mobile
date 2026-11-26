import Foundation

enum TAOWatchPriceDirection: Equatable {
    case positive
    case negative
    case neutral
    case unavailable
}

struct TAOWatchPricePresentation: Equatable {
    let state: TAOWatchTimelineState
    /// "TAO / USD", or whichever currency the snapshot was sent in.
    let pairText: String
    let priceText: String
    let changeText: String
    let statusText: String
    let accessibilityLabel: String
    let direction: TAOWatchPriceDirection
    let isPlaceholder: Bool
    let hasPrice: Bool

    static func make(
        decision: TAOWatchTimelineDecision,
        locale: Locale = Locale(identifier: "en_US")
    ) -> TAOWatchPricePresentation {
        let status = statusText(for: decision)
        let fiatCode = (decision.snapshot?.fiatCode ?? "usd").uppercased()
        let pairText = "TAO / \(fiatCode)"
        guard decision.state != .placeholder else {
            return .init(
                state: .placeholder,
                pairText: pairText,
                priceText: currencyFormatter(locale: locale, currencyCode: fiatCode).string(
                    from: NSNumber(value: 0)
                ) ?? "000.00",
                changeText: percentFormatter(
                    locale: locale,
                    includePositiveSign: false
                ).string(from: NSNumber(value: 0)) ?? "0.00%",
                statusText: status,
                accessibilityLabel: "TAO price updating",
                direction: .unavailable,
                isPlaceholder: true,
                hasPrice: false
            )
        }
        guard let price = decision.snapshot?.price,
              decision.state == .current || decision.state == .stale else {
            return .init(
                state: decision.state,
                pairText: pairText,
                priceText: "—",
                changeText: "—",
                statusText: status,
                accessibilityLabel: "TAO price, \(status)",
                direction: .unavailable,
                isPlaceholder: false,
                hasPrice: false
            )
        }

        let priceText = currencyFormatter(locale: locale, currencyCode: fiatCode).string(
            from: NSNumber(value: price.valueUsd)
        ) ?? "—"
        let changeText = percentFormatter(
            locale: locale,
            includePositiveSign: price.change24hPercent > 0
        ).string(
            from: NSNumber(value: price.change24hPercent / 100)
        ) ?? "—"
        let direction: TAOWatchPriceDirection
        if price.change24hPercent > 0 {
            direction = .positive
        } else if price.change24hPercent < 0 {
            direction = .negative
        } else {
            direction = .neutral
        }
        return .init(
            state: decision.state,
            pairText: pairText,
            priceText: priceText,
            changeText: changeText,
            statusText: status,
            accessibilityLabel: "TAO price \(priceText), 24-hour change \(changeText), \(status)",
            direction: direction,
            isPlaceholder: false,
            hasPrice: true
        )
    }

    private static func statusText(for decision: TAOWatchTimelineDecision) -> String {
        switch decision.state {
        case .current:
            return relativeStatus(prefix: "Updated", decision: decision)
        case .stale:
            return relativeStatus(prefix: "Stale", decision: decision)
        case .offline:
            return "Price offline"
        case .unavailable:
            return "Price unavailable"
        case .corrupted:
            return "Sync data corrupted"
        case .unsupported:
            return "Update TAOApp"
        case .placeholder:
            return "Updating"
        }
    }

    private static func relativeStatus(
        prefix: String,
        decision: TAOWatchTimelineDecision
    ) -> String {
        guard let observedAt = decision.publicObservedAt ?? decision.snapshot?.price?.observedAt else {
            return prefix
        }
        let elapsedMinutes = max(0, (decision.date - observedAt) / 60_000)
        if elapsedMinutes == 0 { return "\(prefix) now" }
        if elapsedMinutes < 60 { return "\(prefix) \(elapsedMinutes)m ago" }
        return "\(prefix) \(elapsedMinutes / 60)h ago"
    }

    private static func currencyFormatter(
        locale: Locale,
        currencyCode: String
    ) -> NumberFormatter {
        let formatter = NumberFormatter()
        formatter.locale = locale
        formatter.numberStyle = .currency
        formatter.currencyCode = currencyCode
        // Pinned from the phone's table, not left to the locale: two for USD as ever, none
        // for yen, three for dinar — the figure arrives rounded to exactly these places.
        let places = TAOWatchSnapshotSchema.minorUnits(of: currencyCode)
        formatter.minimumFractionDigits = places
        formatter.maximumFractionDigits = places
        return formatter
    }

    private static func percentFormatter(
        locale: Locale,
        includePositiveSign: Bool
    ) -> NumberFormatter {
        let formatter = NumberFormatter()
        formatter.locale = locale
        formatter.numberStyle = .percent
        formatter.minimumFractionDigits = 2
        formatter.maximumFractionDigits = 2
        if includePositiveSign {
            formatter.positivePrefix = "+" + formatter.positivePrefix
        }
        return formatter
    }
}
