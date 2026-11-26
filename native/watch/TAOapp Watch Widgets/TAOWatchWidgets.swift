import SwiftUI
import WidgetKit

private struct TAOWatchWidgetEntry: TimelineEntry {
    let date: Date
    let decision: TAOWatchTimelineDecision
}

private struct TAOWatchTimelineProvider: TimelineProvider {
    func placeholder(in context: Context) -> TAOWatchWidgetEntry {
        let now = Self.now()
        return TAOWatchWidgetEntry(
            date: Self.date(now),
            decision: .init(date: now, state: .placeholder, snapshot: nil)
        )
    }

    func getSnapshot(
        in context: Context,
        completion: @escaping (TAOWatchWidgetEntry) -> Void
    ) {
        if context.isPreview {
            completion(placeholder(in: context))
            return
        }
        let now = Self.now()
        let readResult = TAOWatchSnapshotStore.shared?.readResult(at: now)
            ?? .corrupted
        completion(
            TAOWatchWidgetEntry(
                date: Self.date(now),
                decision: TAOWatchTimelinePolicy.decision(
                    readResult: readResult,
                    at: now
                )
            )
        )
    }

    func getTimeline(
        in context: Context,
        completion: @escaping (Timeline<TAOWatchWidgetEntry>) -> Void
    ) {
        let now = Self.now()
        let readResult = TAOWatchSnapshotStore.shared?.readResult(at: now)
            ?? .corrupted
        let decisions = TAOWatchTimelinePolicy.timeline(
            readResult: readResult,
            from: now
        )
        let entries = decisions.map {
            TAOWatchWidgetEntry(date: Self.date($0.date), decision: $0)
        }
        let reload = TAOWatchTimelinePolicy.nextReload(after: now, decisions: decisions)
        completion(Timeline(entries: entries, policy: .after(Self.date(reload))))
    }

    private static func now() -> Int64 {
        Int64(Date().timeIntervalSince1970 * 1_000)
    }

    private static func date(_ milliseconds: Int64) -> Date {
        Date(timeIntervalSince1970: Double(milliseconds) / 1_000)
    }
}

private struct TAOWatchWidgetView: View {
    @Environment(\.widgetFamily) private var family
    @Environment(\.redactionReasons) private var redactionReasons
    let entry: TAOWatchWidgetEntry

    private var presentation: TAOWatchPricePresentation {
        TAOWatchPricePresentation.make(decision: entry.decision)
    }

    private var privatePresentation: TAOWatchPrivatePresentation {
        TAOWatchPrivatePresentation.make(decision: entry.decision)
    }

    var body: some View {
        Group {
            switch family {
            case .accessoryCircular:
                VStack(spacing: 1) {
                    Text(circularLabel)
                        .font(.caption2)
                        .widgetAccentable()
                    Text(presentation.priceText)
                        .font(.caption)
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.5)
                }
            case .accessoryRectangular:
                VStack(alignment: .leading, spacing: 2) {
                    HStack {
                        Text(presentation.pairText)
                            .font(.caption2)
                            .widgetAccentable()
                        Spacer(minLength: 2)
                        HStack(spacing: 2) {
                            Text("24h")
                            Image(systemName: trendSymbolName)
                            Text(presentation.changeText)
                                .monospacedDigit()
                        }
                        .font(.caption2)
                        .foregroundStyle(trendColor)
                    }
                    Text(presentation.priceText)
                        .font(.headline)
                        .monospacedDigit()
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                    HStack(spacing: 2) {
                        Text(presentation.statusText)
                            .foregroundStyle(.secondary)
                        Spacer(minLength: 1)
                        if privatePresentation.hasPortfolioValue {
                            Text("Portfolio \(privatePresentation.values(in: .usd).portfolioText)")
                                .privacySensitive()
                        }
                    }
                    .font(.caption2)
                    .lineLimit(1)
                    .minimumScaleFactor(0.5)
                }
            case .accessoryInline:
                Text(inlineText)
            default:
                Text(presentation.priceText)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(combinedAccessibilityLabel)
        .redacted(reason: presentation.isPlaceholder ? .placeholder : [])
    }

    private var combinedAccessibilityLabel: String {
        guard family == .accessoryRectangular, privatePresentation.hasPortfolioValue else {
            return presentation.accessibilityLabel
        }
        return presentation.accessibilityLabel + ", " + privatePresentation.portfolioAccessibilityLabel(
            isPrivacyRedacted: redactionReasons.contains(.privacy)
        )
    }

    private var inlineText: String {
        if presentation.hasPrice {
            if presentation.state == .stale {
                return "TAO stale · \(presentation.priceText) · 24h \(trendGlyph) \(presentation.changeText)"
            }
            return "TAO \(presentation.priceText) · 24h \(trendGlyph) \(presentation.changeText)"
        }
        return "TAO · \(presentation.statusText)"
    }

    private var trendSymbolName: String {
        switch presentation.direction {
        case .positive: return "arrow.up.right"
        case .negative: return "arrow.down.right"
        case .neutral, .unavailable: return "minus"
        }
    }

    private var trendGlyph: String {
        switch presentation.direction {
        case .positive: return "↗"
        case .negative: return "↘"
        case .neutral, .unavailable: return "−"
        }
    }

    private var trendColor: Color {
        switch presentation.direction {
        case .positive: return .green
        case .negative: return .red
        case .neutral, .unavailable: return .secondary
        }
    }

    private var circularLabel: String {
        switch presentation.state {
        case .current:
            return "TAO"
        case .stale:
            return "STALE"
        case .offline:
            return "OFFLINE"
        case .unavailable:
            return "NO DATA"
        case .corrupted:
            return "SYNC ERR"
        case .unsupported:
            return "UPDATE"
        case .placeholder:
            return "TAO"
        }
    }
}

@main
struct TAOWatchWidgets: Widget {
    private let kind = "TAOWatchWidgets"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: TAOWatchTimelineProvider()) { entry in
            TAOWatchWidgetView(entry: entry)
                .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("TAO price")
        .description("Shows the latest synced TAO price and 24-hour change.")
        .supportedFamilies([
            .accessoryCircular,
            .accessoryRectangular,
            .accessoryInline,
        ])
    }
}
