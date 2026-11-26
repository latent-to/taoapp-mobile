import Foundation
import WatchConnectivity
import WatchKit
import WidgetKit

private enum WatchIncomingSource {
    case applicationContext
    case privacyClear
}

final class WatchConnectivityReceiver: NSObject, WCSessionDelegate {
    static let shared = WatchConnectivityReceiver()

    private enum Key {
        static let pendingReceipt = "TAOWatchReceiver.pendingReceipt"
        static let receiptAutoRetryIdentity = "TAOWatchReceiver.receiptAutoRetryIdentity"
    }

    private let defaults = UserDefaults.standard
    private var session: WCSession?
    private var didStart = false
    private var activationSettled = false
    private var backgroundTasks: [WKWatchConnectivityRefreshBackgroundTask] = []
    private var activationObservation: NSKeyValueObservation?
    private var pendingObservation: NSKeyValueObservation?
    private var intentionallyCancelledTransfers: Set<ObjectIdentifier> = []

    private override init() {
        super.init()
    }

    func start() {
        guard !didStart else { return }
        didStart = true
        if TAOWatchSnapshotStore.shared?.readOutcome(at: Self.now()).cacheSanitized == true {
            WidgetCenter.shared.reloadTimelines(ofKind: "TAOWatchWidgets")
        }
        guard WCSession.isSupported() else { return }
        let session = WCSession.default
        self.session = session
        session.delegate = self
        activationObservation = session.observe(\.activationState, options: [.initial, .new]) { [weak self] _, _ in
            DispatchQueue.main.async {
                self?.sendPendingReceiptIfPossible()
                self?.completeBackgroundTasksIfPossible()
            }
        }
        pendingObservation = session.observe(\.hasContentPending, options: [.initial, .new]) { [weak self] _, _ in
            DispatchQueue.main.async { self?.completeBackgroundTasksIfPossible() }
        }
        session.activate()
    }

    func handle(_ tasks: Set<WKRefreshBackgroundTask>) {
        DispatchQueue.main.async {
            self.start()
            for task in tasks {
                guard let connectivityTask = task as? WKWatchConnectivityRefreshBackgroundTask else {
                    task.setTaskCompletedWithSnapshot(false)
                    continue
                }
                connectivityTask.expirationHandler = { [weak self, weak connectivityTask] in
                    DispatchQueue.main.async {
                        guard let self, let connectivityTask,
                              let index = self.backgroundTasks.firstIndex(where: { $0 === connectivityTask }) else {
                            return
                        }
                        self.backgroundTasks.remove(at: index)
                        connectivityTask.setTaskCompletedWithSnapshot(false)
                    }
                }
                self.backgroundTasks.append(connectivityTask)
            }
            if self.session == nil {
                self.completeAllBackgroundTasks()
            } else {
                self.sendPendingReceiptIfPossible()
                self.completeBackgroundTasksIfPossible()
            }
        }
    }

    private func accept(_ raw: Any, source: WatchIncomingSource) {
        guard let store = TAOWatchSnapshotStore.shared else { return }
        let storeSource: TAOWatchSnapshotSource = source == .applicationContext
            ? .applicationContext
            : .privacyClear
        let acceptance = store.accept(
            raw,
            source: storeSource,
            now: Self.now()
        )
        switch acceptance {
        case let .accepted(candidate, materiallyChanged):
            publish(candidate, materiallyChanged: materiallyChanged)
            queueReceipt(for: candidate)
        case let .sanitized(snapshot, materiallyChanged):
            if let snapshot {
                publish(snapshot, materiallyChanged: materiallyChanged)
            } else if materiallyChanged {
                WidgetCenter.shared.reloadTimelines(ofKind: "TAOWatchWidgets")
            }
        case .rejectedMalformed, .rejectedStale:
            break
        }
        sendPendingReceiptIfPossible()
        completeBackgroundTasksIfPossible()
    }

    private func handleApplicationContext(_ applicationContext: [String: Any]) {
        guard applicationContext["messageType"] as? String == "snapshot",
              let snapshot = applicationContext["snapshot"] else {
            return
        }
        accept(snapshot, source: .applicationContext)
    }

    private func publish(_ candidate: TAOWatchSnapshot, materiallyChanged: Bool) {
        NotificationCenter.default.post(
            name: .taoWatchSnapshotReceived,
            object: nil,
            userInfo: ["snapshot": candidate.dictionary]
        )
        if materiallyChanged {
            WidgetCenter.shared.reloadTimelines(ofKind: "TAOWatchWidgets")
        }
    }

