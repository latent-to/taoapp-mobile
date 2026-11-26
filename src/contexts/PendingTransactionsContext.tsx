/**
 * Resolves transactions that outlived the app.
 *
 * On launch, and whenever the app comes back to the foreground, every journal entry is
 * chased against the chain from the block it was submitted at. A result the user never
 * saw is reported as a toast; an entry past its mortal era is closed as expired.
 */
import { mayBeDiscardedState } from '@/src/lib/discarded-state';
import type { ExtrinsicOutcome } from '@/src/lib/subtensor-ws-client';
import { logChainFailure } from '@/src/lib/subtensor-ws-client';
import {
    captureNetworkCacheScope,
    isNetworkCacheScopeActive,
    type NetworkCacheScope,
} from '@/src/lib/network-cache-scope';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react';
import { WalletContext } from '@/src/contexts/WalletContext';
import { useTransactionActivity } from '@/src/contexts/TransactionActivityContext';
import { useToast } from '@/src/contexts/ToastContext';
import { usePortfolio } from '@/src/contexts/PortfolioContext';
import { useAppForeground } from '@/src/hooks/useAppForeground';
import {
    getActiveSubtensorClient,
    getHistoricalSubtensorClient,
} from '@/src/lib/subtensor-client-owner';
import { notifyTransactionOutcome } from '@/src/lib/transaction-notifications';
import {
    SHIELD_INNER_SCAN_BLOCKS,
    SHIELD_WRAPPER_BLOCK_MARGIN,
    SHIELD_WRAPPER_BLOCK_WINDOW,
    resolveShieldOutcome,
    type ShieldOutcome,
} from '@/src/lib/swap/shield-outcome';
import {
    verdictAnnouncement,
    describeShieldOutcome,
    describeTransaction,
    landedVerdict,
    NO_LONGER_PENDING,
    NO_LONGER_PENDING_ANNOUNCED,
    shieldVerdict,
    storyOfEntry,
    type TransactionStory,
    type TransactionVerdict,
} from '@/src/lib/transaction-copy';
import { decodeSwapSnapshot } from '@/src/lib/swap/snapshot';
import {
    appendPendingTransaction,
    matchesPendingTransactionOrigin,
    isPendingRoute,
    isPendingTransactionExpired,
    isTransactionValidity,
    readPendingTransactions,
    removePendingTransaction,
    settlePendingTransaction,
    type TransactionSettlement,
    entriesToResume,
    releaseNonce,
    type PendingTransaction,
    followsSignedEra,
    noteUnsettledVerdict,
    subscribeToUnsettledVerdicts,
    UNSETTLED_RETRY_MS,
    shownUnder,
    type TransactionValidity,
    verdictLayersOfEntry,
} from '@/src/lib/pending-transactions';
import {
    cancelFallbackNotification,
    scheduleFallbackNotification,
} from '@/src/lib/transaction-notifications';

/** A resumed scan may have a lot of blocks to walk, so it gets longer than a live one. */
const RESUME_TIMEOUT_MS = 60_000;

/**
 * Why an encrypted swap that never appeared did not appear.
 *
 * The trade is missing either way; the courier's fate is what says whether the user paid
 * for the attempt. Looking it up costs one scan and turns "something went wrong" into a
 * sentence they can act on.
 */
async function resolveExpiredShield(
    client: ReturnType<typeof getActiveSubtensorClient>,
    entry: PendingTransaction,
    scope: NetworkCacheScope
): Promise<ShieldOutcome> {
    try {
        return await lookUpExpiredShield(client, entry);
    } catch (error) {
        return await lookUpExpiredShield(await historyFor(error, scope), entry);
    }
}

/**
 * The node to ask when the live one discarded the state a lookup needed. A light node keeps
 * block bodies but discards state after ~256 blocks: a scan can find the extrinsic and still
 * fail to read its events. That is this node missing history, not history missing the
 * transaction — the node that keeps it is asked. Any other failure is thrown as it came.
 */
async function historyFor(
    error: unknown,
    scope: NetworkCacheScope
): Promise<ReturnType<typeof getActiveSubtensorClient>> {
    if (!isNetworkCacheScopeActive(scope)) throw error;
    const historical = mayBeDiscardedState(error) ? getHistoricalSubtensorClient() : null;
    if (historical === null) throw error;
    await historical.ensureConnected();
    return historical;
}

