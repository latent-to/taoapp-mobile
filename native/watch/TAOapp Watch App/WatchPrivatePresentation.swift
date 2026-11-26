import Foundation

enum TAOWatchPortfolioUnit: String, Equatable {
    case usd = "USD"
    case tao = "TAO"

    var alternate: TAOWatchPortfolioUnit {
        self == .usd ? .tao : .usd
    }
}

struct TAOWatchPrivateValuesPresentation: Equatable {
    let portfolioText: String
    let availableText: String
    let stakedValueText: String
    let unit: TAOWatchPortfolioUnit
    let accessibilityLabel: String
}

struct TAOWatchPrivatePresentation: Equatable {
    private let portfolioUsd: Double?
    private let availableUsd: Double?
    private let stakedValueUsd: Double?
    private let portfolioTao: Double?
    private let availableTao: Double?
    private let stakedValueTao: Double?
    private let locale: Locale
    /// Upper-case code of the currency the *Usd figures were sent in.
    let fiatName: String

    /// The first figure's name: "Portfolio" for the whole of it, "Total" for one account.
    let totalLabel: String
    let hasPrivateValues: Bool
    let hasPortfolioValue: Bool
    /// Private, with no figure yet to show — an account not read yet, or a sum still waiting
    /// for one: its place shows dashes and `waitingText` rather than disappearing.
    let isWaitingForPhone: Bool

    static let waitingText = "Waiting for iPhone"
    /// The phone's sign for TAO, written after the figure.
    static let taoSymbol = "τ"

    static func make(
        decision: TAOWatchTimelineDecision,
        locale: Locale = Locale(identifier: "en_US")
    ) -> TAOWatchPrivatePresentation {
        guard let snapshot = decision.snapshot,
              snapshot.privacyMode == "private" else {
            return .hidden(locale: locale, fiatCode: decision.snapshot?.fiatCode ?? "usd")
        }
        return make(
            metric: { snapshot.privateMetric($0)?.value },
            totalLabel: "Portfolio",
            // The sum waits while accounts are named but not all of them read.
            waits: !snapshot.accounts.isEmpty,
            locale: locale,
            fiatCode: snapshot.fiatCode
        )
    }

    /// One account's figures, shown exactly as the portfolio's are.
    static func make(
        account: TAOWatchAccount,
        fiatCode: String,
        locale: Locale = Locale(identifier: "en_US")
    ) -> TAOWatchPrivatePresentation {
        make(
            metric: { account.metrics[$0]?.value },
            totalLabel: "Total",
            waits: true,
            locale: locale,
            fiatCode: fiatCode
        )
    }

    private static func make(
        metric: (String) -> Double?,
        totalLabel: String,
        waits: Bool,
        locale: Locale,
        fiatCode: String
    ) -> TAOWatchPrivatePresentation {
        let portfolioUsd = metric("portfolioUsd")
        let availableUsd = metric("freeBalanceUsd")
        let stakedValueUsd = metric("stakedValueUsd")
        let portfolioTao = metric("portfolioTao")
        let availableTao = metric("freeBalanceTao")
        let stakedValueTao = metric("stakedValueTao")
        let hasPrivateValues = [
            portfolioUsd, availableUsd, stakedValueUsd,
            portfolioTao, availableTao, stakedValueTao,
        ].contains { $0 != nil }
        return .init(
            portfolioUsd: portfolioUsd,
            availableUsd: availableUsd,
            stakedValueUsd: stakedValueUsd,
            portfolioTao: portfolioTao,
            availableTao: availableTao,
            stakedValueTao: stakedValueTao,
            locale: locale,
            fiatName: fiatCode.uppercased(),
            totalLabel: totalLabel,
            hasPrivateValues: hasPrivateValues,
            hasPortfolioValue: portfolioUsd != nil,
            isWaitingForPhone: waits && !hasPrivateValues
        )
    }