    private func queueReceipt(for candidate: TAOWatchSnapshot) {
        let receipt: [String: Any] = [
            "messageType": "receipt",
            "publisherId": candidate.identity.publisherId,
            "revision": candidate.identity.revision,
            "generatedAt": candidate.identity.generatedAt,
        ]
        defaults.set(receipt, forKey: Key.pendingReceipt)
    }

    private func sendPendingReceiptIfPossible(
        excluding excludedTransfer: WCSessionUserInfoTransfer? = nil
    ) {
        guard let session, session.activationState == .activated,
              let receipt = defaults.dictionary(forKey: Key.pendingReceipt) else {
            return
        }
        for transfer in session.outstandingUserInfoTransfers where
            transfer.userInfo["messageType"] as? String == "receipt" {
            if transfer === excludedTransfer { continue }
            if NSDictionary(dictionary: transfer.userInfo).isEqual(to: receipt) {
                return
            }
            intentionallyCancelledTransfers.insert(ObjectIdentifier(transfer))
            transfer.cancel()
        }
        session.transferUserInfo(receipt)
    }

    private static func now() -> Int64 {
        Int64(Date().timeIntervalSince1970 * 1_000)
    }

    private func completeBackgroundTasksIfPossible() {
        let activationState: TAOWatchConnectivityPolicy.ActivationState
        switch session?.activationState {
        case .activated:
            activationState = .activated
        case .inactive:
            activationState = .inactive
        default:
            activationState = .notActivated
        }
        if TAOWatchConnectivityPolicy.shouldCompleteBackgroundTasks(
            hasTasks: !backgroundTasks.isEmpty,
            hasSession: session != nil,
            activationSettled: activationSettled,
            activationState: activationState,
            hasContentPending: session?.hasContentPending ?? false
        ) {
            completeAllBackgroundTasks()
        }
    }

    private func completeAllBackgroundTasks() {
        let tasks = backgroundTasks
        backgroundTasks.removeAll()
        tasks.forEach { $0.setTaskCompletedWithSnapshot(false) }
    }

    func session(
        _ session: WCSession,
        activationDidCompleteWith activationState: WCSessionActivationState,
        error: Error?
    ) {
        DispatchQueue.main.async {
            self.activationSettled = true
            if activationState == .activated {
                self.handleApplicationContext(session.receivedApplicationContext)
            }
            self.sendPendingReceiptIfPossible()
            self.completeBackgroundTasksIfPossible()
        }
    }

    func session(_ session: WCSession, didReceiveApplicationContext applicationContext: [String: Any]) {
        DispatchQueue.main.async {
            self.handleApplicationContext(applicationContext)
            self.sendPendingReceiptIfPossible()
            self.completeBackgroundTasksIfPossible()
        }
    }

    func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) {
        DispatchQueue.main.async {
            if userInfo["messageType"] as? String == "privacyClear",
               let snapshot = userInfo["snapshot"] {
                self.accept(snapshot, source: .privacyClear)
            }
            self.sendPendingReceiptIfPossible()
            self.completeBackgroundTasksIfPossible()
        }
    }

    func session(
        _ session: WCSession,
        didFinish userInfoTransfer: WCSessionUserInfoTransfer,
        error: Error?
    ) {
        DispatchQueue.main.async {
            let transferId = ObjectIdentifier(userInfoTransfer)
            let intentionallyCancelled = self.intentionallyCancelledTransfers.remove(
                transferId
            ) != nil
            guard userInfoTransfer.userInfo["messageType"] as? String == "receipt",
                  let pending = self.defaults.dictionary(forKey: Key.pendingReceipt) else {
                self.completeBackgroundTasksIfPossible()
                return
            }
            let alreadyRetried = NSDictionary(
                dictionary: self.defaults.dictionary(
                    forKey: Key.receiptAutoRetryIdentity
                ) ?? [:]
            ).isEqual(to: pending)
            let completion = TAOWatchConnectivityPolicy.durableTransferCompletion(
                intentionallyCancelled: intentionallyCancelled,
                matchesPendingIdentity: NSDictionary(
                    dictionary: userInfoTransfer.userInfo
                ).isEqual(to: pending),
                failed: error != nil,
                alreadyAutoRetried: alreadyRetried
            )
            switch completion {
            case .ignore, .keepPending:
                break
            case .retryOnce:
                self.defaults.set(
                    pending,
                    forKey: Key.receiptAutoRetryIdentity
                )
                self.sendPendingReceiptIfPossible(
                    excluding: userInfoTransfer
                )
            case .complete:
                self.defaults.removeObject(forKey: Key.pendingReceipt)
                self.defaults.removeObject(forKey: Key.receiptAutoRetryIdentity)
            }
            self.completeBackgroundTasksIfPossible()
        }
    }
}

extension Notification.Name {
    static let taoWatchSnapshotReceived = Notification.Name("TAOWatchSnapshotReceived")
}