/**
 * An expired signed entry looked up over its whole era — on the node that keeps history when
 * the live one discarded the events it needs, so the entry is settled from what the chain
 * shows, not retried without end (`historyFor`).
 */
async function findExpiredEntry(
    client: ReturnType<typeof getActiveSubtensorClient>,
    entry: PendingTransaction & { signedValidity: TransactionValidity },
    scope: NetworkCacheScope
): Promise<ExtrinsicOutcome> {
    const look = (on: ReturnType<typeof getActiveSubtensorClient>) =>
        on.findExtrinsicInRange(
            entry.extrinsicHash,
            entry.signedValidity.firstValidBlock,
            entry.signedValidity.lastValidBlock,
            ...(verdictLayersOfEntry(entry) ? [verdictLayersOfEntry(entry)!] : [])
        );
    try {
        return await look(client);
    } catch (error) {
        return await look(await historyFor(error, scope));
    }
}

async function lookUpExpiredShield(
    client: ReturnType<typeof getActiveSubtensorClient>,
    entry: PendingTransaction
): Promise<ShieldOutcome> {
    if (!entry.wrapperHash) {
        // Only the complete signed inner era proves absence. A legacy or corrupt
        // record has no trustworthy end; keep it and its booking for positive lookup.
        if (!isTransactionValidity(entry.signedValidity)) return { status: 'undetermined' };
        const inner = await client.findExtrinsicInRange(
            entry.extrinsicHash,
            entry.signedValidity.firstValidBlock,
            entry.signedValidity.lastValidBlock,
            ...(verdictLayersOfEntry(entry) ? [verdictLayersOfEntry(entry)!] : [])
        );
        if (inner.status === 'included') {
            return inner.dispatchSuccess
                ? { status: 'executed' }
                : { status: 'trade_failed', message: inner.message };
        }
        // A complete walk through the signed era covers every possible inclusion.
        // Every charge to the user, including the relay fee, is inside this trade.
        // A partial or unavailable walk never authorizes a no-charge verdict.
        return inner.status === 'absent'
            ? { status: 'wrapper_never_landed' }
            : { status: 'undetermined' };
    }
    // Settled history, so this walks the range once rather than waiting on it.
    const wrapper = await client.findExtrinsicInRange(
        entry.wrapperHash,
        entry.blockNumberAtSubmit,
        entry.blockNumberAtSubmit + SHIELD_WRAPPER_BLOCK_WINDOW + SHIELD_WRAPPER_BLOCK_MARGIN
    );
    if (wrapper.status !== 'included' || !wrapper.dispatchSuccess) {
        return resolveShieldOutcome(wrapper, null);
    }
    // The wrapper landed, so the trade is either in its block or a block or two after it —
    // a routed trade judged by its route's own layers.
    const inner = await client.findExtrinsicInRange(
        entry.extrinsicHash,
        wrapper.blockNumber,
        wrapper.blockNumber + SHIELD_INNER_SCAN_BLOCKS,
        ...(verdictLayersOfEntry(entry) ? [verdictLayersOfEntry(entry)!] : [])
    );
    return resolveShieldOutcome(wrapper, inner);
}

interface PendingTransactionsContextValue {
    record: (
        entry: PendingTransaction,
        scope?: NetworkCacheScope,
        options?: { notify: boolean }
    ) => Promise<void>;
    notifyHandedOff: (entry: PendingTransaction) => void;
    /**
     * Taken back by the live flow once it has the verdict itself — confirmed, or refused
     * before leaving the device. Left in place, the entry is judged again on the next
     * launch and reported a second time, as a failure once its window has passed.
     */
    remove: (
        id: string,
        scope?: NetworkCacheScope,
        /** `landed`: it went because its transaction landed (`removePendingTransaction`). */
        options?: { landed: boolean }
    ) => Promise<void>;
    /**
     * Taken back on a verdict, leaving its record for Activity (`settlePendingTransaction`).
     * `remove` stays for an entry that never reached the chain: nothing to record.
     */
    settle: (
        id: string,
        settlement: TransactionSettlement,
        scope?: NetworkCacheScope,
        options?: { landed: boolean }
    ) => Promise<void>;
    resolveNow: () => Promise<void>;
}

const PendingTransactionsContext = createContext<PendingTransactionsContextValue | undefined>(
    undefined
);

/**
 * The head of the chain a removed entry belongs to, only while that network is the one in view:
 * another's head is no measure of its blocks, and the hold falls back to its bound instead.
 */
