import SwiftUI

/// The two pages the Digital Crown moves between: the whole portfolio, and one account.
private enum TAOWatchPage: Hashable {
    case portfolio
    case accounts
}

struct ContentView: View {
    @Environment(\.isLuminanceReduced) private var isLuminanceReduced
    @Environment(\.scenePhase) private var scenePhase
    @State private var readResult: TAOWatchSnapshotReadResult = .unavailable
    @State private var hasLoaded = false
    @State private var portfolioUnit: TAOWatchPortfolioUnit = .usd
    @State private var page: TAOWatchPage = .portfolio
    /// The account last looked at, kept between launches; the first one when it is gone.
    @AppStorage("selectedAccountId") private var selectedAccountId = ""

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { context in
            let now = Self.milliseconds(context.date)
            let decision = hasLoaded
                ? TAOWatchTimelinePolicy.decision(readResult: readResult, at: now)
                : TAOWatchTimelineDecision(
                    date: now,
                    state: .placeholder,
                    snapshot: nil
                )
            let accounts = decision.snapshot?.privacyMode == "private"
                ? decision.snapshot?.accounts ?? []
                : []
            if accounts.isEmpty {
                portfolioPage(decision: decision)
            } else {
                TabView(selection: $page) {
                    portfolioPage(decision: decision)
                        .tag(TAOWatchPage.portfolio)
                    TAOWatchAccountsPager(
                        accounts: accounts,
                        truncated: decision.snapshot?.dictionary["accountsTruncated"] != nil,
                        fiatCode: decision.snapshot?.fiatCode ?? "usd",
                        selectedAccountId: $selectedAccountId,
                        unit: $portfolioUnit,
                        isLuminanceReduced: isLuminanceReduced
                    )
                    .tag(TAOWatchPage.accounts)
                }
                .tabViewStyle(.verticalPage)
            }
        }
        .onAppear(perform: refresh)
        .onChange(of: scenePhase) { _, phase in
            // Back on the wrist, the watch opens on the whole portfolio.
            if phase == .active {
                page = .portfolio
                refresh()
            }
        }
        .onReceive(
            NotificationCenter.default.publisher(for: .taoWatchSnapshotReceived)
        ) { _ in
            refresh()
        }
    }

    private func portfolioPage(decision: TAOWatchTimelineDecision) -> some View {
        ScrollView {
            VStack(spacing: 3) {
                TAOWatchPriceView(
                    presentation: TAOWatchPricePresentation.make(decision: decision),
                    privatePresentation: TAOWatchPrivatePresentation.make(decision: decision),
                    portfolioUnit: $portfolioUnit,
                    isLuminanceReduced: isLuminanceReduced
                )
            }
        }
        .contentMargins(.top, 0, for: .scrollContent)
        .scrollIndicators(.hidden)
    }

    private func refresh() {
        readResult = TAOWatchSnapshotStore.shared?.readResult(at: Self.milliseconds(.now))
            ?? .corrupted
        hasLoaded = true
    }

    private static func milliseconds(_ date: Date) -> Int64 {
        Int64(date.timeIntervalSince1970 * 1_000)
    }
}

/// Every shown account, one per page, swiped sideways.
private struct TAOWatchAccountsPager: View {
    @Environment(\.redactionReasons) private var redactionReasons
    let accounts: [TAOWatchAccount]
    let truncated: Bool
    let fiatCode: String
    @Binding var selectedAccountId: String
    @Binding var unit: TAOWatchPortfolioUnit
    let isLuminanceReduced: Bool
    /// The page on screen: the account last looked at, or the first when it is gone. Set
    /// before the first frame — a pager given no page picks one of its own.
    @State private var current: String
    /// Set when the page changes because an account went away, not because of a swipe: only a
    /// swipe is remembered, so an account missing for a moment keeps its place.
    @State private var replacing = false

    init(
        accounts: [TAOWatchAccount],
        truncated: Bool,
        fiatCode: String,
        selectedAccountId: Binding<String>,
        unit: Binding<TAOWatchPortfolioUnit>,
        isLuminanceReduced: Bool
    ) {
        self.accounts = accounts
        self.truncated = truncated
        self.fiatCode = fiatCode
        _selectedAccountId = selectedAccountId
        _unit = unit
        self.isLuminanceReduced = isLuminanceReduced
        _current = State(
            initialValue: Self.resolved(
                ids: accounts.map(\.id),
                current: "",
                stored: selectedAccountId.wrappedValue
            )
        )
    }