    func values(in unit: TAOWatchPortfolioUnit) -> TAOWatchPrivateValuesPresentation {
        let values: [Double?]
        let formatter: NumberFormatter
        switch unit {
        case .usd:
            values = [portfolioUsd, availableUsd, stakedValueUsd]
            formatter = Self.currencyFormatter(locale: locale, currencyCode: fiatName)
        case .tao:
            values = [portfolioTao, availableTao, stakedValueTao]
            formatter = Self.taoFormatter(locale: locale)
        }
        let formatted = values.map { value in
            value.flatMap { formatter.string(from: NSNumber(value: $0)) } ?? "—"
        }
        // On screen a TAO figure carries τ after it, as on the phone; aloud it says "TAO".
        let shown = formatted.map { unit == .tao && $0 != "—" ? "\($0) \(Self.taoSymbol)" : $0 }
        let suffix = unit == .tao ? " TAO" : ""
        let labels = [
            values[0] == nil ? nil : "\(totalLabel) \(formatted[0])\(suffix)",
            values[1] == nil ? nil : "Available TAO \(formatted[1])\(suffix)",
            values[2] == nil ? nil : "Staked value \(formatted[2])\(suffix)",
        ].compactMap { $0 }
        return .init(
            portfolioText: shown[0],
            availableText: shown[1],
            stakedValueText: shown[2],
            unit: unit,
            accessibilityLabel: labels.isEmpty
                ? isWaitingForPhone
                    ? "\(totalLabel), waiting for iPhone"
                    : "Portfolio values unavailable in \(unitName(unit))"
                : labels.joined(separator: ", ")
        )
    }

    /// What a unit is called aloud: TAO by its name, fiat by the code it was sent in.
    func unitName(_ unit: TAOWatchPortfolioUnit) -> String {
        unit == .usd ? fiatName : unit.rawValue
    }

    func hasValues(in unit: TAOWatchPortfolioUnit) -> Bool {
        switch unit {
        case .usd:
            return [portfolioUsd, availableUsd, stakedValueUsd].contains { $0 != nil }
        case .tao:
            return [portfolioTao, availableTao, stakedValueTao].contains { $0 != nil }
        }
    }

    func accessibilityLabel(
        unit: TAOWatchPortfolioUnit,
        isPrivacyRedacted: Bool
    ) -> String {
        isPrivacyRedacted ? "Portfolio values hidden" : values(in: unit).accessibilityLabel
    }

    func portfolioAccessibilityLabel(isPrivacyRedacted: Bool) -> String {
        let portfolio = values(in: .usd).portfolioText
        return isPrivacyRedacted ? "Portfolio value hidden" : "Portfolio \(portfolio)"
    }

    private static func hidden(locale: Locale, fiatCode: String) -> TAOWatchPrivatePresentation {
        .init(
            portfolioUsd: nil,
            availableUsd: nil,
            stakedValueUsd: nil,
            portfolioTao: nil,
            availableTao: nil,
            stakedValueTao: nil,
            locale: locale,
            fiatName: fiatCode.uppercased(),
            totalLabel: "Portfolio",
            hasPrivateValues: false,
            hasPortfolioValue: false,
            isWaitingForPhone: false
        )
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

    private static func taoFormatter(locale: Locale) -> NumberFormatter {
        let formatter = NumberFormatter()
        formatter.locale = locale
        formatter.numberStyle = .decimal
        formatter.minimumFractionDigits = 2
        formatter.maximumFractionDigits = 4
        return formatter
    }
}

/// An account's identicon as outlines to fill, scaled to the side it is drawn at. Each shape
/// keeps the winding the phone recorded, so a nonzero fill cuts the same holes jdenticon does.
enum TAOWatchIconOutlines {
    struct Shape {
        let red: Double
        let green: Double
        let blue: Double
        let alpha: Double
        let outlines: [[CGPoint]]
    }

    static func make(account: TAOWatchAccount, side: Double) -> [Shape] {
        guard account.iconSize > 0 else { return [] }
        let scale = side / account.iconSize
        return account.iconShapes.compactMap { shape in
            guard let color = TAOWatchSnapshotSchema.color(shape.fill) else { return nil }
            let outlines: [[CGPoint]] = shape.polygons.compactMap { polygon in
                guard polygon.count >= 6, polygon.count % 2 == 0 else { return nil }
                return stride(from: 0, to: polygon.count, by: 2).map {
                    CGPoint(x: polygon[$0] * scale, y: polygon[$0 + 1] * scale)
                }
            }
            return outlines.isEmpty ? nil : Shape(
                red: color.red,
                green: color.green,
                blue: color.blue,
                alpha: color.alpha,
                outlines: outlines
            )
        }
    }

    /// The icon's most colourful fill: the tint its page is washed with, so every account's
    /// page carries its own colour. Nil for an icon of greys alone.
    static func tint(account: TAOWatchAccount) -> (red: Double, green: Double, blue: Double)? {
        let colors = account.iconShapes.compactMap { TAOWatchSnapshotSchema.color($0.fill) }
        let chroma = { (color: (red: Double, green: Double, blue: Double, alpha: Double)) in
            max(color.red, color.green, color.blue) - min(color.red, color.green, color.blue)
        }
        guard let vivid = colors.max(by: { chroma($0) < chroma($1) }), chroma(vivid) > 0.1 else {
            return nil
        }
        return (vivid.red, vivid.green, vivid.blue)
    }
}