async function headOn(
    scope: NetworkCacheScope,
    client: () => ReturnType<typeof getActiveSubtensorClient>
): Promise<number> {
    if (!isNetworkCacheScopeActive(scope)) throw new Error('Another network is in view');
    return client().getBlockNumber();
}

export function PendingTransactionsProvider({ children }: { children: React.ReactNode }) {
    const wallet = useContext(WalletContext);
    const { showToast } = useToast();
    const { refresh: refreshPortfolio } = usePortfolio();
    const { isWatching, beginTransaction, updateTransaction, finishTransaction } =
        useTransactionActivity();
    const running = useRef(false);

    /**
     * Says it on screen and, when the app is not the thing on screen, on the lock screen.
     * This runs on launch and on returning to the app, so it is exactly the path that
     * catches an outcome the user was not present for.
     *
     * Three answers, not two. "Did not happen" is a claim about the chain, and it belongs
     * only to a trade that was seen not to run. Said over a message that admits we could
     * not find out, it sends the user back to sign a second copy of a swap that landed.
     */
    const announce = useCallback(
        (
            story: TransactionStory,
            verdict: TransactionVerdict,
            reason: string | undefined,
            activity: string
        ) => {
            // The outcome changed the account: its balance and stake are read again.
            void refreshPortfolio();
            const said = verdictAnnouncement(story, verdict, reason, activity);
            showToast(said.text, said.options);
            void notifyTransactionOutcome(said.notice);
        },
        [showToast, refreshPortfolio]
    );

    const resolveNow = useCallback(async () => {
        const scope = captureNetworkCacheScope();
        const client = getActiveSubtensorClient();
        const canRecover = (entry: PendingTransaction) =>
            matchesPendingTransactionOrigin(entry, scope);
        // Early only: a booking left behind lapses on the chain's own facts, so failing to
        // clear it must not stop the verdict from being said, or the pass from going on.
        const releaseBooking = (entry: PendingTransaction) =>
            entry.bookedNonce === undefined
                ? Promise.resolve()
                : releaseNonce(entry.address, entry.bookedNonce, scope).catch(() => undefined);
        // One pass at a time: a foreground event during a launch scan would otherwise
        // report the same outcome twice.
        if (running.current) return;
        running.current = true;
        try {
            const entries = (await readPendingTransactions(scope)).filter(canRecover);
            if (entries.length === 0) return;

            await client.ensureConnected();
            const { blockNumber: head } = await client.getBlockInfo();

            // A trade the app is still following live has one watcher already; a second
            // would announce the same outcome twice. Once that watcher is done — answered,
            // or given up — the entry is this pass's again.
            // One exit for a journal entry: the record and its scheduled receipt leave
            // together, whichever verdict shows them the door. The verdict is in hand first,
            // so the settled record (`settlePendingTransaction`) is written with it.
            const settleEntry = async (
                entry: PendingTransaction,
                landed: boolean,
                settlement: TransactionSettlement
            ) => {
                await settlePendingTransaction(
                    entry.id,
                    settlement,
                    scope,
                    landed ? () => headOn(scope, () => client) : undefined
                );
                void cancelFallbackNotification(entry.id);
            };
            for (const entry of entriesToResume(entries, isWatching)) {
                if (!isNetworkCacheScopeActive(scope)) return;
                if (!canRecover(entry)) continue;
                // A route this build cannot read is left as it is (`isPendingRoute`).
                if (entry.route !== undefined && !isPendingRoute(entry.route)) continue;
                // Selection controls presentation, not settlement of an existing handoff.
                const isVisible = () =>
                    isNetworkCacheScopeActive(scope) &&
                    canRecover(entry) &&
                    (!entry.ledgerOrigin ||
                        wallet?.isAccountActive(entry.ledgerOrigin.walletId, entry.address) ===
                            true);
                // Said only once settled: the toast and the lock screen open its Activity row.
                const announceEntry = (
                    told: TransactionStory,
                    verdict: TransactionVerdict,
                    reason?: string
                ) => {
                    if (isVisible()) announce(told, verdict, reason, entry.extrinsicHash);
                };
                const story = storyOfEntry(entry);
                // Past its window the answer will not change, so this is the last chance to
                // say anything. Dropped in silence, a swap that never happened would simply
                // vanish and leave the user assuming it had.
                if (isPendingTransactionExpired(entry, head)) {
                    if (entry.wrapperHash === undefined && entry.shielded !== true) {
                        if (followsSignedEra(entry)) {
                            if (!isTransactionValidity(entry.signedValidity)) {
                                noteUnsettledVerdict();
                                continue;
                            }
                            try {
                                const found = await findExpiredEntry(
                                    client,
                                    { ...entry, signedValidity: entry.signedValidity },
                                    scope
                                );
                                if (found.status === 'unknown') {
                                    noteUnsettledVerdict();
                                    continue;
                                }
                                const landed =
                                    found.status === 'included'
                                        ? landedVerdict(
                                              found,
                                              verdictLayersOfEntry(entry) !== undefined
                                          )
                                        : null;
                                const verdict = landed?.verdict ?? 'did_not_happen';
                                const reason = landed
                                    ? landed.reason
                                    : 'The signed transaction expired without inclusion.';
                                await settleEntry(entry, found.status === 'included', {
                                    verdict,
                                    ...(reason !== undefined ? { reason } : {}),
                                    ...(found.status === 'included'
                                        ? {
                                              blockNumber: found.blockNumber,
                                              extrinsicIndex: found.extrinsicIndex,
                                          }
                                        : {}),
                                });
                                await releaseBooking(entry);
                                announceEntry(story, verdict, reason);
                            } catch (error) {
                                logChainFailure(
                                    '[PendingTransactions] could not settle an expired signed transaction:',
                                    error
                                );
                                noteUnsettledVerdict();
                            }
                            continue;
                        }
                        await settleEntry(entry, false, {
                            verdict: 'unknown',
                            reason: NO_LONGER_PENDING,
                        });
                        // Nothing was found and nothing more can be: that is as far as we
                        // know, and it is not the same as knowing it did not happen.
                        announceEntry(story, 'unknown', NO_LONGER_PENDING_ANNOUNCED);
                        continue;
                    }
                    // An encrypted swap past its window is looked up, not assumed: the app
                    // may simply have come back after the trade landed. Announcing that as
                    // a failure invites a second copy of a swap that already happened.
                    //
                    // Asked before the entry is dropped. This record is the only trace the
                    // trade has: throwing it away and then failing to reach the chain would
                    // lose the swap outright, and a landed one could be signed a second time.
                    let shield: ShieldOutcome;
                    try {
                        shield = await resolveExpiredShield(client, entry, scope);
                    } catch (error) {
                        logChainFailure(
                            '[PendingTransactions] could not settle an expired encrypted swap:',
                            error
                        );
                        // Kept — and asked again shortly, not left for the next launch.
                        noteUnsettledVerdict();
                        continue;
                    }
                    if (shield.status === 'undetermined') {
                        noteUnsettledVerdict();
                        continue;
                    }
                    await settleEntry(entry, false, {
                        verdict: shieldVerdict(shield),
                        reason: describeShieldOutcome(shield, story.kind),
                    });
                    // A verdict frees the number the trade booked; "undetermined" is none.
                    await releaseBooking(entry);
                    announceEntry(
                        story,
                        shieldVerdict(shield),
                        describeShieldOutcome(shield, story.kind)
                    );
                    continue;
                }

                // Shown while it is waited for, as a live trade is: the Swap page reads it
                // from the same place, so a trade from before a restart is not invisible.
                const delivery = entry.wrapperHash
                    ? 'shielded'
                    : entry.shielded
                      ? 'relay'
                      : 'plain';
                const activity = beginTransaction(entry.kind, shownUnder(entry), {
                    tracking: { isVisible },
                    summary: describeTransaction(story),
                    delivery,
                    snapshot:
                        entry.snapshot !== undefined
                            ? (decodeSwapSnapshot(entry.snapshot) ?? undefined)
                            : undefined,
                });
                // An entry is written before its bytes leave: finding one says nothing of a node.
                updateTransaction(activity, {
                    step: 'verifying',
                    extrinsicHash: entry.extrinsicHash,
                });
                let outcome: Awaited<ReturnType<typeof client.waitForExtrinsicOutcome>>;
                try {
                    outcome = await client
                        .waitForExtrinsicOutcome(entry.extrinsicHash, {
                            fromBlockNumber:
                                (followsSignedEra(entry) || entry.shielded) &&
                                !entry.wrapperHash &&
                                isTransactionValidity(entry.signedValidity)
                                    ? entry.signedValidity.firstValidBlock
                                    : entry.blockNumberAtSubmit,
                            timeoutMs: RESUME_TIMEOUT_MS,
                            ...(verdictLayersOfEntry(entry)
                                ? { route: verdictLayersOfEntry(entry) }
                                : {}),
                        })
                        .finally(() => finishTransaction(activity));
                } catch (error) {
                    // Found, perhaps, but its result could not be read: nothing was learned,
                    // so the entry and its booking stay — asked again shortly — and the
                    // other entries are still looked up in this pass.
                    logChainFailure('[PendingTransactions] could not read a verdict:', error);
                    noteUnsettledVerdict();
                    continue;
                }
                // Still inside its window: it may yet land, so say nothing rather than
                // guess. The expiry branch above is what eventually breaks the silence.
                if (outcome.status !== 'included') continue;

                // Found in a block: whichever way it went, the chain has answered.
                const landed = landedVerdict(outcome, verdictLayersOfEntry(entry) !== undefined);
                await settleEntry(entry, true, {
                    verdict: landed.verdict,
                    ...(landed.reason !== undefined ? { reason: landed.reason } : {}),
                    blockNumber: outcome.blockNumber,
                    extrinsicIndex: outcome.extrinsicIndex,
                });
                await releaseBooking(entry);
                announceEntry(story, landed.verdict, landed.reason);
            }
        } catch (error) {
            logChainFailure('[PendingTransactions] resume failed:', error);
        } finally {
            running.current = false;
        }
    }, [
        announce,
        isWatching,
        beginTransaction,
        updateTransaction,
        finishTransaction,
        wallet?.isAccountActive,
    ]);

    useEffect(() => {
        void resolveNow();
    }, [resolveNow]);

    useAppForeground(() => {
        void resolveNow();
    });

    // A verdict the watcher could not reach is retried from here, in-session: the journal
    // holds the hash and the block, so the answer is a short scan away once the node is
    // back — not something to sit out an era for, or to postpone until the next launch.
    const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => {
        const unsubscribe = subscribeToUnsettledVerdicts(() => {
            if (retryTimer.current !== null) return;
            retryTimer.current = setTimeout(() => {
                retryTimer.current = null;
                void resolveNow();
            }, UNSETTLED_RETRY_MS);
        });
        return () => {
            unsubscribe();
            if (retryTimer.current !== null) {
                clearTimeout(retryTimer.current);
                retryTimer.current = null;
            }
        };
    }, [resolveNow]);

    // Two of the three are module functions; only `resolveNow` can move, and it moves
    // only when `announce` does.
    const value = useMemo(
        () => ({
            record: async (
                entry: PendingTransaction,
                scope?: NetworkCacheScope,
                options?: { notify: boolean }
            ) => {
                await appendPendingTransaction(entry, scope);
                // The receipt a killed app still delivers; every verdict takes the entry
                // out and the cancellation with it.
                if (options?.notify !== false)
                    void scheduleFallbackNotification({
                        entryId: entry.id,
                        extrinsicHash: entry.extrinsicHash,
                        story: storyOfEntry(entry),
                    });
            },
            notifyHandedOff: (entry: PendingTransaction) => {
                void scheduleFallbackNotification({
                    entryId: entry.id,
                    extrinsicHash: entry.extrinsicHash,
                    story: storyOfEntry(entry),
                });
            },
            remove: async (
                id: string,
                scope?: NetworkCacheScope,
                options?: { landed: boolean }
            ) => {
                const at = scope ?? captureNetworkCacheScope();
                await removePendingTransaction(
                    id,
                    at,
                    options?.landed ? () => headOn(at, getActiveSubtensorClient) : undefined
                );
                void cancelFallbackNotification(id);
            },
            settle: async (
                id: string,
                settlement: TransactionSettlement,
                scope?: NetworkCacheScope,
                options?: { landed: boolean }
            ) => {
                const at = scope ?? captureNetworkCacheScope();
                await settlePendingTransaction(
                    id,
                    settlement,
                    at,
                    options?.landed ? () => headOn(at, getActiveSubtensorClient) : undefined
                );
                void cancelFallbackNotification(id);
            },
            resolveNow,
        }),
        [resolveNow]
    );

    return (
        <PendingTransactionsContext.Provider value={value}>
            {children}
        </PendingTransactionsContext.Provider>
    );
}

export function usePendingTransactions(): PendingTransactionsContextValue {
    const context = useContext(PendingTransactionsContext);
    if (!context) {
        throw new Error('usePendingTransactions must be used within PendingTransactionsProvider');
    }
    return context;
}