    var body: some View {
        TabView(selection: $current) {
            ForEach(accounts, id: \.id) { account in
                TAOWatchAccountView(
                    account: account,
                    fiatCode: fiatCode,
                    unit: $unit,
                    footnote: truncated && account.id == accounts.last?.id
                        ? "More accounts on iPhone"
                        : nil
                )
                .tag(account.id)
            }
        }
        .tabViewStyle(.page)
        .opacity(isLuminanceReduced ? 0.65 : 1)
        // The accounts page washed with the shown account's own colour, as watchOS pages
        // carry theirs; it follows the swipe from account to account.
        .containerBackground(tint.gradient, for: .tabView)
        .animation(.easeInOut(duration: 0.3), value: current)
        .onChange(of: accounts.map(\.id)) { _, ids in
            let next = Self.resolved(ids: ids, current: current, stored: selectedAccountId)
            if next != current {
                replacing = true
                current = next
            }
        }
        .onChange(of: current) { _, id in
            if replacing {
                replacing = false
                return
            }
            if !id.isEmpty { selectedAccountId = id }
        }
    }

    private var tint: Color {
        guard !redactionReasons.contains(.privacy),
              let account = accounts.first(where: { $0.id == current }),
              let color = TAOWatchIconOutlines.tint(account: account) else { return .clear }
        return Color(.sRGB, red: color.red, green: color.green, blue: color.blue).opacity(0.4)
    }

    private static func resolved(ids: [String], current: String, stored: String) -> String {
        if ids.contains(current) { return current }
        return ids.contains(stored) ? stored : ids.first ?? ""
    }
}

private struct TAOWatchAccountView: View {
    @Environment(\.redactionReasons) private var redactionReasons
    let account: TAOWatchAccount
    let fiatCode: String
    @Binding var unit: TAOWatchPortfolioUnit
    let footnote: String?

    // Scrolls when large type outgrows the screen, top-aligned so the icon and name lead.
    // A vertical scroll inside the sideways pager hands its edge off to the vertical
    // pager, exactly as the portfolio page does; with short content it does not bounce,
    // so the swipe back to the portfolio still lands.
    var body: some View {
        ScrollView {
            VStack(spacing: 10) {
                // The icon names the account as surely as its label: both hide together.
                VStack(spacing: 4) {
                    TAOWatchAccountIcon(account: account)
                        .frame(width: 28, height: 28)
                        .accessibilityHidden(true)
                    Text(account.label)
                        .font(.headline)
                        .lineLimit(1)
                        .minimumScaleFactor(0.7)
                }
                .privacySensitive()
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(
                    redactionReasons.contains(.privacy) ? "Account hidden" : account.label
                )
                TAOWatchPrivateValuesView(
                    presentation: TAOWatchPrivatePresentation.make(account: account, fiatCode: fiatCode),
                    unit: $unit,
                    emphasis: .hero
                )
                if let footnote {
                    Text(footnote)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
            .padding(.horizontal)
            .frame(maxWidth: .infinity)
        }
        .scrollBounceBehavior(.basedOnSize)
        // Room for the pager dots: without it the last line scrolls under them at
        // accessibility sizes and reads through the indicator.
        .contentMargins(.bottom, 14, for: .scrollContent)
        .scrollIndicators(.hidden)
    }
}

/// The account's identicon, drawn from the very shapes the phone draws it with.
private struct TAOWatchAccountIcon: View {
    @Environment(\.redactionReasons) private var redactionReasons
    let account: TAOWatchAccount

    var body: some View {
        // Hidden the way the name is: a drawing is not redacted on its own.
        if redactionReasons.contains(.privacy) {
            Circle().fill(.secondary)
        } else {
            icon
        }
    }

    private var icon: some View {
        Canvas { context, size in
            let shapes = TAOWatchIconOutlines.make(
                account: account,
                side: Double(min(size.width, size.height))
            )
            for shape in shapes {
                var path = Path()
                for outline in shape.outlines {
                    path.addLines(outline)
                    path.closeSubpath()
                }
                // Nonzero, as jdenticon fills: a reversed outline cuts a hole.
                context.fill(
                    path,
                    with: .color(
                        Color(
                            .sRGB,
                            red: shape.red,
                            green: shape.green,
                            blue: shape.blue,
                            opacity: shape.alpha
                        )
                    ),
                    style: FillStyle(eoFill: false)
                )
            }
        }
    }
}

private struct TAOWatchPriceView: View {
    let presentation: TAOWatchPricePresentation
    let privatePresentation: TAOWatchPrivatePresentation
    @Binding var portfolioUnit: TAOWatchPortfolioUnit
    let isLuminanceReduced: Bool

    var body: some View {
        VStack(spacing: 3) {
            VStack(spacing: 3) {
                Text(presentation.pairText)
                    .font(.caption)
                    .foregroundStyle(.secondary)

                Text(presentation.priceText)
                    .font(.title2)
                    .monospacedDigit()
                    .lineLimit(1)
                    .minimumScaleFactor(0.65)

                HStack(spacing: 4) {
                    Text("24h")
                    Image(systemName: trendSymbolName)
                        .accessibilityHidden(true)
                    Text(presentation.changeText)
                        .monospacedDigit()
                }
                .font(.headline)
                .foregroundStyle(trendColor)

                Text(presentation.statusText)
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(presentation.accessibilityLabel)

            if privatePresentation.hasPrivateValues || privatePresentation.isWaitingForPhone {
                TAOWatchPrivateValuesView(
                    presentation: privatePresentation,
                    unit: $portfolioUnit
                )
            }
        }
        .padding(.horizontal)
        .opacity(isLuminanceReduced ? 0.65 : 1)
        .redacted(reason: presentation.isPlaceholder ? .placeholder : [])
    }

    private var trendSymbolName: String {
        switch presentation.direction {
        case .positive: return "arrow.up.right"
        case .negative: return "arrow.down.right"
        case .neutral, .unavailable: return "minus"
        }
    }

    private var trendColor: Color {
        switch presentation.direction {
        case .positive: return .green
        case .negative: return .red
        case .neutral, .unavailable: return .secondary
        }
    }
}

private struct TAOWatchPrivateValuesView: View {
    /// Rows under the price on the portfolio page; the total as the headline of its own page.
    enum Emphasis { case rows, hero }

    @Environment(\.redactionReasons) private var redactionReasons
    let presentation: TAOWatchPrivatePresentation
    @Binding var unit: TAOWatchPortfolioUnit
    var emphasis: Emphasis = .rows

    var body: some View {
        Button {
            if canToggle { unit = displayUnit.alternate }
        } label: {
            VStack(spacing: emphasis == .hero ? 6 : 1) {
                switch emphasis {
                case .rows:
                    privateRow(label: presentation.totalLabel, value: values.portfolioText)
                case .hero:
                    VStack(spacing: 0) {
                        Text(presentation.totalLabel)
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                        // The same voice as the price on the portfolio page.
                        Text(values.portfolioText)
                            .font(.title2)
                            .monospacedDigit()
                            .lineLimit(1)
                            .minimumScaleFactor(0.5)
                            .privacySensitive()
                    }
                }
                VStack(spacing: 1) {
                    privateRow(label: "Available TAO", value: values.availableText)
                    privateRow(label: "Staked value", value: values.stakedValueText)
                }
                if presentation.isWaitingForPhone {
                    Text(TAOWatchPrivatePresentation.waitingText)
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            presentation.accessibilityLabel(
                unit: displayUnit,
                isPrivacyRedacted: redactionReasons.contains(.privacy)
            )
        )
        .disabled(!canToggle)
        .accessibilityHint(
            canToggle
                ? "Double-tap to show values in \(presentation.unitName(displayUnit.alternate))"
                : ""
        )
    }

    private var values: TAOWatchPrivateValuesPresentation {
        presentation.values(in: displayUnit)
    }

    // The chosen unit, unless only the other one has figures: nothing in either keeps it.
    private var displayUnit: TAOWatchPortfolioUnit {
        presentation.hasValues(in: unit) || !presentation.hasValues(in: unit.alternate)
            ? unit
            : unit.alternate
    }

    private var canToggle: Bool {
        presentation.hasValues(in: displayUnit.alternate)
    }

    private func privateRow(label: String, value: String) -> some View {
        HStack(spacing: 3) {
            Text(label)
                .font(.caption2)
                .foregroundStyle(.secondary)
                .lineLimit(1)
                .minimumScaleFactor(0.7)
            Spacer(minLength: 2)
            Text(value)
                .font(.caption2)
                .monospacedDigit()
                .lineLimit(1)
                .minimumScaleFactor(0.65)
                .privacySensitive()
        }
    }
}
